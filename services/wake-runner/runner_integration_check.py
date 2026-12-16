import sys
sys.path.insert(0, "/app")

from app.main import RunRequest, run

source = """// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract WakeTxOrigin {
    address public owner;

    function privileged() external view returns (bool) {
        return tx.origin == owner;
    }
}
"""

result = run(RunRequest(
    chain="ethereum",
    address="0x1111111111111111111111111111111111111111",
    compiler_version="0.8.30",
    files=[{"path": "WakeTxOrigin.sol", "content": source}],
))
assert result["status"] == "completed", result
assert any(item["ruleId"] == "tx-origin" for item in result["findings"]), result
print("Wake integration smoke test passed: tx-origin finding detected.")
