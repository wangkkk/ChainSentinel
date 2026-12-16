from fastapi.testclient import TestClient
from app.main import app, parse_findings, choose_entrypoint, SourceFile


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


def test_file_size_limit_allows_mythril_signature_database(monkeypatch):
    import resource
    from app.main import set_limits

    applied = {}
    monkeypatch.setattr(resource, "setrlimit", lambda key, value: applied.__setitem__(key, value))
    set_limits()
    assert applied[resource.RLIMIT_FSIZE] == (256 * 1024 * 1024, 256 * 1024 * 1024)
