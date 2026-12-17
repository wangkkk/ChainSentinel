"""在真实 Slither Runner 容器中执行漏洞检测基准集。"""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, "/app")

from fastapi.testclient import TestClient
from app.main import RunRequest, run_slither, app

ADDRESS = "0x0000000000000000000000000000000000000001"
FIXTURES_DIR = Path(os.getenv("BENCHMARK_FIXTURES_DIR", "/opt/fixtures"))
manifest = json.loads((FIXTURES_DIR / "manifest.json").read_text(encoding="utf-8"))
summary = []

# Verify that every advertised compiler is actually present in the isolated image.
from app.main import SUPPORTED_SOLC_VERSIONS, select_solc_version
for compiler in sorted(SUPPORTED_SOLC_VERSIONS):
    selected, error = select_solc_version(compiler)
    assert selected, {"compiler": compiler, "error": error}
    solc_result = __import__("subprocess").run(
        ["solc", "--version"], capture_output=True, text=True, timeout=10, check=False
    )
    assert solc_result.returncode == 0, {
        "expected_compiler": compiler,
        "returncode": solc_result.returncode,
        "stdout": solc_result.stdout[-2000:],
        "stderr": solc_result.stderr[-2000:],
        "home": os.getenv("HOME"),
        "path": os.getenv("PATH"),
        "solc_select_versions": __import__("subprocess").run(
            ["solc-select", "versions"], capture_output=True, text=True, timeout=10, check=False
        ).stdout[-2000:]
    }
    version_output = solc_result.stdout
    assert compiler in version_output, {"expected": compiler, "actual": version_output}
selected, error = select_solc_version(manifest["solidityVersion"])
assert selected, {"compiler": manifest["solidityVersion"], "error": error}

for fixture in manifest["fixtures"]:
    source_path = FIXTURES_DIR / fixture["fixture"]
    source = source_path.read_text(encoding="utf-8")
    result = run_slither(RunRequest(
        chain="base",
        address=ADDRESS,
        compiler_version=manifest["solidityVersion"],
        files=[{"path": fixture["fixture"], "content": source}],
    ))
    assert result["status"] == "completed", {"fixture": fixture["id"], "result": result}
    engine_results = result.get("engines", [])
    assert engine_results and engine_results[0]["status"] == "completed", {
        "fixture": fixture["id"], "result": result
    }
    findings = engine_results[0].get("findings", [])
    by_rule = {item["ruleId"]: item for item in findings}
    for rule_id in fixture.get("expectedRules", []):
        assert rule_id in by_rule, {
            "fixture": fixture["id"], "expected_rule": rule_id, "actual_rules": sorted(by_rule)
        }
        expected_severity = fixture.get("expectedSeverity")
        if expected_severity:
            assert by_rule[rule_id]["severity"] == expected_severity, {
                "fixture": fixture["id"], "rule": rule_id,
                "expected_severity": expected_severity,
                "actual_severity": by_rule[rule_id]["severity"]
            }
    for rule_id in fixture.get("forbiddenRules", []):
        assert rule_id not in by_rule, {
            "fixture": fixture["id"], "forbidden_rule": rule_id, "actual_rules": sorted(by_rule)
        }
    summary.append({"fixture": fixture["id"], "rules": sorted(by_rule)})

print("Slither benchmark passed:")
for item in summary:
    print(f"- {item['fixture']}: {', '.join(item['rules']) or 'no findings'}")

# Run AST-backed custom rules against two independent fixtures.
client = TestClient(app)
custom_rules = [
    {
        "id": "benchmark-tx-origin",
        "name": "tx.origin authorization",
        "description": "Avoid tx.origin as an authorization identity.",
        "category": "access-control",
        "severity": "high",
        "confidence": "high",
        "match": {"type": "member_access", "base": "tx", "member": "origin"}
    },
    {
        "id": "benchmark-delegatecall",
        "name": "Unrestricted delegatecall",
        "description": "Review delegatecall targets controlled by callers.",
        "category": "low-level-call",
        "severity": "high",
        "confidence": "medium",
        "match": {"type": "function_call", "name": "delegatecall"}
    }
]
custom_files = [
    {"path": "tx_origin.sol", "content": (FIXTURES_DIR / "tx_origin.sol").read_text(encoding="utf-8")},
    {"path": "controlled_delegatecall.sol", "content": (FIXTURES_DIR / "controlled_delegatecall.sol").read_text(encoding="utf-8")}
]
custom_response = client.post("/api/v1/custom-rules/run", json={
    "chain": "base", "address": ADDRESS, "compiler_version": manifest["solidityVersion"],
    "files": custom_files, "rules": custom_rules
})
assert custom_response.status_code == 200, custom_response.text
custom_result = custom_response.json()
assert custom_result["status"] == "completed", custom_result
custom_rule_ids = {item["ruleId"] for item in custom_result["findings"]}
assert {"benchmark-tx-origin", "benchmark-delegatecall"}.issubset(custom_rule_ids), custom_result
print("AST-backed custom rule smoke test passed.")
