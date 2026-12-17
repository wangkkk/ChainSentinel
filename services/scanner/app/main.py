from typing import Literal
import os
import re

import httpx
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator

app = FastAPI(title="ChainSentinel Scanner", version="0.6.0")
RUNNER_URL = os.getenv("RUNNER_URL", "http://runner:8010").rstrip("/")
WAKE_RUNNER_URL = os.getenv("WAKE_RUNNER_URL", "http://wake-runner:8011").rstrip("/")
MYTHRIL_RUNNER_URL = os.getenv("MYTHRIL_RUNNER_URL", "").rstrip("/")
FUZZ_RUNNER_URL = os.getenv("FUZZ_RUNNER_URL", "http://fuzz-runner:8013").rstrip("/")
FUZZ_RUNNER_TIMEOUT_SECONDS = float(os.getenv("FUZZ_RUNNER_TIMEOUT_SECONDS", "420"))
RUNNER_TIMEOUT_SECONDS = float(os.getenv("RUNNER_TIMEOUT_SECONDS", "150"))
WAKE_RUNNER_TIMEOUT_SECONDS = float(os.getenv("WAKE_RUNNER_TIMEOUT_SECONDS", "150"))
MYTHRIL_RUNNER_TIMEOUT_SECONDS = float(os.getenv("MYTHRIL_RUNNER_TIMEOUT_SECONDS", "220"))


class SourceFile(BaseModel):
    path: str = Field(min_length=1, max_length=240)
    content: str = Field(max_length=512_000)

    @field_validator("path")
    @classmethod
    def validate_path(cls, value: str) -> str:
        normalized = value.replace("\\", "/")
        parts = normalized.split("/")
        if normalized.startswith("/") or (parts and ":" in parts[0]) or any(part in ("", ".", "..") for part in parts) or "\x00" in normalized:
            raise ValueError("source paths must be clean relative paths without traversal")
        return normalized


class ScanRequest(BaseModel):
    chain: Literal["ethereum", "bsc", "base", "polygon", "arbitrum", "optimism", "avalanche"]
    address: str = Field(pattern=r"^0x[a-fA-F0-9]{40}$")
    files: list[SourceFile] = Field(min_length=1, max_length=100)
    compiler_version: str | None = Field(default=None, max_length=80)
    contract_name: str | None = Field(default=None, max_length=180)
    analysis_profile: Literal["standard", "deep"] = "standard"
    custom_rules: list[dict] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def validate_bundle(self):
        if sum(len(file.content.encode("utf-8")) for file in self.files) > 2 * 1024 * 1024:
            raise ValueError("source bundle exceeds 2 MiB")
        paths = [file.path for file in self.files]
        if len(paths) != len(set(paths)):
            raise ValueError("source bundle contains duplicate paths")
        return self


class FuzzRequest(BaseModel):
    chain: Literal["ethereum", "bsc", "base", "polygon", "arbitrum", "optimism", "avalanche"]
    address: str = Field(pattern=r"^0x[a-fA-F0-9]{40}$")
    contract_name: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,79}$")
    compiler_version: str = Field(default="0.8.30", max_length=80)
    files: list[SourceFile] = Field(min_length=1, max_length=100)
    test_limit: int = Field(default=10000, ge=100, le=100000)
    seq_len: int = Field(default=50, ge=1, le=100)
    timeout_seconds: int = Field(default=60, ge=10, le=180)

    @model_validator(mode="after")
    def validate_bundle(self):
        if sum(len(file.content.encode("utf-8")) for file in self.files) > 2 * 1024 * 1024:
            raise ValueError("source bundle exceeds 2 MiB")
        if len({file.path for file in self.files}) != len(self.files):
            raise ValueError("source bundle contains duplicate paths")
        normalized = self.compiler_version.removeprefix("v").split("+commit.", 1)[0]
        if normalized not in {"0.4.26", "0.5.17", "0.6.12", "0.7.6", "0.8.0", "0.8.17", "0.8.20", "0.8.24", "0.8.26", "0.8.28", "0.8.29", "0.8.30"}:
            raise ValueError("unsupported Solidity compiler version for the fuzz runner")
        return self


