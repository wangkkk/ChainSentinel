from fastapi.testclient import TestClient
from app.main import app, parse_findings, choose_entrypoint, SourceFile, RunRequest, run


def test_parse_swc_findings_to_shared_shape():
    findings = parse_findings({
        "issues": [{
            "swc-id": "107",
            "title": "External calls",
            "description": "A call occurs before state update.",
            "severity": "High",
            "lineno": 27,
            "code": "target.call(data)"
        }]
    }, "src/Vault.sol")
    assert len(findings) == 1
    assert findings[0]["engine"] == "mythril"
    assert findings[0]["ruleId"] == "swc-107"
    assert findings[0]["category"] == "reentrancy"
    assert findings[0]["severity"] == "high"
    assert findings[0]["file"] == "src/Vault.sol"
    assert findings[0]["line"] == 27


def test_empty_issue_list_is_a_valid_clean_result():
    assert parse_findings({"issues": []}, "Vault.sol") == []


def test_missing_issue_array_is_rejected():
    try:
        parse_findings({}, "Vault.sol")
        assert False, "expected malformed output to fail"
    except ValueError as error:
        assert "issues array" in str(error)


def test_selects_contract_name_entrypoint():
    files = [
        SourceFile(path="interfaces/IVault.sol", content="interface IVault {}"),
        SourceFile(path="src/Vault.sol", content="contract Vault {}")
    ]
    assert choose_entrypoint(files, "Vault").path == "src/Vault.sol"


def test_falls_back_to_first_solidity_file():
    files = [SourceFile(path="A.sol", content="contract A {}"), SourceFile(path="B.sol", content="contract B {}")]
    assert choose_entrypoint(files, None).path == "A.sol"


def test_health_and_engine_endpoints_are_available():
    client = TestClient(app)
    response = client.get("/api/v1/engine")
    assert response.status_code == 200
    assert response.json()["engine"] == "mythril"


def test_file_size_limit_allows_mythril_signature_database():
    from app.main import file_size_limit

    assert file_size_limit() == (256 * 1024 * 1024, 256 * 1024 * 1024)


def test_solc_failure_is_not_reported_as_clean_scan(monkeypatch):
    import json
    from types import SimpleNamespace
    import app.main as runner

    def fake_run(*args, **kwargs):
        kwargs["stdout"].write(json.dumps({"success": False, "error": "Solc could not read the source", "issues": []}).encode())
        kwargs["stderr"].write(b"")
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(runner.subprocess, "run", fake_run)
    request = RunRequest(
        chain="ethereum",
        address="0x1111111111111111111111111111111111111111",
        compiler_version="0.8.30",
        contract_name="Example",
        files=[SourceFile(path="src/Example.sol", content="pragma solidity 0.8.30; contract Example {}")]
    )
    result = run(request)
    assert result["status"] == "failed"
    assert "could not read" in result["error"]


def test_builds_mythril_relative_source_target():
    from app.main import build_target_argument

    assert build_target_argument("src/Vault.sol", "Vault") == "src/Vault.sol:Vault"
    assert build_target_argument("src/Vault.sol", None) == "src/Vault.sol"


def test_normalizes_supported_compiler_versions():
    from app.main import SUPPORTED_SOLC_VERSIONS, normalize_solc_version

    assert len(SUPPORTED_SOLC_VERSIONS) == 12
    assert normalize_solc_version("v0.8.30+commit.a1b79de6") == "0.8.30"
    assert normalize_solc_version("0.4.26") == "0.4.26"
    assert normalize_solc_version("latest") is None


def test_engine_advertises_compiler_matrix():
    from fastapi.testclient import TestClient
    from app.main import app, SUPPORTED_SOLC_VERSIONS

    response = TestClient(app).get("/api/v1/engine")
    assert response.status_code == 200
    assert set(response.json()["supported_solc_versions"]) == set(SUPPORTED_SOLC_VERSIONS)


def test_analysis_uses_requested_compiler_without_mutating_global_selection(monkeypatch):
    import json
    from types import SimpleNamespace
    import app.main as runner

    captured = {}

    def fake_run(command, **kwargs):
        captured["command"] = command
        captured["env"] = kwargs["env"]
        kwargs["stdout"].write(json.dumps({"success": True, "issues": []}).encode())
        kwargs["stderr"].write(b"")
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(runner.subprocess, "run", fake_run)
    request = RunRequest(
        chain="ethereum",
        address="0x1111111111111111111111111111111111111111",
        compiler_version="0.4.26",
        contract_name="Example",
        files=[SourceFile(path="src/Example.sol", content="pragma solidity 0.4.26; contract Example {}")]
    )
    result = run(request)
    assert result["status"] == "completed"
    assert captured["env"]["SOLC_VERSION"] == "0.4.26"


def test_oversized_mythril_output_is_rejected_without_memory_capture(monkeypatch):
    from types import SimpleNamespace
    import app.main as runner

    def fake_run(command, **kwargs):
        kwargs["stdout"].write(b"x" * (runner.MAX_OUTPUT_BYTES + 1))
        kwargs["stderr"].write(b"")
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(runner.subprocess, "run", fake_run)
    request = RunRequest(
        chain="ethereum",
        address="0x1111111111111111111111111111111111111111",
        compiler_version="0.8.30",
        contract_name="Example",
        files=[SourceFile(path="src/Example.sol", content="pragma solidity 0.8.30; contract Example {}")]
    )
    result = run(request)
    assert result["status"] == "failed"
    assert "output exceeded" in result["error"].lower()
