from typing import Literal
import shutil

from fastapi import FastAPI
from pydantic import BaseModel, Field, field_validator, model_validator

app = FastAPI(title="ChainSentinel Scanner", version="0.3.0")


class SourceFile(BaseModel):
    path: str = Field(min_length=1, max_length=240)
    content: str = Field(max_length=512_000)

    @field_validator("path")
    @classmethod
    def validate_path(cls, value: str) -> str:
        normalized = value.replace("\\\\", "/")
        parts = normalized.split("/")
        if (
            normalized.startswith("/")
            or (parts and ":" in parts[0])
            or any(part in ("", ".", "..") for part in parts)
            or "\\x00" in normalized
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
    return {"status": "ok", "service": "scanner"}


@app.get("/api/v1/engines")
def engines():
    return {"data": [
        {"id": "slither", "available": shutil.which("slither") is not None, "role": "primary-static"},
        {"id": "aderyn", "available": shutil.which("aderyn") is not None, "role": "secondary-static"}
    ]}


@app.post("/api/v1/scan")
def scan(request: ScanRequest):
    # Do not execute untrusted source in this service process. A dedicated,
    # network-disabled sandbox runner with resource limits is required first.
    return {
        "chain": request.chain,
        "address": request.address.lower(),
        "status": "not_implemented",
        "findings": [],
        "message": "Source bundle validated, but engine execution is blocked until the isolated runner is deployed."
    }