def _engine_call(url: str, engine: str, payload: dict, timeout: float) -> dict:
    try:
        response = httpx.post(f"{url}/api/v1/run", json=payload, timeout=timeout)
        response.raise_for_status()
        result = response.json()
        if isinstance(result.get("engines"), list):
            candidates = result["engines"]
            return candidates[0] if candidates else {
                "engine": engine, "status": "failed", "findings": [], "duration_ms": 0,
                "error": result.get("message", "Runner returned no engine result.")
            }
        result.setdefault("engine", engine)
        result.setdefault("findings", [])
        result.setdefault("duration_ms", 0)
        return result
    except httpx.TimeoutException:
        return {"engine": engine, "status": "failed", "findings": [], "duration_ms": int(timeout * 1000),
                "error": f"{engine} runner timed out."}
    except (httpx.HTTPError, ValueError) as error:
        return {"engine": engine, "status": "failed", "findings": [], "duration_ms": 0,
                "error": f"{engine} runner unavailable: {str(error)[:500]}"}


def _custom_rules_call(payload: dict, rules: list[dict]) -> dict:
    try:
        response = httpx.post(
            f"{RUNNER_URL}/api/v1/custom-rules/run",
            json={**payload, "rules": rules},
            timeout=RUNNER_TIMEOUT_SECONDS
        )
        response.raise_for_status()
        result = response.json()
        result.setdefault("engine", "custom-rules")
        result.setdefault("findings", [])
        result.setdefault("duration_ms", 0)
        return result
    except httpx.TimeoutException:
        return {"engine": "custom-rules", "status": "failed", "findings": [],
                "duration_ms": int(RUNNER_TIMEOUT_SECONDS * 1000),
                "error": "Custom rule runner timed out."}
    except (httpx.HTTPError, ValueError) as error:
        return {"engine": "custom-rules", "status": "failed", "findings": [],
                "duration_ms": 0, "error": f"Custom rule runner unavailable: {str(error)[:500]}"}


@app.get("/health")
def health():
    ready = {}
    for name, url in (("slither", RUNNER_URL), ("wake", WAKE_RUNNER_URL)):
        try:
            ready[name] = httpx.get(f"{url}/health", timeout=2.0).status_code == 200
        except httpx.HTTPError:
            ready[name] = False
    if MYTHRIL_RUNNER_URL:
        try:
            ready["mythril"] = httpx.get(f"{MYTHRIL_RUNNER_URL}/health", timeout=2.0).status_code == 200
        except httpx.HTTPError:
            ready["mythril"] = False
    healthy = ready.get("slither", False) and ready.get("wake", False)
    return JSONResponse(status_code=200 if healthy else 503, content={
        "status": "ok" if healthy else "degraded", "service": "scanner", "engines": ready
    })


@app.get("/api/v1/engines")
def engines():
    inventory = []
    for name, url, endpoint, role in (
        ("slither", RUNNER_URL, "/api/v1/engines", "primary-static"),
        ("wake", WAKE_RUNNER_URL, "/api/v1/engine", "secondary-static")
    ):
        try:
            response = httpx.get(f"{url}{endpoint}", timeout=5.0)
            response.raise_for_status()
            details = response.json()
            available = bool(details.get("slither", True))
            inventory.append({"id": name, "available": available,
                              "version": details.get("slither_version") or details.get("version"),
                              "role": role})
        except httpx.HTTPError as error:
            inventory.append({"id": name, "available": False, "role": role, "error": str(error)[:500]})
    try:
        response = httpx.get(f"{FUZZ_RUNNER_URL}/api/v1/engine", timeout=5.0)
        response.raise_for_status()
        details = response.json()
        inventory.append({"id": "foundry-echidna", "available": True, "enabled": True,
                          "version": details.get("version"), "role": "dynamic-fuzzing"})
    except httpx.HTTPError as error:
        inventory.append({"id": "foundry-echidna", "available": False, "enabled": True,
                          "role": "dynamic-fuzzing", "error": str(error)[:500]})
    if not MYTHRIL_RUNNER_URL:
        inventory.append({"id": "mythril", "available": False, "enabled": False, "role": "symbolic-execution"})
    else:
        try:
            response = httpx.get(f"{MYTHRIL_RUNNER_URL}/api/v1/engine", timeout=5.0)
            response.raise_for_status()
            details = response.json()
            inventory.append({"id": "mythril", "available": True, "enabled": True,
                              "version": details.get("version"), "role": "symbolic-execution"})
        except httpx.HTTPError as error:
            inventory.append({"id": "mythril", "available": False, "enabled": True,
                              "role": "symbolic-execution", "error": str(error)[:500]})
    return {"data": inventory}


