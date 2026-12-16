"""端到端验证自定义规则 CRUD、规则试跑和扫描 Worker 自动执行。"""

import json
import os
import time
import urllib.error
import urllib.request

BASE_URL = os.getenv("CHAIN_SENTINEL_API_URL", "http://127.0.0.1:3000").rstrip("/")
API_TOKEN = os.getenv("API_ACCESS_TOKEN", "")
RULE_ID = "ci-tx-origin-e2e"
ADDRESS = "0x00000000000000000000000000000000000000e3"
SOURCE = """// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
contract TxOriginAuthorization {
    address public owner;
    constructor() { owner = msg.sender; }
    receive() external payable {}
    function withdraw() external {
        require(tx.origin == owner, "not owner");
        payable(owner).transfer(address(this).balance);
    }
}
"""


def request(method: str, path: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    if API_TOKEN:
        headers["Authorization"] = f"Bearer {API_TOKEN}"
    req = urllib.request.Request(
        f"{BASE_URL}{path}", data=data, method=method, headers=headers
    )
    with urllib.request.urlopen(req, timeout=180) as response:
        return json.loads(response.read().decode("utf-8"))


def main() -> None:
    rule = {
        "id": RULE_ID,
        "name": "CI tx.origin authorization rule",
        "description": "Flag tx.origin member access in Solidity expressions.",
        "category": "access-control",
        "severity": "high",
        "confidence": "high",
        "enabled": True,
        "match": {"type": "member_access", "base": "tx", "member": "origin"}
    }
    created = request("POST", "/api/v1/custom-rules", rule)
    assert created["data"]["rule_key"] == RULE_ID

    files = [{"path": "TxOriginAuthorization.sol", "content": SOURCE}]
    tested = request("POST", f"/api/v1/custom-rules/{RULE_ID}/test", {
        "chain": "base", "address": ADDRESS, "compilerVersion": "0.8.30",
        "contractName": "TxOriginAuthorization", "files": files
    })
    assert tested["data"]["status"] == "completed", tested
    assert tested["data"]["matchedCount"] >= 1, tested

    history = request("GET", f"/api/v1/custom-rules/{RULE_ID}/tests")
    assert history["data"] and history["data"][0]["status"] == "completed"

    submitted = request("POST", "/api/v1/scans", {
        "chain": "base", "address": ADDRESS, "reason": "manual",
        "compilerVersion": "0.8.30", "contractName": "TxOriginAuthorization",
        "analysisProfile": "standard", "files": files
    })
    task_id = submitted["data"]["taskId"]
    deadline = time.monotonic() + 300
    task = None
    while time.monotonic() < deadline:
        task = request("GET", f"/api/v1/scans/{task_id}")["data"]
        if task["status"] in {"completed", "failed", "blocked"}:
            break
        time.sleep(2)
    assert task and task["status"] == "completed", task

    findings = request("GET", f"/api/v1/scans/{task_id}/findings")["data"]
    assert any(
        evidence.get("engine") == "custom-rules" and evidence.get("ruleId") == RULE_ID
        for finding in findings
        for evidence in finding.get("evidence", [])
    ), findings

    request("DELETE", f"/api/v1/custom-rules/{RULE_ID}")
    print("Custom rule CRUD, test run, worker execution and finding persistence passed.")


if __name__ == "__main__":
    main()
