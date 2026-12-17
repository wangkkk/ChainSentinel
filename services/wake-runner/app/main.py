import json
import os
import resource
import subprocess
import tempfile
import time
import threading
from functools import wraps
from importlib.metadata import version
from pathlib import Path, PurePosixPath
from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel, Field, field_validator, model_validator

ENGINE_VERSION = version("eth-wake")
SUPPORTED_SOLC_VERSIONS = frozenset(["0.4.26", "0.5.17", "0.6.12", "0.7.6", "0.8.0", "0.8.17", "0.8.20", "0.8.24", "0.8.26", "0.8.28", "0.8.29", "0.8.30"])
SOLC_VERSION = os.getenv("SUPPORTED_SOLC_VERSION", "0.8.30")
COMPILER_LOCK = threading.RLock()


def normalize_solc_version(value: str | None) -> str | None:
    if not value:
        return None
    import re
    match = re.fullmatch(r"v?(\d+\.\d+\.\d+)(?:\+commit\.[0-9a-fA-F]+)?", value.strip())
    return match.group(1) if match else None


def serialized_compiler(func):
    @wraps(func)
    def wrapper(request):
        with COMPILER_LOCK:
            return func(request)
    return wrapper
TIMEOUT_SECONDS = int(os.getenv("WAKE_TIMEOUT_SECONDS", "120"))
app = FastAPI(title="ChainSentinel Wake Runner", version="0.1.0")


class SourceFile(BaseModel):
    path: str = Field(min_length=1, max_length=240)
    content: str = Field(max_length=512_000)

    @field_validator("path")
    @classmethod
    def validate_path(cls, value: str) -> str:
        normalized = value.replace("\\", "/")
        parts = normalized.split("/")
        if normalized.startswith("/") or ":" in parts[0] or any(p in ("", ".", "..") for p in parts) or "\x00" in normalized or PurePosixPath(normalized).suffix.lower() != ".sol":
            raise ValueError("Wake runner accepts only clean relative .sol source paths")
        return normalized


class RunRequest(BaseModel):
    chain: Literal["ethereum", "bsc", "base"]
    address: str = Field(pattern=r"^0x[a-fA-F0-9]{40}$")
    files: list[SourceFile] = Field(min_length=1, max_length=100)
    compiler_version: str | None = Field(default=None, max_length=80)

    @model_validator(mode="after")
    def validate_bundle(self):
        if sum(len(item.content.encode("utf-8")) for item in self.files) > 2 * 1024 * 1024:
            raise ValueError("source bundle exceeds 2 MiB")
        paths = [item.path for item in self.files]
        if len(paths) != len(set(paths)):
            raise ValueError("source bundle contains duplicate paths")
        return self


def set_limits():
    resource.setrlimit(resource.RLIMIT_CPU, (90, 95))
    resource.setrlimit(resource.RLIMIT_AS, (1536 * 1024 * 1024, 1536 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_FSIZE, (32 * 1024 * 1024, 32 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_NPROC, (32, 32))
    resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))


def normalize(item: dict, root: Path) -> dict:
    detection = item.get("detection") or {}
    location = detection.get("location") or {}
    raw_path = location.get("relative_path") or location.get("path") or ""
    file_path = None
    if raw_path:
        try:
            candidate = Path(raw_path)
            if not candidate.is_absolute():
                candidate = root / candidate
            file_path = candidate.resolve().relative_to(root.resolve()).as_posix()
        except (ValueError, OSError):
            pass
    rule_id = str(item.get("detector_name") or "wake-unknown")
    message = str(detection.get("message") or rule_id)
    impact = str(item.get("impact", "info")).lower()
    confidence = str(item.get("confidence", "medium")).lower()
    return {
        "engine": "wake",
        "ruleId": rule_id,
        "title": rule_id.replace("-", " ").replace("_", " ").title(),
        "description": message,
        "severity": {"high": "high", "medium": "medium", "low": "low", "warning": "low"}.get(impact, "informational"),
        "confidence": confidence if confidence in {"high", "medium", "low"} else "medium",
        "file": file_path,
        "line": location.get("start_line"),
        "endLine": location.get("end_line"),
        "column": location.get("start_col"),
        "evidence": location.get("source"),
        "raw": item,
    }