@app.post("/api/v1/scan")
def scan(request: ScanRequest):
    payload = {
        "chain": request.chain, "address": request.address.lower(),
        "compiler_version": request.compiler_version,
        "contract_name": request.contract_name,
        "files": [item.model_dump() for item in request.files]
    }
    wake_payload = {**payload, "files": [
        item for item in payload["files"] if item["path"].lower().endswith(".sol")
    ]}
    wake_result = _engine_call(WAKE_RUNNER_URL, "wake", wake_payload, WAKE_RUNNER_TIMEOUT_SECONDS) if wake_payload["files"] else {
        "engine": "wake", "status": "skipped", "findings": [], "duration_ms": 0,
        "error": "No Solidity source files were provided to Wake."
    }
    engine_results = [
        _engine_call(RUNNER_URL, "slither", payload, RUNNER_TIMEOUT_SECONDS),
        wake_result
    ]
    if request.custom_rules:
        engine_results.append(_custom_rules_call(payload, request.custom_rules))

    if request.analysis_profile == "deep":
        if not MYTHRIL_RUNNER_URL:
            mythril_result = {
                "engine": "mythril", "status": "skipped", "findings": [], "duration_ms": 0,
                "error": "Mythril is not enabled. Start the optional Mythril runner to use the deep profile."
            }
        else:
            mythril_result = _engine_call(
                MYTHRIL_RUNNER_URL, "mythril", payload, MYTHRIL_RUNNER_TIMEOUT_SECONDS
            )
        engine_results.append(mythril_result)

    statuses = [item.get("status") for item in engine_results]
    custom_rule_result = next((item for item in engine_results if item.get("engine") == "custom-rules"), None)
    custom_rules_failed = bool(request.custom_rules) and custom_rule_result is not None and custom_rule_result.get("status") == "failed"
    custom_rules_blocked = bool(request.custom_rules) and custom_rule_result is not None and custom_rule_result.get("status") == "skipped"
    if custom_rules_failed:
        status = "failed"
    elif custom_rules_blocked:
        status = "blocked"
    elif request.analysis_profile == "deep" and engine_results[-1].get("status") == "skipped":
        status = "blocked"
    elif request.analysis_profile == "deep" and engine_results[-1].get("status") != "completed":
        status = "failed"
    elif "completed" in statuses:
        status = "completed"
    elif statuses and all(value == "skipped" for value in statuses):
        status = "blocked"
    else:
        status = "failed"
    errors = [f"{item.get('engine')}: {item.get('error')}" for item in engine_results if item.get("error")]
    return {
        "chain": request.chain, "address": request.address.lower(), "status": status,
        "message": "; ".join(errors)[:2000] if errors else None,
        "engines": engine_results
    }


@app.post("/api/v1/fuzz/run")
def fuzz(request: FuzzRequest):
    payload = request.model_dump()
    try:
        response = httpx.post(
            f"{FUZZ_RUNNER_URL}/api/v1/run",
            json=payload,
            timeout=FUZZ_RUNNER_TIMEOUT_SECONDS
        )
        response.raise_for_status()
        result = response.json()
        if not isinstance(result, dict) or not isinstance(result.get("engines"), list):
            return {"status": "failed", "message": "Fuzz runner returned an invalid response.", "engines": []}
        return result
    except httpx.TimeoutException:
        return {"status": "failed", "message": "Foundry/Echidna fuzz runner timed out.", "engines": []}
    except (httpx.HTTPError, ValueError) as error:
        return {"status": "failed", "message": f"Foundry/Echidna fuzz runner unavailable: {str(error)[:500]}", "engines": []}
