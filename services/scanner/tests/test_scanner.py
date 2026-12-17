from fastapi.testclient import TestClient
import httpx
import app.main as scanner

client = TestClient(scanner.app)
ADDRESS = "0x0000000000000000000000000000000000000001"


def valid_payload():
    return {"chain": "base", "address": ADDRESS, "compiler_version": "0.8.30",
            "files": [{"path": "src/Example.sol", "content": "pragma solidity ^0.8.30;"}]}


def test_health_endpoint_reports_required_runners(monkeypatch):
    class Response:
        status_code = 200
    monkeypatch.setattr(scanner.httpx, "get", lambda *args, **kwargs: Response())
    monkeypatch.setattr(scanner, "MYTHRIL_RUNNER_URL", "")
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["engines"] == {"slither": True, "wake": True}


def test_engine_inventory_includes_optional_mythril(monkeypatch):
    class Response:
        def __init__(self, payload): self.payload = payload
        def raise_for_status(self): pass
        def json(self): return self.payload
    def fake_get(url, **kwargs):
        if url.endswith("/api/v1/engines"):
            return Response({"slither": True, "slither_version": "0.11.6"})
        if url.endswith("/api/v1/engine"):
            return Response({"version": "echidna-2.3.1+foundry"})
        return Response({"engine": "wake", "version": "5.0.0"})
    monkeypatch.setattr(scanner.httpx, "get", fake_get)
    monkeypatch.setattr(scanner, "MYTHRIL_RUNNER_URL", "")
    body = client.get("/api/v1/engines").json()
    assert [item["id"] for item in body["data"]] == ["slither", "wake", "foundry-echidna", "mythril"]
    assert all(item["available"] for item in body["data"][:3])
    assert body["data"][3]["available"] is False


def test_valid_standard_bundle_is_forwarded_to_static_runners(monkeypatch):
    class Response:
        def __init__(self, engine): self.engine = engine
        def raise_for_status(self): pass
        def json(self):
            return {"engine": self.engine, "status": "completed", "duration_ms": 15, "findings": []}
    captured = []
    def fake_post(url, **kwargs):
        captured.append((url, kwargs["json"]))
        return Response("wake" if "wake-runner" in url else "slither")
    monkeypatch.setattr(scanner.httpx, "post", fake_post)
    monkeypatch.setattr(scanner, "MYTHRIL_RUNNER_URL", "")
    response = client.post("/api/v1/scan", json=valid_payload())
    assert response.status_code == 200
    assert response.json()["status"] == "completed"
    assert {item[0].split("//")[1].split("/")[0] for item in captured} == {"runner:8010", "wake-runner:8011"}
    assert all(item[1]["address"] == ADDRESS.lower() for item in captured)
    assert all(item[1]["compiler_version"] == "0.8.30" for item in captured)


def test_deep_profile_calls_mythril_when_enabled(monkeypatch):
    class Response:
        def __init__(self, engine): self.engine = engine
        def raise_for_status(self): pass
        def json(self):
            return {"engine": self.engine, "status": "completed", "duration_ms": 25, "findings": []}
    captured = []
    def fake_post(url, **kwargs):
        captured.append(url)
        return Response("mythril" if "mythril-runner" in url else "static")
    monkeypatch.setattr(scanner.httpx, "post", fake_post)
    monkeypatch.setattr(scanner, "MYTHRIL_RUNNER_URL", "http://mythril-runner:8012")
    response = client.post("/api/v1/scan", json={**valid_payload(), "analysis_profile": "deep"})
    assert response.json()["status"] == "completed"
    assert any("mythril-runner:8012" in url for url in captured)
    assert len(captured) == 3


def test_deep_profile_is_blocked_when_mythril_is_not_enabled(monkeypatch):
    class Response:
        def __init__(self, engine): self.engine = engine
        def raise_for_status(self): pass
        def json(self):
            return {"engine": self.engine, "status": "completed", "duration_ms": 25, "findings": []}
    monkeypatch.setattr(scanner.httpx, "post", lambda url, **kwargs: Response("static"))
    monkeypatch.setattr(scanner, "MYTHRIL_RUNNER_URL", "")
    response = client.post("/api/v1/scan", json={**valid_payload(), "analysis_profile": "deep"})
    body = response.json()
    assert body["status"] == "blocked"
    assert body["engines"][-1]["engine"] == "mythril"
    assert body["engines"][-1]["status"] == "skipped"


def test_all_runners_unavailable_is_failed(monkeypatch):
    def fail(*args, **kwargs):
        raise httpx.ConnectError("connection refused")
    monkeypatch.setattr(scanner.httpx, "post", fail)
    response = client.post("/api/v1/scan", json=valid_payload())
    assert response.json()["status"] == "failed"


def test_rejects_path_traversal():
    body = valid_payload()
    body["files"][0]["path"] = "../outside.sol"
    assert client.post("/api/v1/scan", json=body).status_code == 422


def test_rejects_windows_absolute_path():
    body = valid_payload()
    body["files"][0]["path"] = "C:\\contracts\\Example.sol"
    assert client.post("/api/v1/scan", json=body).status_code == 422


def test_rejects_duplicate_paths():
    body = valid_payload()
    body["files"].append({"path": "src/Example.sol", "content": "contract Duplicate {}"})
    assert client.post("/api/v1/scan", json=body).status_code == 422


def test_rejects_bundle_over_two_mib():
    body = valid_payload()
    body["files"][0]["content"] = "x" * (2 * 1024 * 1024 + 1)
    assert client.post("/api/v1/scan", json=body).status_code == 422


def test_rejects_invalid_evm_address():
    body = valid_payload()
    body["address"] = "not-an-address"
    assert client.post("/api/v1/scan", json=body).status_code == 422


