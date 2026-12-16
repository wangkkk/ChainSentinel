import json
import os
import re
import resource
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator

app = FastAPI(title="ChainSentinel Isolated Runner", version="0.1.0")
SUPPORTED_SOLC = os.getenv("SUPPORTED_SOLC_VERSION", "0.8.30")
TIMEOUT_SECONDS = int(os.getenv("SLITHER_TIMEOUT_SECONDS", "120"))
MAX_OUTPUT_BYTES = 10 * 1024 * 1024


class SourceFile(BaseModel):
    path: str = Field(min_length=1, max_length=240)
    content: str = Field(max_length=512_000)

    @field_validator("path")
    @classmethod
    def safe_relative_path(cls, value: str) -> str:
        normalized = value.replace("\\", "/")
        parts = normalized.split("/")
        if normalized.startswith("/") or (parts and ":" in parts[0]) or any(
            part in ("", ".", "..") for part in parts
        ) or "\x00" in normalized:
            raise ValueError("source path must be a clean relative path")
        return normalized


class RunRequest(BaseModel):
    chain: Literal["ethereum", "bsc", "base"]
    address: str = Field(pattern=r"^0x[a-fA-F0-9]{40}$")
    compiler_version: str | None = Field(default=None, max_length=80)
    files: list[SourceFile] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def validate_bundle(self):
        if sum(len(item.content.encode("utf-8")) for item in self.files) > 2 * 1024 * 1024:
            raise ValueError("source bundle exceeds 2 MiB")
        if len({item.path for item in self.files}) != len(self.files):
            raise ValueError("duplicate source paths")
        if not any(item.path.endswith(".sol") for item in self.files):
            raise ValueError("no Solidity source file found")
        return self


def _limits():
    resource.setrlimit(resource.RLIMIT_CPU, (90, 90))
    resource.setrlimit(resource.RLIMIT_AS, (1536 * 1024 * 1024, 1536 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_OUTPUT_BYTES, MAX_OUTPUT_BYTES))
    resource.setrlimit(resource.RLIMIT_NOFILE, (128, 128))
    resource.setrlimit(resource.RLIMIT_NPROC, (64, 64))


def _severity(impact: str) -> str:
    return {
        "HIGH": "high",
        "MEDIUM": "medium",
        "LOW": "low",
        "INFORMATIONAL": "informational",
        "OPTIMIZATION": "informational",
    }.get(impact.upper(), "informational")


def _confidence(value: str) -> str:
    return value.lower() if value.lower() in {"high", "medium", "low"} else "low"


def _parse_findings(payload: dict, source_root: Path) -> list[dict]:
    detectors = payload.get("results", {}).get("detectors", [])
    findings = []
    for item in detectors:
        elements = item.get("elements") or []
        mapping = (elements[0].get("source_mapping") or {}) if elements else {}
        filename = mapping.get("filename_relative") or mapping.get("filename")
        if filename:
            try:
                candidate = Path(filename)
                if not candidate.is_absolute():
                    candidate = source_root / candidate
                filename = candidate.resolve().relative_to(source_root.resolve()).as_posix()
            except (ValueError, OSError):
                filename = None
        lines = mapping.get("lines") or []
        line = min((number for number in lines if isinstance(number, int) and number > 0), default=None)
        end_line = max((number for number in lines if isinstance(number, int) and number > 0), default=line)
        description = item.get("description", "").strip()
        check = item.get("check", "slither-unknown")
        title = check.replace("-", " ").replace("_", " ").strip().title()
        findings.append({
            "engine": "slither",
            "ruleId": check,
            "title": title or "Slither finding",
            "description": description[:12000],
            "severity": _severity(item.get("impact", "INFORMATIONAL")),
            "confidence": _confidence(item.get("confidence", "low")),
            "file": filename,
            "line": line,
            "endLine": end_line,
            "evidence": description[:4000],
            "raw": item,
        })
    return findings


@app.get("/health")
def health():
    return {"status": "ok", "service": "isolated-runner"}


