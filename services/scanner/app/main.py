from fastapi import FastAPI
from pydantic import BaseModel, Field
from typing import Literal
import shutil

app = FastAPI(title="ChainSentinel Scanner", version="0.1.0")

class ScanRequest(BaseModel):
    chain: Literal["ethereum", "bsc", "base"]
    address: str = Field(pattern=r"^0x[a-fA-F0-9]{40}$")
    source_path: str | None = None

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
    # Execution stays disabled until isolated workspaces, timeouts, resource
    # limits, and verified source acquisition are implemented.
    return {
        "chain": request.chain,
        "address": request.address.lower(),
        "status": "not_implemented",
        "findings": [],
        "message": "Scanner execution is not enabled in this milestone."
    }
