import json
import os
import re
import resource
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel, Field, field_validator, model_validator

ENGINE_VERSION = os.getenv("MYTHRIL_VERSION", "0.24.8")
SUPPORTED_SOLC = os.getenv("SUPPORTED_SOLC_VERSION", "0.8.30")
SUPPORTED_SOLC_VERSIONS = frozenset(["0.4.26", "0.5.17", "0.6.12", "0.7.6", "0.8.0", "0.8.17", "0.8.20", "0.8.24", "0.8.26", "0.8.28", "0.8.29", "0.8.30"])
def timeout_seconds() -> int:
    return int(os.getenv("MYTHRIL_TIMEOUT_SECONDS", "180"))
MAX_FILE_SIZE_BYTES = 256 * 1024 * 1024
MAX_OUTPUT_BYTES = 8 * 1024 * 1024

def normalize_solc_version(value: str | None) -> str | None:
    if not value:
        return None
    match = re.fullmatch(r"v?(\d+\.\d+\.\d+)(?:\+commit\.[0-9a-fA-F]+)?", value.strip())
    return match.group(1) if match else None

app = FastAPI(title="ChainSentinel Mythril Runner", version="0.1.0")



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
        if not normalized.lower().endswith(".sol"):
            raise ValueError("Mythril accepts only Solidity source files")
        return normalized


class RunRequest(BaseModel):
    chain: Literal["ethereum", "bsc", "base", "polygon", "arbitrum", "optimism", "avalanche"]
    address: str = Field(pattern=r"^0x[a-fA-F0-9]{40}$")
    compiler_version: str | None = Field(default=None, max_length=80)
    contract_name: str | None = Field(default=None, max_length=180)
    files: list[SourceFile] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def validate_bundle(self):
        if sum(len(item.content.encode("utf-8")) for item in self.files) > 2 * 1024 * 1024:
            raise ValueError("source bundle exceeds 2 MiB")
        if len({item.path for item in self.files}) != len(self.files):
            raise ValueError("duplicate source paths")
        return self


def file_size_limit() -> tuple[int, int]:
    return (MAX_FILE_SIZE_BYTES, MAX_FILE_SIZE_BYTES)


def set_limits():
    resource.setrlimit(resource.RLIMIT_CPU, (timeout_seconds() + 10, timeout_seconds() + 15))
    resource.setrlimit(resource.RLIMIT_AS, (3 * 1024 * 1024 * 1024, 3 * 1024 * 1024 * 1024))
    # Mythril initializes its local signature database before analysis. That database\n    # is larger than the stdout/stderr cap, so keep file writes bounded separately.\n    resource.setrlimit(resource.RLIMIT_FSIZE, (256 * 1024 * 1024, 256 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_NPROC, (64, 64))
    resource.setrlimit(resource.RLIMIT_NOFILE, (128, 128))


def choose_entrypoint(files: list[SourceFile], contract_name: str | None) -> SourceFile:
    if contract_name:
        pattern = re.compile(
            rf"\b(?:abstract\s+)?(?:contract|library)\s+{re.escape(contract_name)}\b"
        )
        for item in files:
            if pattern.search(item.content):
                return item
    return files[0]


def build_target_argument(path: str, contract_name: str | None) -> str:
    return f"{path}:{contract_name}" if contract_name else path


def severity(value: str) -> str:
    normalized = str(value or "").lower()
    return {
        "high": "high", "medium": "medium", "low": "low",
        "informational": "informational", "info": "informational"
    }.get(normalized, "informational")