@app.get("/api/v1/engines")
def engines():
    try:
        version = subprocess.run(["slither", "--version"], capture_output=True, text=True, timeout=5, check=True).stdout.strip()
        solc = subprocess.run(["solc", "--version"], capture_output=True, text=True, timeout=5, check=True).stdout
    except (OSError, subprocess.SubprocessError) as error:
        return {"slither": False, "error": str(error)}
    return {"slither": True, "slither_version": version, "solc_version": solc.splitlines()[-1] if solc else "unknown"}


@app.post("/api/v1/run")
def run_slither(request: RunRequest):
    if request.compiler_version is None:
        return {
            "status": "blocked", "message": "源码包未提供 Solidity 编译器版本，无法选择匹配的编译器。",
            "engines": [{"engine": "slither", "status": "skipped", "findings": [], "duration_ms": 0,
                         "error": "compiler_version_missing"}]
        }
    if not re.fullmatch(r"v?0\.8\.30(?:\+commit\.[0-9a-fA-F]+)?", request.compiler_version):
        return {
            "status": "blocked", "message": f"当前隔离执行器仅预装 solc {SUPPORTED_SOLC}，不会使用不匹配的编译器。",
            "engines": [{"engine": "slither", "status": "skipped", "findings": [], "duration_ms": 0,
                         "error": "unsupported_compiler_version"}]
        }

    with tempfile.TemporaryDirectory(prefix="chainsentinel-") as temporary:
        root = Path(temporary).resolve()
        for item in request.files:
            target = (root / item.path).resolve()
            if root not in target.parents:
                raise HTTPException(status_code=422, detail="invalid source path")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(item.content, encoding="utf-8")

        started = time.monotonic()
        try:
            process = subprocess.run(
                ["slither", next(item.path for item in request.files if item.path.endswith(".sol")), "--json", "-"],
                cwd=root,
                capture_output=True,
                text=True,
                timeout=TIMEOUT_SECONDS,
                check=False,
                preexec_fn=_limits,
                env={"PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
                     "HOME": "/home/runner", "TMPDIR": "/tmp", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"},
            )
        except subprocess.TimeoutExpired:
            return {
                "status": "failed",
                "message": "Slither 超过执行时限，未获得完整结果。",
                "engines": [{"engine": "slither", "version": None, "status": "failed",
                             "duration_ms": TIMEOUT_SECONDS * 1000, "findings": [],
                             "error": "execution_timeout"}]
            }

        duration_ms = int((time.monotonic() - started) * 1000)
        raw_output = process.stdout
        if len(raw_output.encode("utf-8", errors="replace")) > MAX_OUTPUT_BYTES:
            return {"status": "failed", "message": "Slither 输出超过限制。",
                    "engines": [{"engine": "slither", "status": "failed", "duration_ms": duration_ms,
                                 "findings": [], "error": "output_limit_exceeded"}]}
        try:
            parsed = json.loads(raw_output)
        except json.JSONDecodeError:
            detail = (process.stderr or raw_output or "Slither did not return JSON")[-3000:]
            return {"status": "failed", "message": "Slither 未返回有效 JSON，扫描未完成。",
                    "engines": [{"engine": "slither", "status": "failed", "duration_ms": duration_ms,
                                 "findings": [], "error": detail}]}

        if parsed.get("success") is not True:
            detail = str(parsed.get("error") or process.stderr or "Solidity compilation or analysis failed")[-3000:]
            return {"status": "failed", "message": "Slither 编译或分析未成功，扫描未完成。",
                    "engines": [{"engine": "slither", "status": "failed", "duration_ms": duration_ms,
                                 "findings": [], "error": detail}]}

        findings = _parse_findings(parsed, root)
        if process.returncode not in (0, 1):
            error = (process.stderr or "Slither execution failed")[-3000:]
            engine_status = "failed"
        else:
            error = None
            engine_status = "completed"
        return {
            "status": "completed" if engine_status == "completed" else "failed",
            "message": "Slither 分析完成。" if engine_status == "completed" else "Slither 执行失败。",
            "engines": [{
                "engine": "slither", "version": "0.11.6", "status": engine_status,
                "duration_ms": duration_ms, "findings": findings, "error": error
            }]
        }
