from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)
ADDRESS = "0x0000000000000000000000000000000000000001"


def valid_payload():
    return {
        "chain": "base",
        "address": ADDRESS,
        "compiler_version": "0.8.24",
        "files": [{"path": "src/Example.sol", "content": "pragma solidity ^0.8.24;"}],
    }


def test_health_endpoint():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_engine_inventory_reports_installed_binaries():
    response = client.get("/api/v1/engines")
    assert response.status_code == 200
    engines = {item["id"]: item for item in response.json()["data"]}
    assert set(engines) == {"slither", "aderyn"}
    assert isinstance(engines["slither"]["available"], bool)
    assert isinstance(engines["aderyn"]["available"], bool)


def test_valid_bundle_is_accepted_but_not_executed():
    response = client.post("/api/v1/scan", json=valid_payload())
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "not_implemented"
    assert body["address"] == ADDRESS.lower()
    assert body["findings"] == []


def test_rejects_path_traversal():
    payload = valid_payload()
    payload["files"][0]["path"] = "../outside.sol"
    response = client.post("/api/v1/scan", json=payload)
    assert response.status_code == 422


def test_rejects_windows_absolute_path():
    payload = valid_payload()
    payload["files"][0]["path"] = "C:\\contracts\\Example.sol"
    response = client.post("/api/v1/scan", json=payload)
    assert response.status_code == 422


def test_rejects_duplicate_paths():
    payload = valid_payload()
    payload["files"].append({"path": "src/Example.sol", "content": "contract Duplicate {}"})
    response = client.post("/api/v1/scan", json=payload)
    assert response.status_code == 422


def test_rejects_bundle_over_two_mib():
    payload = valid_payload()
    payload["files"][0]["content"] = "x" * (2 * 1024 * 1024 + 1)
    response = client.post("/api/v1/scan", json=payload)
    assert response.status_code == 422


def test_rejects_invalid_evm_address():
    payload = valid_payload()
    payload["address"] = "not-an-address"
    response = client.post("/api/v1/scan", json=payload)
    assert response.status_code == 422

def test_rejects_windows_style_path_traversal():
    payload = valid_payload()
    payload["files"][0]["path"] = r"src\\..\\outside.sol"
    response = client.post("/api/v1/scan", json=payload)
    assert response.status_code == 422
