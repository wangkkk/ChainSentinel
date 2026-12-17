"""验证 API -> BullMQ Worker -> Scanner -> Slither Runner -> PostgreSQL 的完整扫描链路。"""

import json
import os
import time
import urllib.error
import urllib.request

BASE_URL = os.getenv("CHAIN_SENTINEL_API_URL", "http://127.0.0.1:3000").rstrip("/")
API_TOKEN = os.getenv("API_ACCESS_TOKEN", "")
ADDRESS = "0x00000000000000000000000000000000000000e2"
SOURCE = """// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract ReentrancyExample {
    mapping(address => uint256) public userBalance;
    address public owner;

    function privileged() external view returns (bool) {
        return tx.origin == owner;
    }

    function deposit() external payable {
        userBalance[msg.sender] += msg.value;
    }

    function withdrawBalance() external {
        uint256 balance = userBalance[msg.sender];
        (bool success,) = msg.sender.call{value: balance}("");
        require(success, "transfer failed");
        userBalance[msg.sender] = 0;
    }
}
"""


def request(method: str, path: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        f"{BASE_URL}{path}",
        data=data,
        method=method,
        headers={
            "Content-Type": "application/json",
            **({"Authorization": f"Bearer {API_TOKEN}"} if API_TOKEN else {}),
        },
    )
    with urllib.request.urlopen(req, timeout=10) as response:
        return json.loads(response.read().decode("utf-8"))


def wait_for_api(timeout_seconds: int = 180) -> None:
    deadline = time.monotonic() + timeout_seconds
    last_error = "API is not ready"
    while time.monotonic() < deadline:
        try:
            health = request("GET", "/health")
            if health.get("status") == "ok":
                return
            last_error = str(health)
        except (OSError, urllib.error.URLError) as error:
            last_error = str(error)
        time.sleep(2)
    raise RuntimeError(f"API did not become healthy: {last_error}")


def main() -> None:
    wait_for_api()
    submitted = request("POST", "/api/v1/scans", {
        "chain": "base",
        "address": ADDRESS,
        "reason": "manual",
        "compilerVersion": "0.8.30",
        "files": [{"path": "Smoke.sol", "content": SOURCE}],
    })
    task_id = submitted["data"]["taskId"]

    deadline = time.monotonic() + 300
    task = None
    while time.monotonic() < deadline:
        task = request("GET", f"/api/v1/scans/{task_id}")["data"]
        if task["status"] in {"completed", "failed", "blocked", "cancelled"}:
            break
        time.sleep(2)

    if task is None or task["status"] != "completed":
        raise RuntimeError(f"Scan task did not complete successfully: {task}")

    findings = request("GET", f"/api/v1/scans/{task_id}/findings")["data"]
    matching = [
        finding for finding in findings
        if finding.get("category") == "reentrancy"
        and any(item.get("ruleId") == "reentrancy-eth" for item in finding.get("evidence", []))
    ]
    if not matching:
        raise AssertionError(f"Expected persisted reentrancy-eth finding; received: {findings}")
    if matching[0].get("severity") != "high":
        raise AssertionError(f"Expected high severity, received: {matching[0]}")

    wake_evidence = [
        evidence for finding in findings for evidence in finding.get("evidence", [])
        if evidence.get("engine") == "wake" and evidence.get("ruleId") == "tx-origin"
    ]
    if not wake_evidence:
        raise AssertionError(f"Expected persisted Wake tx-origin finding; received: {findings}")

    reentrancy = matching[0]
    if not isinstance(reentrancy.get("risk_score"), int) or reentrancy.get("risk_level") not in {"critical", "high", "medium", "low", "informational"}:
        raise AssertionError(f"Expected a persisted heuristic risk score: {reentrancy}")

    finding_id = reentrancy["id"]
    triaged = request("PATCH", f"/api/v1/findings/{finding_id}/triage", {
        "status": "false_positive",
        "note": "CI verifies the false-positive triage workflow."
    })["data"]
    if triaged["status"] != "false_positive" or not triaged.get("reviewed_at"):
        raise AssertionError(f"Finding triage did not persist: {triaged}")

    history = request("GET", f"/api/v1/findings/{finding_id}/triage-history")["data"]
    if not history or history[0]["new_status"] != "false_positive":
        raise AssertionError(f"Finding triage history was not recorded: {history}")

    print(
        "End-to-end scan passed: Slither reentrancy-eth and Wake tx-origin findings "
        f"were persisted, risk-scored and triaged (taskId={task_id})."
    )


if __name__ == "__main__":
    main()