@app.get("/health")
def health():
    return {"status": "ok", "service": "wake-runner", "engine": "wake", "version": ENGINE_VERSION, "solc_version": SOLC_VERSION, "supported_solc_versions": sorted(SUPPORTED_SOLC_VERSIONS)}


@app.get("/api/v1/engine")
def engine():
    return {"engine": "wake", "version": ENGINE_VERSION, "solc_version": SOLC_VERSION, "supported_solc_versions": sorted(SUPPORTED_SOLC_VERSIONS)}


@app.post("/api/v1/run")
@serialized_compiler
def run(request: RunRequest):
    started = time.monotonic()
    compiler = normalize_solc_version(request.compiler_version)
    if compiler not in SUPPORTED_SOLC_VERSIONS:
        return {"engine": "wake", "version": ENGINE_VERSION, "status": "skipped", "duration_ms": 0, "findings": [],
                "error": f"Unsupported Solidity compiler: {request.compiler_version or 'unspecified'}."}
    selected = subprocess.run(["wake", "svm", "use", compiler], capture_output=True, text=True, timeout=60, check=False)
    if selected.returncode != 0:
        return {"engine": "wake", "version": ENGINE_VERSION, "status": "failed", "duration_ms": 0, "findings": [],
                "error": (selected.stderr or selected.stdout or f"Could not select Solidity {compiler}.")[-2000:]}

    with tempfile.TemporaryDirectory(prefix="chainsentinel-wake-") as temp:
        root = Path(temp).resolve()
        for source in request.files:
            target = (root / source.path).resolve()
            if not target.is_relative_to(root):
                return {"engine": "wake", "version": ENGINE_VERSION, "status": "failed", "duration_ms": 0, "findings": [], "error": "Source path escaped workspace."}
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(source.content, encoding="utf-8")

        command = ["wake", "detect", "--no-artifacts", "--target-version", compiler, "--export", "json", "all"]
        try:
            completed = subprocess.run(command, cwd=root, env={**os.environ, "NO_COLOR": "1"},
                capture_output=True, text=True, timeout=TIMEOUT_SECONDS, check=False, preexec_fn=set_limits)
        except subprocess.TimeoutExpired:
            return {"engine": "wake", "version": ENGINE_VERSION, "status": "failed", "duration_ms": int((time.monotonic()-started)*1000), "findings": [], "error": f"Wake timed out after {TIMEOUT_SECONDS} seconds."}
        except OSError as error:
            return {"engine": "wake", "version": ENGINE_VERSION, "status": "failed", "duration_ms": int((time.monotonic()-started)*1000), "findings": [], "error": f"Could not start Wake: {str(error)[:500]}"}

        output = root / ".wake" / "detections.json"
        if completed.returncode not in (0, 3):
            error = (completed.stderr or completed.stdout or "Wake compilation or analysis failed.")[-4000:]
            return {"engine": "wake", "version": ENGINE_VERSION, "status": "failed", "duration_ms": int((time.monotonic()-started)*1000), "findings": [], "error": error}
        if not output.is_file():
            return {"engine": "wake", "version": ENGINE_VERSION, "status": "failed", "duration_ms": int((time.monotonic()-started)*1000), "findings": [], "error": "Wake did not produce detections.json."}
        try:
            raw = json.loads(output.read_text(encoding="utf-8"))
            if not isinstance(raw, list):
                raise ValueError("Expected a JSON array")
            findings = [normalize(item, root) for item in raw if isinstance(item, dict) and not item.get("suppressed", False)]
        except (OSError, json.JSONDecodeError, ValueError) as error:
            return {"engine": "wake", "version": ENGINE_VERSION, "status": "failed", "duration_ms": int((time.monotonic()-started)*1000), "findings": [], "error": f"Could not parse Wake output: {str(error)[:1000]}"}
        return {"engine": "wake", "version": ENGINE_VERSION, "status": "completed", "duration_ms": int((time.monotonic()-started)*1000), "findings": findings}
