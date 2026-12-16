"""在真实 Slither Runner 容器中执行漏洞检测基准集。"""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, "/app")

from app.main import RunRequest, run_slither

ADDRESS = "0x0000000000000000000000000000000000000001"
FIXTURES_DIR = Path(os.getenv("BENCHMARK_FIXTURES_DIR", "/opt/fixtures"))
manifest = json.loads((FIXTURES_DIR / "manifest.json").read_text(encoding="utf-8"))
summary = []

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