def test_rejects_windows_style_path_traversal():
    body = valid_payload()
    body["files"][0]["path"] = r"src\..\outside.sol"
    assert client.post("/api/v1/scan", json=body).status_code == 422


def test_custom_rules_are_run_in_the_isolated_slither_runner(monkeypatch):
    class Response:
        def __init__(self, payload): self.payload = payload
        def raise_for_status(self): pass
        def json(self): return self.payload
    rule = {
        "id": "avoid-tx-origin",
        "name": "Avoid tx.origin",
        "description": "Do not use tx.origin for authorization.",
        "category": "access-control",
        "severity": "high",
        "confidence": "high",
        "match": {"type": "member_access", "base": "tx", "member": "origin"}
    }
    urls = []
    def fake_post(url, **kwargs):
        urls.append(url)
        if url.endswith("/api/v1/custom-rules/run"):
            return Response({"engine": "custom-rules", "status": "completed", "findings": [], "duration_ms": 5})
        engine = "wake" if "wake-runner" in url else "slither"
        return Response({"engine": engine, "status": "completed", "findings": [], "duration_ms": 5})
    monkeypatch.setattr(scanner.httpx, "post", fake_post)
    monkeypatch.setattr(scanner, "MYTHRIL_RUNNER_URL", "")
    response = client.post("/api/v1/scan", json={**valid_payload(), "custom_rules": [rule]})
    body = response.json()
    assert body["status"] == "completed"
    assert any(item["engine"] == "custom-rules" for item in body["engines"])
    assert any(url.endswith("/api/v1/custom-rules/run") for url in urls)


def test_custom_rule_runner_failure_fails_the_scan(monkeypatch):
    class Response:
        def __init__(self, payload): self.payload = payload
        def raise_for_status(self): pass
        def json(self): return self.payload
    def fake_post(url, **kwargs):
        if url.endswith("/api/v1/custom-rules/run"):
            return Response({"engine": "custom-rules", "status": "failed", "findings": [], "error": "compile failed"})
        return Response({"engine": "static", "status": "completed", "findings": [], "duration_ms": 5})
    monkeypatch.setattr(scanner.httpx, "post", fake_post)
    monkeypatch.setattr(scanner, "MYTHRIL_RUNNER_URL", "")
    rule = {
        "id": "avoid-tx-origin",
        "name": "Avoid tx.origin",
        "description": "Do not use tx.origin for authorization.",
        "category": "access-control",
        "severity": "high",
        "confidence": "high",
        "match": {"type": "member_access", "base": "tx", "member": "origin"}
    }
    response = client.post("/api/v1/scan", json={**valid_payload(), "custom_rules": [rule]})
    assert response.json()["status"] == "failed"


def valid_fuzz_payload():
    return {
        "chain": "ethereum",
        "address": ADDRESS,
        "contract_name": "EchidnaCounter",
        "compiler_version": "0.8.30",
        "files": [{"path": "test/Fuzz.t.sol", "content": "pragma solidity ^0.8.30; contract EchidnaCounter { function echidna_ok() public pure returns (bool) { return true; } }"}],
        "test_limit": 1000,
        "seq_len": 20,
        "timeout_seconds": 30
    }


def test_fuzz_route_forwards_bounded_harness_to_isolated_runner(monkeypatch):
    class Response:
        def raise_for_status(self): pass
        def json(self):
            return {"status": "completed", "engines": [
                {"engine": "foundry", "status": "completed", "findings": []},
                {"engine": "echidna", "status": "completed", "findings": []}
            ]}
    captured = {}
    def fake_post(url, **kwargs):
        captured["url"] = url
        captured["payload"] = kwargs["json"]
        captured["timeout"] = kwargs["timeout"]
        return Response()
    monkeypatch.setattr(scanner.httpx, "post", fake_post)
    response = client.post("/api/v1/fuzz/run", json=valid_fuzz_payload())
    assert response.status_code == 200
    assert response.json()["status"] == "completed"
    assert captured["url"] == scanner.FUZZ_RUNNER_URL + "/api/v1/run"
    assert captured["payload"]["contract_name"] == "EchidnaCounter"
    assert captured["timeout"] == scanner.FUZZ_RUNNER_TIMEOUT_SECONDS


def test_fuzz_route_rejects_unbounded_or_unsupported_requests():
    body = valid_fuzz_payload()
    body["test_limit"] = 1000000
    assert client.post("/api/v1/fuzz/run", json=body).status_code == 422
    body = valid_fuzz_payload()
    body["compiler_version"] = "0.8.27"
    assert client.post("/api/v1/fuzz/run", json=body).status_code == 422


def test_fuzz_request_accepts_supported_legacy_compiler():
    body = valid_fuzz_payload()
    body["compiler_version"] = "0.4.26"
    response = client.post("/api/v1/fuzz/run", json=body)
    assert response.status_code == 200


def test_scan_and_fuzz_models_accept_all_supported_evm_chains():
    from app.main import ScanRequest, FuzzRequest

    chains = ["ethereum", "bsc", "base", "polygon", "arbitrum", "optimism", "avalanche"]
    for chain in chains:
        scan = ScanRequest(
            chain=chain,
            address=ADDRESS,
            files=[{"path": "Vault.sol", "content": "pragma solidity 0.8.30; contract Vault {}"}]
        )
        fuzz = FuzzRequest(
            chain=chain,
            address=ADDRESS,
            contract_name="Vault",
            compiler_version="0.8.30",
            files=[{"path": "Vault.sol", "content": "pragma solidity 0.8.30; contract Vault {}"}]
        )
        assert scan.chain == chain
        assert fuzz.chain == chain
