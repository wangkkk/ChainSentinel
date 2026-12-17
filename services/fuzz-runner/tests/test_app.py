from pathlib import Path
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
            {"path": "test/EchidnaCounter.sol", "content": "pragma solidity ^0.8.30; contract EchidnaCounter { uint256 public count; function inc() public { count++; } function echidna_count_nonnegative() public view returns (bool) { return count >= 0; } }"}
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
    body["compiler_version"] = "0.8.24"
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
