from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)
source = """// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
contract VulnerableKill {
    function kill() external {
        selfdestruct(payable(msg.sender));
    }
}
"""

response = client.post("/api/v1/run", json={
    "chain": "ethereum",
    "address": "0x1111111111111111111111111111111111111111",
    "compiler_version": "0.8.30",
    "contract_name": "VulnerableKill",
    "files": [{"path": "src/VulnerableKill.sol", "content": source}]
})
assert response.status_code == 200, response.text
result = response.json()
assert result["status"] == "completed", result
assert any(item["ruleId"] == "swc-106" for item in result["findings"]), result
print("Mythril symbolic-execution smoke test passed.")
