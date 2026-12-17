from pathlib import Path
import re
import sys

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as runner

client = TestClient(runner.app)
ADDRESS = "0x0000000000000000000000000000000000000001"


def request_body():
    return {
        "chain": "ethereum",
        "address": ADDRESS,
        "contract_name": "EchidnaCounter",
        "compiler_version": "0.8.30",
        "files": [
            {"path": "src/Counter.sol", "content": "pragma solidity ^0.8.30; contract Counter { uint256 public count; function inc() external { count++; } }"},
            {"path": "test/Counter.t.sol", "content": "pragma solidity ^0.8.30; import '../src/Counter.sol'; contract CounterTest { function test_increment() public { Counter c = new Counter(); c.inc(); require(c.count() == 1); } }"},
            {"path": "src/EchidnaCounter.sol", "content": "pragma solidity ^0.8.30; contract EchidnaCounter { uint256 public count; function inc() public { count++; } function echidna_count_nonnegative() public view returns (bool) { return count >= 0; } }"}
        ],
    }


def test_health_lists_runner_tools(monkeypatch):
    monkeypatch.setattr(runner.shutil, "which", lambda name: "/usr/bin/" + name)
    result = client.get("/health").json()
    assert result["status"] == "ok"
    assert result["binaries"]["forge"]


def test_rejects_path_traversal():
    body = request_body()
    body["files"][0]["path"] = "../escape.sol"
    assert client.post("/api/v1/run", json=body).status_code == 422


def test_rejects_user_supplied_runner_configuration():
    body = request_body()
    body["files"].append({"path": "foundry.toml", "content": "[profile.default]\nffi = true"})
    assert client.post("/api/v1/run", json=body).status_code == 422


def test_rejects_unsupported_compiler():
    body = request_body()
    body["compiler_version"] = "0.8.31"
    assert client.post("/api/v1/run", json=body).status_code == 422


def test_extracts_failed_echidna_properties():
    findings = runner._echidna_findings({"tests": [
        {"name": "echidna_balance", "status": "solved", "error": "counterexample"}
    ]})
    assert len(findings) == 1
    assert findings[0]["engine"] == "echidna"


def test_accepts_each_preinstalled_solidity_version():
    from app import SUPPORTED_SOLC_VERSIONS, FuzzRequest

    assert len(SUPPORTED_SOLC_VERSIONS) == 12
    for compiler in SUPPORTED_SOLC_VERSIONS:
        body = request_body()
        body["compiler_version"] = compiler
        assert FuzzRequest(**body).compiler_version == compiler


def test_normalizes_commit_pinned_compiler_versions():
    assert runner.normalize_solc_version("v0.8.30+commit.a1b79de6") == "0.8.30"
    assert runner.normalize_solc_version("0.4.26") == "0.4.26"
    assert runner.normalize_solc_version("latest") is None


def test_solc_selection_is_isolated_per_request(tmp_path, monkeypatch):
    shared = tmp_path / "shared-solc"
    (shared / "artifacts").mkdir(parents=True)
    monkeypatch.setenv("SOLC_SELECT_HOME", str(shared))
    calls = []
    class Result:
        returncode = 0
        stdout = "Switched to solc"
        stderr = ""
    def fake_run(command, **kwargs):
        calls.append((command, kwargs["env"]))
        return Result()
    monkeypatch.setattr(runner.subprocess, "run", fake_run)
    first, second = tmp_path / "job-one", tmp_path / "job-two"
    first.mkdir(); second.mkdir()
    runner._prepare_solc(first, "0.8.17")
    runner._prepare_solc(second, "0.8.30")
    assert [call[0] for call in calls] == [["solc-select", "use", "0.8.17"], ["solc-select", "use", "0.8.30"]]
    assert calls[0][1]["SOLC_SELECT_HOME"] != calls[1][1]["SOLC_SELECT_HOME"]
    assert (first / ".solc-select" / "artifacts").is_symlink()
    assert (second / ".solc-select" / "artifacts").is_symlink()


def test_runner_config_uses_preinstalled_solc_path_for_offline_echidna(tmp_path):
    request = runner.FuzzRequest(**request_body())
    runner.write_runner_configs(tmp_path, request, "0.8.30", "/opt/fuzz-venv/bin/solc")
    foundry = (tmp_path / "foundry.toml").read_text()
    echidna = (tmp_path / "echidna.yaml").read_text()
    assert 'solc = "/opt/fuzz-venv/bin/solc"' in foundry
    assert 'solc = "0.8.30"' not in foundry
    assert "offline = true" in foundry
    assert "ffi = false" in foundry
    assert "fs_permissions = []" in foundry
    assert "allowFFI: false" in echidna



