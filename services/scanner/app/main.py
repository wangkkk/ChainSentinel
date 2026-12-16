from typing import Literal
import os

import httpx
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator

app = FastAPI(title="ChainSentinel Scanner", version="0.4.0")
RUNNER_URL = os.getenv("RUNNER_URL", "http://runner:8010").rstrip("/")
RUNNER_TIMEOUT_SECONDS = float(os.getenv("RUNNER_TIMEOUT_SECONDS", "150"))


class SourceFile(BaseModel):
    path: str = Field(min_length=1, max_length=240)
    content: str = Field(max_length=512_000)

    @field_validator("path")
    @classmethod
    def validate_path(cls, value: str) -> str:
        normalized = value.replace("\\", "/")
        parts = normalized.split("/")
        if (
            normalized.startswith("/")
            or (parts and ":" in parts[0])
            or any(part in ("", ".", "..") for part in parts)
            or "\x00" in normalized
        ):
            raise ValueError("source paths must be clean relative paths without traversal")
        return normalized


class ScanRequest(BaseModel):
    chain: Literal["ethereum", "bsc", "base"]
    address: str = Field(pattern=r"^0x[a-fA-F0-9]{40}$")
    files: list[SourceFile] = Field(min_length=1, max_length=100)
    compiler_version: str | None = Field(default=None, max_length=80)

    @model_validator(mode="after")
    def validate_bundle(self):
        total_bytes = sum(len(file.content.encode("utf-8")) for file in self.files)
        if total_bytes > 2 * 1024 * 1024:
            raise ValueError("source bundle exceeds 2 MiB")
        paths = [file.path for file in self.files]
        if len(paths) != len(set(paths)):
            raise ValueError("source bundle contains duplicate paths")
        return self


@app.get("/health")
def health():
    runner_ready = False
    try:
        response = httpx.get(f"{RUNNER_URL}/health", timeout=2.0)
        runner_ready = response.status_code == 200
    except httpx.HTTPError:
        pass
    return JSONResponse(
        status_code=200 if runner_ready else 503,
        content={
            "status": "ok" if runner_ready else "degraded",
            "service": "scanner",
            "runner": "ready" if runner_ready else "unavailable"
        }
    )


@app.get("/api/v1/engines")
def engines():
    try:
        response = httpx.get(f"{RUNNER_URL}/api/v1/engines", timeout=5.0)
        response.raise_for_status()
        inventory = response.json()
        return {"data": [
            {"id": "slither", "available": bool(inventory.get("slither")),
             "version": inventory.get("slither_version"), "role": "primary-static"}
        ]}
    except httpx.HTTPError as error:
        return {"data": [
            {"id": "slither", "available": False, "role": "primary-static",
             "error": str(error)}
        ]}


@app.post("/api/v1/scan")
def scan(request: ScanRequest):
    payload = {
        "chain": request.chain,
        "address": request.address.lower(),
        "compiler_version": request.compiler_version,
        "files": [item.model_dump() for item in request.files]
    }
    try:
        response = httpx.post(
            f"{RUNNER_URL}/api/v1/run",
            json=payload,
            timeout=RUNNER_TIMEOUT_SECONDS
        )
        response.raise_for_status()
        result = response.json()
    except httpx.TimeoutException:
        return {
            "chain": request.chain, "address": request.address.lower(),
            "status": "failed", "findings": [], "engines": [],
            "message": "隔离扫描执行器响应超时。"
        }
    except httpx.HTTPError as error:
        return {
            "chain": request.chain, "address": request.address.lower(),
            "status": "blocked", "findings": [], "engines": [],
            "message": f"隔离扫描执行器不可用：{str(error)[:500]}"
        }
    result["chain"] = request.chain
    result["address"] = request.address.lower()
    result.setdefault("findings", [])
    return result
