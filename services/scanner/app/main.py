from typing import Literal
import os

import httpx
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator

app = FastAPI(title="ChainSentinel Scanner", version="0.5.0")
RUNNER_URL = os.getenv("RUNNER_URL", "http://runner:8010").rstrip("/")
WAKE_RUNNER_URL = os.getenv("WAKE_RUNNER_URL", "http://wake-runner:8011").rstrip("/")
RUNNER_TIMEOUT_SECONDS = float(os.getenv("RUNNER_TIMEOUT_SECONDS", "150"))
WAKE_RUNNER_TIMEOUT_SECONDS = float(os.getenv("WAKE_RUNNER_TIMEOUT_SECONDS", "150"))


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
    chain: Literal["ethereum", "bsc", "base"]
    address: str = Field(pattern=r"^0x[a-fA-F0-9]{40}$")
    files: list[SourceFile] = Field(min_length=1, max_length=100)
    compiler_version: str | None = Field(default=None, max_length=80)

    @model_validator(mode="after")
    def validate_bundle(self):
        if sum(len(file.content.encode("utf-8")) for file in self.files) > 2 * 1024 * 1024:
            raise ValueError("source bundle exceeds 2 MiB")
        paths = [file.path for file in self.files]
        if len(paths) != len(set(paths)):
            raise ValueError("source bundle contains duplicate paths")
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


@app.get("/health")
def health():
    ready = {}
    for name, url in (("slither", RUNNER_URL), ("wake", WAKE_RUNNER_URL)):
        try:
            ready[name] = httpx.get(f"{url}/health", timeout=2.0).status_code == 200
        except httpx.HTTPError:
            ready[name] = False
    healthy = all(ready.values())
    return JSONResponse(status_code=200 if healthy else 503, content={
        "status": "ok" if healthy else "degraded", "service": "scanner", "engines": ready
    })


@app.get("/api/v1/engines")
def engines():
    inventory = []
    for name, url, endpoint in (
        ("slither", RUNNER_URL, "/api/v1/engines"),
        ("wake", WAKE_RUNNER_URL, "/api/v1/engine")
    ):
        try:
            response = httpx.get(f"{url}{endpoint}", timeout=5.0)
            response.raise_for_status()
            details = response.json()
            available = bool(details.get("slither", True))
            inventory.append({"id": name, "available": available,
                              "version": details.get("slither_version") or details.get("version"),
                              "role": "primary-static" if name == "slither" else "secondary-static"})
        except httpx.HTTPError as error:
            inventory.append({"id": name, "available": False, "role": "primary-static" if name == "slither" else "secondary-static",
                              "error": str(error)[:500]})
    return {"data": inventory}


@app.post("/api/v1/scan")
def scan(request: ScanRequest):
    payload = {
        "chain": request.chain, "address": request.address.lower(),
        "compiler_version": request.compiler_version,
        "files": [item.model_dump() for item in request.files]
    }
    wake_payload = {**payload, "files": [
        item for item in payload["files"] if item["path"].lower().endswith(".sol")
    ]}
    wake_result = _engine_call(WAKE_RUNNER_URL, "wake", wake_payload, WAKE_RUNNER_TIMEOUT_SECONDS) if wake_payload["files"] else {
        "engine": "wake", "status": "skipped", "findings": [], "duration_ms": 0,
        "error": "No Solidity source files were provided to Wake."
    }
    engines = [
        _engine_call(RUNNER_URL, "slither", payload, RUNNER_TIMEOUT_SECONDS),
        wake_result
    ]
    statuses = [item.get("status") for item in engines]
    if "completed" in statuses:
        status = "completed"
    elif statuses and all(value == "skipped" for value in statuses):
        status = "blocked"
    else:
        status = "failed"
    errors = [f"{item.get('engine')}: {item.get('error')}" for item in engines if item.get("error")]
    return {
        "chain": request.chain, "address": request.address.lower(), "status": status,
        "message": "; ".join(errors)[:2000] if errors else None,
        "engines": engines
    }
