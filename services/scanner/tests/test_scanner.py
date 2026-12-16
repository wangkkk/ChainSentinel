from fastapi.testclient import TestClient
import httpx
import app.main as scanner

client = TestClient(scanner.app)
ADDRESS = "0x0000000000000000000000000000000000000001"


def valid_payload():
    return {"chain": "base", "address": ADDRESS, "compiler_version": "0.8.30",
            "files": [{"path": "src/Example.sol", "content": "pragma solidity ^0.8.30;"}]}


def test_health_endpoint_reports_runner_state(monkeypatch):
    class Response:
        status_code = 200
    monkeypatch.setattr(scanner.httpx, "get", lambda *args, **kwargs: Response())
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["runner"] == "ready"


def test_engine_inventory_uses_runner(monkeypatch):
    class Response:
        def raise_for_status(self): pass
        def json(self): return {"slither": True, "slither_version": "0.11.6"}
    monkeypatch.setattr(scanner.httpx, "get", lambda *args, **kwargs: Response())
    body = client.get("/api/v1/engines").json()
    assert body["data"] == [{"id": "slither", "available": True,
                             "version": "0.11.6", "role": "primary-static"}]


def test_valid_bundle_is_forwarded_to_isolated_runner(monkeypatch):
    class Response:
        def raise_for_status(self): pass
        def json(self):
            return {"status": "completed", "engines": [{"engine": "slither", "status": "completed",
                    "duration_ms": 15, "findings": []}]}
    captured = {}
    def fake_post(url, **kwargs):
        captured["url"] = url
        captured["json"] = kwargs["json"]
        return Response()
    monkeypatch.setattr(scanner.httpx, "post", fake_post)
    response = client.post("/api/v1/scan", json=valid_payload())
    assert response.status_code == 200
    assert response.json()["status"] == "completed"
    assert captured["json"]["address"] == ADDRESS.lower()
    assert captured["json"]["compiler_version"] == "0.8.30"


def test_runner_unavailable_is_blocked(monkeypatch):
    def fail(*args, **kwargs):
        raise httpx.ConnectError("connection refused")
    monkeypatch.setattr(scanner.httpx, "post", fail)
    response = client.post("/api/v1/scan", json=valid_payload())
    assert response.json()["status"] == "blocked"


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
