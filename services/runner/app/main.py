import json
import os
import re
import resource
import subprocess
import tempfile
import time
from functools import wraps
from threading import Lock
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator

from app.custom_rule_schema import validate_rule

app = FastAPI(title="ChainSentinel Isolated Runner", version="0.1.0")
SUPPORTED_SOLC_VERSIONS = {
    version.strip() for version in os.getenv(
        "SUPPORTED_SOLC_VERSIONS", "0.4.26,0.5.17,0.6.12,0.7.6,0.8.0,0.8.17,0.8.20,0.8.24,0.8.26,0.8.28,0.8.29,0.8.30"
    ).split(",") if version.strip()
}
TIMEOUT_SECONDS = int(os.getenv("SLITHER_TIMEOUT_SECONDS", "120"))
MAX_OUTPUT_BYTES = 10 * 1024 * 1024
CUSTOM_RULE_TIMEOUT_SECONDS = int(os.getenv("CUSTOM_RULE_TIMEOUT_SECONDS", "90"))
SOLC_SELECTION_LOCK = Lock()


def serialize_solc_selection(function):
    @wraps(function)
    def wrapped(*args, **kwargs):
        # solc-select changes a process-wide symlink; keep selection and the
        # complete analysis together so concurrent requests cannot cross compilers.
        with SOLC_SELECTION_LOCK:
            return function(*args, **kwargs)
    return wrapped


def normalize_solc_version(value: str | None) -> str | None:
    if not value:
        return None
    match = re.fullmatch(r"v?(\d+\.\d+\.\d+)(?:\+commit\.[0-9a-fA-F]+)?", value.strip())
    return match.group(1) if match else None


def select_solc_version(version: str) -> tuple[bool, str | None]:
    home = os.getenv("HOME", "/home/runner")
    env = {
        **os.environ,
        "HOME": home,
        "PATH": f"{home}/.solc-select:" + os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
        "TMPDIR": "/tmp"
    }
    try:
        selected = subprocess.run(
            ["solc-select", "use", version], capture_output=True, text=True,
            timeout=20, check=False, env=env
        )
    except (OSError, subprocess.SubprocessError) as error:
        return False, str(error)[:500]
    if selected.returncode != 0:
        return False, (selected.stderr or selected.stdout or "solc-select failed")[-1000:]
    return True, None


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


class CustomRulesRequest(BaseModel):
    chain: Literal["ethereum", "bsc", "base"]
    address: str = Field(pattern=r"^0x[a-fA-F0-9]{40}$")
    compiler_version: str | None = Field(default=None, max_length=80)
    files: list[SourceFile] = Field(min_length=1, max_length=100)
    rules: list[dict] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def validate_bundle(self):
        if sum(len(item.content.encode("utf-8")) for item in self.files) > 2 * 1024 * 1024:
            raise ValueError("source bundle exceeds 2 MiB")
        if len({item.path for item in self.files}) != len(self.files):
            raise ValueError("duplicate source paths")
        if not any(item.path.endswith(".sol") for item in self.files):
            raise ValueError("no Solidity source file found")
        normalized = [validate_rule(rule) for rule in self.rules]
        if len({rule["id"] for rule in normalized}) != len(normalized):
            raise ValueError("duplicate custom rule ids")
        self.rules = normalized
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
    return {"slither": True, "slither_version": version, "solc_version": solc.splitlines()[-1] if solc else "unknown", "supported_solc_versions": sorted(SUPPORTED_SOLC_VERSIONS)}


