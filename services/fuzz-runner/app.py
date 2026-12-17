import json
import os
import re
import resource
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator

app = FastAPI(title="ChainSentinel Foundry and Echidna Runner", version="0.1.0")
SUPPORTED_SOLC = os.getenv("SUPPORTED_SOLC_VERSION", "0.8.30")
SUPPORTED_SOLC_VERSIONS = frozenset(["0.4.26", "0.5.17", "0.6.12", "0.7.6", "0.8.0", "0.8.17", "0.8.20", "0.8.24", "0.8.26", "0.8.28", "0.8.29", "0.8.30"])
def normalize_solc_version(value: str | None) -> str | None:
    if not value:
        return None
    match = re.fullmatch(r"v?(\d+\.\d+\.\d+)(?:\+commit\.[0-9a-fA-F]+)?", value.strip())
    return match.group(1) if match else None


MAX_OUTPUT_BYTES = 10 * 1024 * 1024


class SourceFile(BaseModel):
    path: str = Field(min_length=1, max_length=240)
    content: str = Field(max_length=512_000)

    @field_validator("path")
    @classmethod
    def safe_path(cls, value: str) -> str:
        normalized = value.replace("\\", "/")
        parts = normalized.split("/")
        if normalized.startswith("/") or (parts and ":" in parts[0]) or any(
            part in ("", ".", "..") for part in parts
        ) or "\x00" in normalized:
            raise ValueError("source path must be a clean relative path")
        if normalized.lower() == "foundry.toml" or normalized.lower() == "echidna.yaml":
            raise ValueError("runner configuration files are managed by ChainSentinel")
        return normalized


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
        if sum(len(item.content.encode("utf-8")) for item in self.files) > 2 * 1024 * 1024:
            raise ValueError("source bundle exceeds 2 MiB")
        if len({item.path for item in self.files}) != len(self.files):
            raise ValueError("duplicate source paths")
        if not any(item.path.lower().endswith(".sol") for item in self.files):
            raise ValueError("no Solidity source file found")
        if normalize_solc_version(self.compiler_version) not in SUPPORTED_SOLC_VERSIONS:
            raise ValueError("unsupported Solidity compiler version")
        return self


def _limits(cpu_seconds: int):
    resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds + 2))
    resource.setrlimit(resource.RLIMIT_AS, (1536 * 1024 * 1024, 1536 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_OUTPUT_BYTES, MAX_OUTPUT_BYTES))
    resource.setrlimit(resource.RLIMIT_NOFILE, (128, 128))
    resource.setrlimit(resource.RLIMIT_NPROC, (64, 64))


def _run(command: list[str], root: Path, timeout: int, compiler_version: str) -> tuple[int, str, str, int]:
    started = time.monotonic()
    env = {
        "PATH": os.environ.get("PATH", "/opt/fuzz-venv/bin:/usr/local/bin:/usr/bin:/bin"),
        "HOME": "/home/fuzz",
        "TMPDIR": "/tmp",
        "SOLC_VERSION": compiler_version,
        "SOLC_SELECT_HOME": str(root / ".solc-select"),
        "LANG": "C.UTF-8",
        "LC_ALL": "C.UTF-8",
        "FOUNDRY_OFFLINE": "true",
        "FOUNDRY_DISABLE_NIGHTLY_WARNING": "1",
        "PYTHONNOUSERSITE": "1",
    }
    try:
        result = subprocess.run(
            command, cwd=root, capture_output=True, text=True, timeout=timeout,
            check=False, preexec_fn=lambda: _limits(timeout + 2), env=env
        )
        stdout = result.stdout[-MAX_OUTPUT_BYTES:]
        stderr = result.stderr[-MAX_OUTPUT_BYTES:]
        return result.returncode, stdout, stderr, int((time.monotonic() - started) * 1000)
    except subprocess.TimeoutExpired as error:
        stdout = error.stdout.decode("utf-8", errors="replace") if isinstance(error.stdout, bytes) else (error.stdout or "")
        stderr = error.stderr.decode("utf-8", errors="replace") if isinstance(error.stderr, bytes) else (error.stderr or "")
        return 124, stdout[-MAX_OUTPUT_BYTES:], (stderr + "\nrunner_timeout")[-MAX_OUTPUT_BYTES:], int((time.monotonic() - started) * 1000)


