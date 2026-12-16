from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)
source = """// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
contract TxOriginAuthorization {
    address public owner;
    constructor() {
        owner = msg.sender;
    }
    function withdraw() external {
        require(tx.origin == owner, "not owner");
        payable(owner).transfer(address(this).balance);
    }
    receive() external payable {}
}
"""

response = client.post("/api/v1/run", json={
    "chain": "ethereum",
    "address": "0x1111111111111111111111111111111111111111",
    "compiler_version": "0.8.30",
    "contract_name": "TxOriginAuthorization",
    "files": [{"path": "src/TxOriginAuthorization.sol", "content": source}]
})
assert response.status_code == 200, response.text
result = response.json()
assert result["status"] == "completed", result
assert any(item["ruleId"] == "swc-115" for item in result["findings"]), result
print("Mythril tx.origin symbolic-execution smoke test passed.")
