import json
from pathlib import Path

FIXTURES = Path(__file__).parent / "fixtures"


def test_benchmark_manifest_is_complete_and_paths_are_safe():
    manifest = json.loads((FIXTURES / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["schemaVersion"] == 1
    assert manifest["engine"] == "slither"
    assert manifest["solidityVersion"] == "0.8.30"
    ids = set()
    for item in manifest["fixtures"]:
        assert item["id"] not in ids
        ids.add(item["id"])
        fixture = Path(item["fixture"])
        assert not fixture.is_absolute()
        assert ".." not in fixture.parts
        assert fixture.suffix == ".sol"
        assert (FIXTURES / fixture).is_file()
        assert isinstance(item.get("expectedRules"), list)
        assert item.get("expectedRules") or item.get("forbiddenRules")
        assert item.get("expectedSeverity") in {None, "critical", "high", "medium", "low", "informational"}


def test_benchmark_has_a_safe_baseline_and_multiple_vulnerability_classes():
    manifest = json.loads((FIXTURES / "manifest.json").read_text(encoding="utf-8"))
    fixture_ids = {item["id"] for item in manifest["fixtures"]}
    assert "safe-baseline" in fixture_ids
    expected = {rule for item in manifest["fixtures"] for rule in item.get("expectedRules", [])}
    assert {
        "reentrancy-eth", "tx-origin", "suicidal", "unchecked-lowlevel",
        "controlled-delegatecall", "timestamp", "weak-prng",
        "uninitialized-state", "locked-ether"
    }.issubset(expected)