@app.post("/api/v1/run")
@serialize_solc_selection
def run_slither(request: RunRequest):
    if request.compiler_version is None:
        return {
            "status": "blocked", "message": "源码包未提供 Solidity 编译器版本，无法选择匹配的编译器。",
            "engines": [{"engine": "slither", "status": "skipped", "findings": [], "duration_ms": 0,
                         "error": "compiler_version_missing"}]
        }
    compiler_version = normalize_solc_version(request.compiler_version)
    if compiler_version not in SUPPORTED_SOLC_VERSIONS:
        return {
            "status": "blocked", "message": f"当前隔离执行器未预装 solc {request.compiler_version}，不会使用不匹配的编译器。",
            "engines": [{"engine": "slither", "status": "skipped", "findings": [], "duration_ms": 0,
                         "error": "unsupported_compiler_version"}]
        }

    selected, selection_error = select_solc_version(compiler_version)
    if not selected:
        return {"status":"failed","message":"无法切换到源码包指定的 Solidity 编译器。","engines":[{"engine":"slither","status":"failed","findings":[],"duration_ms":0,"error":f"solc_selection_failed:{selection_error}"}]}

    with tempfile.TemporaryDirectory(prefix="chainsentinel-") as temporary:
        root = Path(temporary).resolve()
        for item in request.files:
            target = (root / item.path).resolve()
            if root not in target.parents:
                raise HTTPException(status_code=422, detail="invalid source path")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(item.content, encoding="utf-8")

        started = time.monotonic()
        findings_by_key = {}
        errors = []
        output_bytes = 0
        source_paths = [item.path for item in request.files if item.path.endswith(".sol")]

        for source_path in source_paths:
            remaining = TIMEOUT_SECONDS - (time.monotonic() - started)
            if remaining <= 0:
                errors.append("execution_timeout")
                break
            try:
                process = subprocess.run(
                    ["slither", source_path, "--json", "-"],
                    cwd=root,
                    capture_output=True,
                    text=True,
                    timeout=remaining,
                    check=False,
                    preexec_fn=_limits,
                    env={"PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
                         "HOME": os.getenv("HOME", "/home/runner"), "TMPDIR": "/tmp", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"},
                )
            except subprocess.TimeoutExpired:
                errors.append(f"execution_timeout:{source_path}")
                break

            raw_output = process.stdout
            output_bytes += len(raw_output.encode("utf-8", errors="replace"))
            if output_bytes > MAX_OUTPUT_BYTES:
                errors.append("output_limit_exceeded")
                break
            try:
                parsed = json.loads(raw_output)
            except json.JSONDecodeError:
                detail = (process.stderr or raw_output or "Slither did not return JSON")[-1000:]
                errors.append(f"invalid_json:{source_path}:{detail}")
                continue

            if not isinstance(parsed, dict) or parsed.get("success") is not True:
                detail = str(parsed.get("error") if isinstance(parsed, dict) else "Invalid Slither JSON object")
                errors.append(f"analysis_failed:{source_path}:{detail[-1000:]}")
                continue

            for finding in _parse_findings(parsed, root):
                # Imports can cause the same detector result to appear for multiple entrypoints.
                key = (
                    finding["ruleId"], finding.get("file"), finding.get("line"),
                    finding["title"], finding["description"]
                )
                findings_by_key[key] = finding

        duration_ms = int((time.monotonic() - started) * 1000)
        findings = list(findings_by_key.values())
        if errors:
            detail = "; ".join(errors)[-3000:]
            return {
                "status": "failed",
                "message": "部分 Solidity 源文件未能完成分析，当前结果不完整。",
                "engines": [{"engine": "slither", "version": "0.11.6", "status": "failed",
                             "duration_ms": duration_ms, "findings": findings, "error": detail}]
            }

        # Slither may return a non-zero exit code when findings are present.
        # Its JSON success flag is the authoritative signal that analysis output is complete.
        return {
            "status": "completed",
            "message": "Slither 分析完成。",
            "engines": [{
                "engine": "slither", "version": "0.11.6", "status": "completed",
                "duration_ms": duration_ms, "findings": findings, "error": None
            }]
        }


@app.post("/api/v1/custom-rules/run")
@serialize_solc_selection
def run_custom_rules(request: CustomRulesRequest):
    started = time.monotonic()
    compiler_version = normalize_solc_version(request.compiler_version)
    if compiler_version not in SUPPORTED_SOLC_VERSIONS:
        return {"engine": "custom-rules", "version": "1", "status": "skipped",
                "duration_ms": 0, "findings": [],
                "error": f"Unsupported or missing Solidity compiler: {request.compiler_version}"}
    selected, selection_error = select_solc_version(compiler_version)
    if not selected:
        return {"engine":"custom-rules","version":"1","status":"failed","duration_ms":int((time.monotonic()-started)*1000),"findings":[],"error":f"solc_selection_failed:{selection_error}"}
    with tempfile.TemporaryDirectory(prefix="chainsentinel-custom-rules-") as temporary:
        root = Path(temporary).resolve()
        for source in request.files:
            target = (root / source.path).resolve()
            if not target.is_relative_to(root):
                raise HTTPException(status_code=422, detail="Source path escaped workspace.")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(source.content, encoding="utf-8")

        rules_path = root / ".chainsentinel-custom-rules.json"
        rules_path.write_text(json.dumps(request.rules), encoding="utf-8")
        try:
            completed = subprocess.run(
                ["python", "-m", "app.custom_rule_cli", str(root), str(rules_path)],
                cwd=root, env={**os.environ, "PYTHONPATH": "/app", "TMPDIR": "/tmp"},
                capture_output=True, text=True, timeout=CUSTOM_RULE_TIMEOUT_SECONDS,
                check=False, preexec_fn=_limits
            )
        except subprocess.TimeoutExpired:
            return {"engine": "custom-rules", "version": "1", "status": "failed",
                    "duration_ms": int((time.monotonic()-started)*1000), "findings": [],
                    "error": f"Custom rule analysis timed out after {CUSTOM_RULE_TIMEOUT_SECONDS} seconds."}
        except OSError as error:
            return {"engine": "custom-rules", "version": "1", "status": "failed",
                    "duration_ms": int((time.monotonic()-started)*1000), "findings": [],
                    "error": f"Could not start custom rule analyzer: {str(error)[:500]}"}

        if completed.returncode != 0:
            detail = (completed.stderr or completed.stdout or "Custom rule analysis failed.")[-3000:]
            return {"engine": "custom-rules", "version": "1", "status": "failed",
                    "duration_ms": int((time.monotonic()-started)*1000), "findings": [], "error": detail}
        try:
            payload = json.loads(completed.stdout)
            findings = payload.get("findings")
            if not isinstance(findings, list):
                raise ValueError("custom rule analyzer did not return a findings array")
        except (json.JSONDecodeError, ValueError) as error:
            return {"engine": "custom-rules", "version": "1", "status": "failed",
                    "duration_ms": int((time.monotonic()-started)*1000), "findings": [],
                    "error": str(error)}
        return {"engine": "custom-rules", "version": "1", "status": "completed",
                "duration_ms": int((time.monotonic()-started)*1000), "findings": findings}
