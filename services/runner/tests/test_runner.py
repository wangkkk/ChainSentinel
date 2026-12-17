from pathlib import Path
import json
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient

import app.main as runner
from app.main import app, RunRequest, _parse_findings

client = TestClient(app)
ADDRESS = "0x0000000000000000000000000000000000000001"


def payload():
    return {
        "chain": "base",
        "address": ADDRESS,
        "compiler_version": "0.8.30",
        "files": [{"path": "src/Vault.sol", "content": "pragma solidity ^0.8.30; contract Vault {}"}],
    }


def test_health():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["service"] == "isolated-runner"


def test_rejects_path_traversal():
    body = payload()
    body["files"][0]["path"] = "../outside.sol"
    assert client.post("/api/v1/run", json=body).status_code == 422


def test_rejects_bundle_without_solidity():
    body = payload()
    body["files"][0]["path"] = "README.md"
    assert client.post("/api/v1/run", json=body).status_code == 422


def test_blocks_unknown_compiler_without_executing(monkeypatch):
    body = payload()
    body["compiler_version"] = "0.8.27"
    selection_calls = []

    def unexpected_selection(version):
        selection_calls.append(version)
        return False, "compiler selection should not be attempted"

    monkeypatch.setattr(runner, "select_solc_version", unexpected_selection)
    response = client.post("/api/v1/run", json=body)
    assert response.status_code == 200
    assert response.json()["status"] == "blocked"
    assert response.json()["engines"][0]["error"] == "unsupported_compiler_version"
    assert selection_calls == []
    assert "0.8.24" in runner.SUPPORTED_SOLC_VERSIONS


def test_parse_slither_detector_output():
    root = Path("/tmp/chainsentinel-test").resolve()
    data = {"results": {"detectors": [{
        "check": "reentrancy-eth",
        "impact": "High",
        "confidence": "High",
        "description": "External call before state update",
        "elements": [{"source_mapping": {
            "filename_relative": "src/Vault.sol", "lines": [12, 13]
        }}]
    }]}}
    findings = _parse_findings(data, root)
    assert len(findings) == 1
    assert findings[0]["ruleId"] == "reentrancy-eth"
    assert findings[0]["severity"] == "high"
    assert findings[0]["file"] == "src/Vault.sol"
    assert findings[0]["line"] == 12


def test_invalid_slither_json_is_reported_as_failed(monkeypatch):
    monkeypatch.setattr(
        runner.subprocess,
        "run",
        lambda *args, **kwargs: subprocess.CompletedProcess(args[0], 0, "not-json", ""),
    )
    result = runner.run_slither(RunRequest(**payload()))
    assert result["status"] == "failed"
    assert result["engines"][0]["status"] == "failed"
    assert result["engines"][0]["error"]


def test_slither_compile_error_json_is_reported_as_failed(monkeypatch):
    monkeypatch.setattr(
        runner.subprocess,
        "run",
        lambda *args, **kwargs: subprocess.CompletedProcess(
            args[0], 0, "" if args[0][0] == "solc-select" else '{"success": false, "error": "solc not found", "results": {"detectors": []}}', ""
        ),
    )
    result = runner.run_slither(RunRequest(**payload()))
    assert result["status"] == "failed"
    assert result["engines"][0]["status"] == "failed"
    assert "solc not found" in result["engines"][0]["error"]


def test_valid_slither_json_with_findings_is_completed_even_on_nonzero_exit(monkeypatch):
    detector = {
        "check": "reentrancy-eth",
        "impact": "High",
        "confidence": "High",
        "description": "External call before state update",
        "elements": [{"source_mapping": {
            "filename_relative": "src/Vault.sol", "lines": [12, 13]
        }}],
    }
    output = json.dumps({
        "success": True,
        "error": None,
        "results": {"detectors": [detector]},
    })
    monkeypatch.setattr(
        runner.subprocess,
        "run",
        lambda *args, **kwargs: subprocess.CompletedProcess(
            args[0], 0 if args[0][0] == "solc-select" else 255,
            "" if args[0][0] == "solc-select" else output, ""
        ),
    )
    result = runner.run_slither(RunRequest(**payload()))
    assert result["status"] == "completed"
    assert result["engines"][0]["status"] == "completed"
    assert result["engines"][0]["findings"][0]["ruleId"] == "reentrancy-eth"


def test_scans_each_solidity_file_and_deduplicates_imported_findings(monkeypatch):
    body = payload()
    body["files"].append({
        "path": "src/Helper.sol",
        "content": "pragma solidity ^0.8.30; contract Helper {}",
    })
    detector = {
        "check": "reentrancy-eth",
        "impact": "High",
        "confidence": "High",
        "description": "External call before state update",
        "elements": [{"source_mapping": {
            "filename_relative": "src/Vault.sol", "lines": [12, 13]
        }}],
    }
    output = json.dumps({
        "success": True,
        "error": None,
        "results": {"detectors": [detector]},
    })
    targets = []

    def fake_run(args, **kwargs):
        if args[0] == "slither":
            targets.append(args[1])
        return subprocess.CompletedProcess(args, 255 if args[0] == "slither" else 0, output, "")

    monkeypatch.setattr(runner.subprocess, "run", fake_run)
    result = runner.run_slither(RunRequest(**body))
    assert targets == ["src/Vault.sol", "src/Helper.sol"]
    assert result["status"] == "completed"
    assert len(result["engines"][0]["findings"]) == 1


def test_normalizes_commit_pinned_compiler_versions():
    assert runner.normalize_solc_version("v0.8.30+commit.a1b79de6") == "0.8.30"
    assert runner.normalize_solc_version("0.7.6") == "0.7.6"
    assert runner.normalize_solc_version("latest") is None


def test_selects_preinstalled_compiler_version(monkeypatch):
    calls = []
    def fake_run(args, **kwargs):
        calls.append(args)
        return subprocess.CompletedProcess(args, 0, "", "")
    monkeypatch.setattr(runner.subprocess, "run", fake_run)
    assert runner.select_solc_version("0.7.6") == (True, None)
    assert calls[0] == ["solc-select", "use", "0.7.6"]


def test_compiler_selection_and_analysis_are_serialized(monkeypatch):
    active = 0
    maximum_active = 0
    guard = threading.Lock()
    successful_output = json.dumps({"success": True, "error": None, "results": {"detectors": []}})

    def fake_run(args, **kwargs):
        nonlocal active, maximum_active
        with guard:
            active += 1
            maximum_active = max(maximum_active, active)
        time.sleep(0.02)
        with guard:
            active -= 1
        output = "" if args[0] == "solc-select" else successful_output
        return subprocess.CompletedProcess(args, 0, output, "")

    monkeypatch.setattr(runner.subprocess, "run", fake_run)
    request = RunRequest(**payload())
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: runner.run_slither(request), range(2)))
    assert maximum_active == 1
    assert all(result["status"] == "completed" for result in results)