def category(swc_id: str) -> str:
    return {
        "101": "arithmetic", "102": "arithmetic", "103": "arithmetic",
        "104": "unchecked-call", "105": "access-control", "106": "access-control",
        "107": "reentrancy", "108": "access-control", "109": "access-control",
        "110": "access-control", "111": "access-control", "112": "low-level-call",
        "113": "dos", "114": "transaction-ordering", "115": "access-control",
        "116": "access-control", "117": "dos", "118": "access-control",
        "119": "arithmetic", "120": "weak-randomness", "121": "access-control",
        "122": "access-control", "123": "dos", "124": "access-control",
        "125": "access-control", "126": "access-control", "127": "control-flow",
        "128": "timestamp-dependence", "129": "access-control", "130": "dos",
        "131": "access-control", "132": "access-control", "133": "reentrancy",
        "134": "dos", "135": "access-control", "136": "access-control",
        "137": "access-control", "138": "access-control", "139": "access-control",
        "140": "access-control", "141": "access-control", "142": "access-control",
        "143": "access-control", "144": "access-control", "145": "access-control",
        "146": "access-control", "147": "access-control", "148": "access-control",
        "149": "access-control", "150": "access-control"
    }.get(swc_id, "other")


def parse_findings(payload: dict, entrypoint: str) -> list[dict]:
    issues = payload.get("issues")
    if not isinstance(issues, list):
        raise ValueError("Mythril JSON output does not contain an issues array")
    findings = []
    for issue in issues:
        if not isinstance(issue, dict):
            continue
        swc = str(issue.get("swc-id") or issue.get("swc_id") or "unknown").replace("SWC-", "")
        title = str(issue.get("title") or f"SWC-{swc} finding")
        description = str(issue.get("description") or title)
        line = issue.get("lineno") or issue.get("line")
        if not isinstance(line, int) or line < 1:
            line = None
        filename = issue.get("filename") or entrypoint
        if isinstance(filename, str):
            filename = Path(filename).name if Path(filename).is_absolute() else filename
        findings.append({
            "engine": "mythril",
            "ruleId": f"swc-{swc}",
            "category": category(swc),
            "title": title[:500],
            "description": description[:12000],
            "severity": severity(issue.get("severity")),
            "confidence": "medium",
            "file": filename,
            "line": line,
            "endLine": line,
            "evidence": str(issue.get("code") or description)[:4000],
            "raw": issue
        })
    return findings


@app.get("/health")
def health():
    try:
        version = subprocess.run(["myth", "version"], capture_output=True, text=True, timeout=5, check=True).stdout.strip()
        solc = subprocess.run(["solc", "--version"], capture_output=True, text=True, timeout=5, check=True).stdout
    except (OSError, subprocess.SubprocessError) as error:
        return {"status": "degraded", "service": "mythril-runner", "error": str(error)[:500]}
    return {"status": "ok", "service": "mythril-runner", "engine": "mythril",
            "version": version or ENGINE_VERSION, "solc_version": solc.splitlines()[-1] if solc else "unknown", "supported_solc_versions": sorted(SUPPORTED_SOLC_VERSIONS)}


@app.get("/api/v1/engine")
def engine():
    return {"engine": "mythril", "version": ENGINE_VERSION, "solc_version": SUPPORTED_SOLC, "supported_solc_versions": sorted(SUPPORTED_SOLC_VERSIONS)}


