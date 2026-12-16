"""在真实 Runner 容器中执行 Slither 的集成冒烟测试。"""

import sys

sys.path.insert(0, "/app")

from app.main import RunRequest, run_slither

ADDRESS = "0x0000000000000000000000000000000000000001"


def scan(files: list[dict]) -> dict:
    request = RunRequest(
        chain="base",
        address=ADDRESS,
        compiler_version="0.8.30",
        files=files,
    )
    return run_slither(request)


vulnerable_source = """// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract ReentrancyExample {
    mapping(address => uint256) public userBalance;

    function deposit() external payable {
        userBalance[msg.sender] += msg.value;
    }

    function withdrawBalance() external {
        uint256 balance = userBalance[msg.sender];
        (bool success,) = msg.sender.call{value: balance}("");
        require(success, "transfer failed");
        userBalance[msg.sender] = 0;
    }
}"""

safe_source = """// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract SimpleCounter {
    uint256 public value;

    function increment() external {
        value += 1;
    }
}
"""

vulnerable_result = scan([
    {"path": "src/Helper.sol", "content": "pragma solidity 0.8.30; contract Helper {}"},
    {"path": "src/Smoke.sol", "content": vulnerable_source},
])
assert vulnerable_result["status"] == "completed", vulnerable_result
vulnerable_engine = vulnerable_result["engines"][0]
assert vulnerable_engine["status"] == "completed", vulnerable_result
vulnerable_rules = {item["ruleId"] for item in vulnerable_engine["findings"]}
assert "reentrancy-eth" in vulnerable_rules, vulnerable_result

safe_result = scan([{"path": "src/Safe.sol", "content": safe_source}])
assert safe_result["status"] == "completed", safe_result
safe_engine = safe_result["engines"][0]
assert safe_engine["status"] == "completed", safe_result
safe_rules = {item["ruleId"] for item in safe_engine["findings"]}
assert "reentrancy-eth" not in safe_rules, safe_result

print("Runner integration smoke test passed: reentrancy detected; clean sample has no reentrancy-eth finding.")