def test_finds_echidna_target_only_under_src():
    request = runner.FuzzRequest(**request_body())
    assert runner.find_echidna_contract(request) == "src/EchidnaCounter.sol"


def test_does_not_treat_a_test_only_contract_as_an_echidna_target():
    body = request_body()
    body["files"] = [item for item in body["files"] if not item["path"].endswith("EchidnaCounter.sol")]
    body["files"].append({
        "path": "test/EchidnaCounter.sol",
        "content": "pragma solidity ^0.8.30; contract EchidnaCounter { function echidna_ok() public pure returns (bool) { return true; } }"
    })
    request = runner.FuzzRequest(**body)
    assert runner.find_echidna_contract(request) is None


def test_extracts_failures_from_forge_per_suite_json():
    findings = runner._foundry_findings({
        "test/Counter.t.sol:CounterTest": {
            "test_results": {
                "test_increment()": {"status": "Success"},
                "test_reverts()": {"status": "Failure", "reason": "assertion failed"}
            }
        }
    })
    assert len(findings) == 1
    assert findings[0]["title"] == "Foundry test failed: test_reverts()"
    assert findings[0]["description"] == "assertion failed"


def test_extracts_failures_from_wrapped_forge_json():
    findings = runner._foundry_findings({
        "test_results": {
            "CounterTest": {
                "tests": {"test_reverts()": {"status": "failed", "error": "revert"}}
            }
        }
    })
    assert len(findings) == 1


def test_does_not_accept_an_echidna_property_only_under_test():
    body = request_body()
    for item in body["files"]:
        if item["path"] == "src/EchidnaCounter.sol":
            item["content"] = "pragma solidity ^0.8.30; contract EchidnaCounter { uint256 public count; }"
    body["files"].append({
        "path": "test/OnlyTestProperty.sol",
        "content": "pragma solidity ^0.8.30; contract OnlyTestProperty { function echidna_ok() public pure returns (bool) { return true; } }"
    })
    request = runner.FuzzRequest(**body)
    assert runner.find_echidna_contract(request) == "src/EchidnaCounter.sol"
    assert not runner._has_echidna_property(request)


def test_extracts_only_falsified_echidna_properties_as_findings():
    findings = runner._echidna_findings({"tests": [
        {"name": "echidna_ok", "status": "passed"},
        {"name": "echidna_running", "status": "fuzzing"},
        {"name": "echidna_error", "status": "error", "error": "execution failed"},
        {"name": "echidna_broken", "status": "solved", "error": "counterexample"},
    ]})
    assert len(findings) == 1
    assert findings[0]["title"] == "Echidna property failed: echidna_broken"


def test_parses_echidna_json_after_stderr_diagnostics():
    import json

    payload = {
        "coverage": {}, "error": None, "seed": 7, "success": True,
        "tests": [{
            "contract": "", "error": None, "events": [],
            "name": "echidna_count_nonnegative", "reason": None,
            "status": "fuzzing", "transactions": None, "type": "property",
        }],
    }
    diagnostics = "[Worker 0] Test limit reached. Stopping.\\n"
    parsed = runner._echidna_json_output("", diagnostics + json.dumps(payload))
    assert parsed == payload


def test_echidna_completed_campaign_accepts_fuzzing_property_status(monkeypatch):
    import json

    monkeypatch.setattr(runner.shutil, "which", lambda name: "/usr/bin/" + name)
    monkeypatch.setattr(runner, "_prepare_solc", lambda root, version: None)
    echidna_payload = {
        "coverage": {}, "error": None, "seed": 7, "success": True,
        "tests": [{
            "contract": "", "error": None, "events": [],
            "name": "echidna_count_nonnegative", "reason": None,
            "status": "fuzzing", "transactions": None, "type": "property",
        }],
    }

    def fake_run(command, root, timeout, compiler_version):
        if command[0] == "/usr/bin/forge":
            return 0, json.dumps({
                "test/Counter.t.sol:CounterTest": {
                    "test_results": {"test_increment()": {"status": "Success"}}
                }
            }), "", 10
        return 0, "", "[Worker 0] Test limit reached. Stopping.\\n" + json.dumps(echidna_payload), 100

    monkeypatch.setattr(runner, "_run", fake_run)
    response = client.post("/api/v1/run", json=request_body())
    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "completed"
    assert result["engines"][0]["status"] == "completed"
    assert result["engines"][1]["status"] == "completed"
    assert result["engines"][1]["summary"]["success"] is True
    assert result["findings"] == []