@app.post("/api/v1/run")
def run(request: RunRequest):
    started = time.monotonic()
    compiler = normalize_solc_version(request.compiler_version)
    if compiler not in SUPPORTED_SOLC_VERSIONS:
        return {"engine": "mythril", "version": ENGINE_VERSION, "status": "skipped",
                "duration_ms": 0, "findings": [], "error": f"Unsupported Solidity compiler: {request.compiler_version or 'unspecified'}"}

    workspace = Path.home() / "work"
    workspace.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="chainsentinel-mythril-", dir=workspace) as temporary:
        root = Path(temporary).resolve()
        for source in request.files:
            target = (root / source.path).resolve()
            if not target.is_relative_to(root):
                return {"engine": "mythril", "version": ENGINE_VERSION, "status": "failed",
                        "duration_ms": 0, "findings": [], "error": "Source path escaped workspace."}
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(source.content, encoding="utf-8")

        entrypoint = choose_entrypoint(request.files, request.contract_name)
        target = (root / entrypoint.path).resolve()
        # Mythril resolves source paths through solc's import callback.
        # Use a workspace-relative path rather than an absolute temporary path.
        target_argument = build_target_argument(entrypoint.path, request.contract_name)
        command = [
            "myth", "analyze", target_argument,
            "--execution-timeout", str(timeout_seconds()),
            "--max-depth", "22",
            "--transaction-count", "2",
            "--no-onchain-data",
            "--solc-args", f"--allow-paths {root} --base-path .",
            "-o", "json"
        ]
        try:
            # Redirect output to temporary files instead of capture_output, which
            # buffers arbitrary compiler/analyzer output in process memory.
            with tempfile.TemporaryFile() as stdout_file, tempfile.TemporaryFile() as stderr_file:
                completed = subprocess.run(
                    command, cwd=root, env={**os.environ, "NO_COLOR": "1", "SOLC_VERSION": compiler},
                    stdout=stdout_file, stderr=stderr_file, timeout=timeout_seconds() + 20,
                    check=False, preexec_fn=set_limits
                )
                stdout_size = stdout_file.tell()
                stderr_size = stderr_file.tell()
                if stdout_size > MAX_OUTPUT_BYTES or stderr_size > MAX_OUTPUT_BYTES:
                    return {"engine": "mythril", "version": ENGINE_VERSION, "status": "failed",
                            "duration_ms": int((time.monotonic()-started)*1000), "findings": [],
                            "error": "Mythril output exceeded the size limit."}
                stdout_file.seek(0)
                stdout = stdout_file.read(MAX_OUTPUT_BYTES + 1).decode("utf-8", errors="replace")
                stderr_file.seek(max(0, stderr_size - 4000))
                stderr = stderr_file.read(4000).decode("utf-8", errors="replace")
        except subprocess.TimeoutExpired:
            return {"engine": "mythril", "version": ENGINE_VERSION, "status": "failed",
                    "duration_ms": int((time.monotonic()-started)*1000), "findings": [],
                    "error": f"Mythril timed out after {timeout_seconds()} seconds."}
        except OSError as error:
            return {"engine": "mythril", "version": ENGINE_VERSION, "status": "failed",
                    "duration_ms": int((time.monotonic()-started)*1000), "findings": [],
                    "error": f"Could not start Mythril: {str(error)[:500]}"}

        output = stdout.strip()
        try:
            payload = json.loads(output)
        except json.JSONDecodeError:
            start, end = output.find("{"), output.rfind("}")
            if start < 0 or end <= start:
                error = (stderr or output or "Mythril returned no JSON output.")[-4000:]
                return {"engine": "mythril", "version": ENGINE_VERSION, "status": "failed",
                        "duration_ms": int((time.monotonic()-started)*1000), "findings": [], "error": error}
            try:
                payload = json.loads(output[start:end + 1])
            except json.JSONDecodeError:
                error = (stderr or output or "Mythril returned invalid JSON.")[-4000:]
                return {"engine": "mythril", "version": ENGINE_VERSION, "status": "failed",
                        "duration_ms": int((time.monotonic()-started)*1000), "findings": [], "error": error}
        if payload.get("success") is False:
            error = str(payload.get("error") or "Mythril reported an unsuccessful analysis.")
            return {"engine": "mythril", "version": ENGINE_VERSION, "status": "failed",
                    "duration_ms": int((time.monotonic()-started)*1000), "findings": [],
                    "error": error[:4000]}
        try:
            findings = parse_findings(payload, entrypoint.path)
        except ValueError as error:
            return {"engine": "mythril", "version": ENGINE_VERSION, "status": "failed",
                    "duration_ms": int((time.monotonic()-started)*1000), "findings": [], "error": str(error)}
        result = {"engine": "mythril", "version": ENGINE_VERSION, "status": "completed",
                  "duration_ms": int((time.monotonic()-started)*1000), "findings": findings}
        if os.getenv("MYTHRIL_DEBUG_OUTPUT") == "true":
            result["debug"] = {
                "returncode": completed.returncode,
                "stdout": stdout[:8000],
                "stderr": stderr[:4000]
            }
        return result