def _prepare_solc(root: Path, compiler_version: str) -> None:
    """Select a compiler in request-local state while sharing installed artifacts read-only."""
    shared_home = Path(os.environ.get("SOLC_SELECT_HOME", "/home/fuzz/.solc-select"))
    shared_artifacts = shared_home / "artifacts"
    if not shared_artifacts.is_dir():
        raise RuntimeError("preinstalled solc-select artifacts are unavailable")
    select_home = root / ".solc-select"
    select_home.mkdir(parents=True, exist_ok=True)
    (select_home / "artifacts").symlink_to(shared_artifacts, target_is_directory=True)
    env = {"PATH": os.environ.get("PATH", "/opt/fuzz-venv/bin:/usr/local/bin:/usr/bin:/bin"),
           "HOME": str(root), "SOLC_SELECT_HOME": str(select_home),
           "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
    result = subprocess.run(["solc-select", "use", compiler_version], cwd=root,
        capture_output=True, text=True, timeout=15, check=False, env=env)
    if result.returncode != 0:
        raise RuntimeError((result.stderr or result.stdout or "solc-select failed")[-2000:])


def write_runner_configs(root: Path, request: FuzzRequest, compiler: str, solc_path: str) -> None:
    """Write locked-down project configs that use the request-local compiler wrapper.

    Foundry's version-string setting delegates compiler installation to svm. That
    fails in offline runner containers even though the requested solc is preinstalled.
    Pointing Foundry at solc-select's wrapper keeps compilation offline and request-local.
    """
    (root / "foundry.toml").write_text(
        '[profile.default]\nsrc = "src"\ntest = "test"\nout = "out"\ncache_path = "cache"\n'
        'libs = []\nsolc = "' + str(Path(solc_path).resolve()) + '"\nauto_detect_solc = false\noffline = true\n'
        'ffi = false\nfs_permissions = []\nfuzz.runs = 256\ninvariant.runs = 128\ninvariant.depth = 32\n',
        encoding="utf-8"
    )
    (root / "echidna.yaml").write_text(
        'testMode: "property"\ntestLimit: ' + str(request.test_limit) +
        '\nseqLen: ' + str(request.seq_len) +
        '\nshrinkLimit: 1000\nstopOnFail: true\nworkers: 1\ncoverage: false\n'
        'allowFFI: false\nformat: "json"\nquiet: true\ntimeout: ' + str(request.timeout_seconds) + '\n',
        encoding="utf-8"
    )

def _json_output(stdout: str):
    try:
        return json.loads(stdout)
    except json.JSONDecodeError:
        return None


def _echidna_json_output(stdout: str, stderr: str) -> dict | None:
    """Find Echidna's JSON campaign even when its logger writes it to stderr."""
    decoder = json.JSONDecoder()
    for stream in (stdout, stderr):
        direct = _json_output(stream)
        if isinstance(direct, dict) and isinstance(direct.get("tests"), list):
            return direct
        candidates = []
        for index, char in enumerate(stream):
            if char != "{":
                continue
            try:
                payload, _ = decoder.raw_decode(stream[index:])
            except json.JSONDecodeError:
                continue
            if isinstance(payload, dict) and isinstance(payload.get("tests"), list) and (
                "success" in payload or "error" in payload
            ):
                candidates.append(payload)
        if candidates:
            return candidates[-1]
    return None


def _foundry_findings(payload: dict) -> list[dict]:
    """Read both Forge's current per-suite JSON and older wrapped summaries."""
    findings = []
    suites = payload.get("test_results") if isinstance(payload.get("test_results"), dict) else payload
    if not isinstance(suites, dict):
        return findings
    for suite_name, suite in suites.items():
        if not isinstance(suite, dict):
            continue
        tests = suite.get("test_results") or suite.get("tests") or {}
        if not isinstance(tests, dict):
            continue
        for test_name, result in tests.items():
            if not isinstance(result, dict):
                continue
            status = str(result.get("status", "")).lower()
            if status not in ("success", "passed"):
                findings.append({
                    "engine": "foundry", "ruleId": "foundry-test-failure",
                    "title": "Foundry test failed: " + str(test_name),
                    "description": str(result.get("reason") or result.get("error") or "Foundry test did not pass")[:4000],
                    "severity": "high", "confidence": "high",
                    "file": str(suite_name), "line": None, "evidence": result
                })
    return findings


def find_echidna_contract(request: FuzzRequest) -> str | None:
    """Return the src/ Solidity file that declares the requested Echidna target."""
    declaration = re.compile(
        r"\b(?:abstract\s+)?contract\s+" + re.escape(request.contract_name) + r"\b"
    )
    for item in request.files:
        path = item.path.replace("\\", "/")
        if path.lower().startswith("src/") and path.lower().endswith(".sol") and declaration.search(item.content):
            return path
    return None


def _has_echidna_property(request: FuzzRequest) -> bool:
    """Echidna only compiles the Foundry source tree, not test/ fixtures."""
    return any(
        item.path.replace("\\", "/").lower().startswith("src/") and
        item.path.lower().endswith(".sol") and
        re.search(r"function\s+echidna_[A-Za-z0-9_]*\s*\(", item.content)
        for item in request.files
    )


def _echidna_findings(payload: dict) -> list[dict]:
    findings = []
    for item in payload.get("tests", []):
        if isinstance(item, dict) and item.get("status") == "solved":
            findings.append({
                "engine": "echidna", "ruleId": "echidna-property-failed",
                "title": "Echidna property failed: " + str(item.get("name", "unknown")),
                "description": str(item.get("error") or "A user-defined invariant was falsified.")[:4000],
                "severity": "high", "confidence": "high",
                "file": None, "line": None, "evidence": item
            })
    return findings


@app.get("/health")
def health():
    binaries = {name: shutil.which(name) for name in ("forge", "echidna", "solc")}
    ready = all(binaries.values())
    if not ready:
        raise HTTPException(status_code=503, detail={"service":"fuzz-runner","binaries":binaries})
    return {"status": "ok", "service": "fuzz-runner",
            "supported_solc": SUPPORTED_SOLC, "supported_solc_versions": sorted(SUPPORTED_SOLC_VERSIONS), "binaries": binaries}


@app.post("/api/v1/run")
def run_fuzz(request: FuzzRequest):
    compiler = normalize_solc_version(request.compiler_version)

    forge = shutil.which("forge")
    echidna = shutil.which("echidna")
    solc = shutil.which("solc")
    if not forge or not echidna or not solc:
        return {"status": "blocked", "message": "Foundry, Echidna or the pinned solc compiler is unavailable.",
                "engines": []}

    with tempfile.TemporaryDirectory(prefix="chainsentinel-fuzz-", dir="/tmp") as temporary:
        root = Path(temporary).resolve()
        (root / "src").mkdir(parents=True,exist_ok=True)
        (root / "test").mkdir(parents=True,exist_ok=True)
        for item in request.files:
            target = (root / item.path).resolve()
            if not target.is_relative_to(root):
                return {"status": "blocked", "message": "Source path escaped the isolated workspace.", "engines": []}
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(item.content, encoding="utf-8")

        try:
            _prepare_solc(root, compiler)
        except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
            return {"status": "blocked", "message": f"Requested Solidity compiler could not be selected: {error}", "engines": []}

        # Always replace project configuration so uploaded files cannot enable FFI,
        # network access, external filesystem access, or unbounded test settings.
        write_runner_configs(root, request, compiler, solc)

        has_foundry_tests = any(
            item.path.lower().startswith("test/") and item.path.lower().endswith((".sol", ".t.sol"))
            for item in request.files
        )
        echidna_contract_path = find_echidna_contract(request)
        has_echidna_property = echidna_contract_path is not None and _has_echidna_property(request)
        engines = []
        findings = []
        errors = []

        if has_foundry_tests:
            code, stdout, stderr, duration = _run(
                [forge, "test", "--root", str(root), "--use", solc, "--offline", "--json", "--threads", "1"],
                root, request.timeout_seconds, compiler
            )
            parsed = _json_output(stdout)
            if parsed is None or not isinstance(parsed, dict):
                engines.append({"engine": "foundry", "status": "failed", "duration_ms": duration,
                                "findings": [], "error": (stderr or stdout or "Foundry returned invalid JSON")[-3000:]})
                errors.append("foundry_output_invalid")
            else:
                current = _foundry_findings(parsed)
                findings.extend(current)
                if code != 0 and not current:
                    engines.append({"engine": "foundry", "status": "failed", "duration_ms": duration,
                                    "findings": [], "summary": parsed, "exit_code": code,
                                    "error": (stderr or "Foundry exited unsuccessfully without test-failure evidence")[-3000:]})
                    errors.append("foundry_execution_failed")
                else:
                    engines.append({"engine": "foundry", "status": "completed", "duration_ms": duration,
                                    "findings": current, "summary": parsed, "exit_code": code})
        else:
            engines.append({"engine": "foundry", "status": "skipped", "duration_ms": 0,
                            "findings": [], "error": "No Foundry test files were supplied under test/."})

        if has_echidna_property:
            code, stdout, stderr, duration = _run(
                [echidna, ".", "--contract", request.contract_name, "--config", str(root / "echidna.yaml")],
                root, request.timeout_seconds + 15, compiler
            )
            parsed = _echidna_json_output(stdout, stderr)
            if parsed is None:
                output = "\\n".join(part for part in (stderr, stdout) if part)
                engines.append({"engine": "echidna", "status": "failed", "duration_ms": duration,
                                "findings": [], "error": (output or "Echidna returned invalid JSON")[-3000:]})
                errors.append("echidna_output_invalid")
            else:
                current = _echidna_findings(parsed)
                findings.extend(current)
                campaign_error = parsed.get("error")
                test_errors = [
                    item for item in parsed.get("tests", [])
                    if isinstance(item, dict) and item.get("status") == "error"
                ]
                campaign_failed = (
                    bool(campaign_error) or bool(test_errors) or
                    (parsed.get("success") is False and not current) or
                    (code != 0 and not current)
                )
                if campaign_failed:
                    detail = campaign_error or (
                        "Echidna property execution error: " + json.dumps(test_errors[:5], ensure_ascii=False)
                        if test_errors else stderr or "Echidna campaign did not complete successfully"
                    )
                    engines.append({"engine": "echidna", "status": "failed", "duration_ms": duration,
                                    "findings": current, "summary": parsed, "exit_code": code,
                                    "error": str(detail)[-3000:]})
                    errors.append("echidna_execution_failed")
                else:
                    # Echidna 2.4 can leave a property in "fuzzing" when a campaign
                    # ends normally at testLimit/timeout. Campaign success and the
                    # process exit code determine completion, not that property label.
                    engines.append({"engine": "echidna", "status": "completed", "duration_ms": duration,
                                    "findings": current, "summary": parsed, "exit_code": code})
        else:
            engines.append({"engine": "echidna", "status": "failed", "duration_ms": 0,
                            "findings": [], "error": "The requested contract must be declared under src/ and include an echidna_ property."})
            errors.append("echidna_target_not_found")

        completed = any(item["status"] == "completed" for item in engines)
        status = "failed" if errors else "completed" if completed else "blocked"
        return {
            "status": status, "chain": request.chain, "address": request.address.lower(),
            "contract_name": request.contract_name, "findings": findings, "engines": engines,
            "message": "; ".join(errors) if errors else None
        }


@app.get("/api/v1/engine")
def engine():
    versions = {}
    for name in ("forge", "echidna", "solc"):
        binary = shutil.which(name)
        if not binary:
            versions[name] = None
            continue
        try:
            result = subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=5, check=False)
            versions[name] = (result.stdout or result.stderr).strip().splitlines()[0][:200]
        except (OSError, subprocess.TimeoutExpired):
            versions[name] = "unavailable"
    return {"id": "foundry-echidna", "version": " / ".join(value for value in versions.values() if value),
            "binaries": versions, "supported_solc": SUPPORTED_SOLC, "supported_solc_versions": sorted(SUPPORTED_SOLC_VERSIONS)}
