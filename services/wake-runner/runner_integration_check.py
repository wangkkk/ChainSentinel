import sys
sys.path.insert(0, "/app")

from app.main import RunRequest, run, SUPPORTED_SOLC_VERSIONS

assert "0.4.26" not in SUPPORTED_SOLC_VERSIONS\nassert "0.5.17" not in SUPPORTED_SOLC_VERSIONS\n\nfor compiler in sorted(SUPPORTED_SOLC_VERSIONS):
    source = f"""// SPDX-License-Identifier: MIT
pragma solidity {compiler};

contract WakeTxOrigin {{
    address public owner;

    function privileged() external view returns (bool) {{
        return tx.origin == owner;
    }}
}}
"""
    result = run(RunRequest(
        chain="ethereum",
        address="0x1111111111111111111111111111111111111111",
        compiler_version=compiler,
        files=[{"path": "WakeTxOrigin.sol", "content": source}],
    ))
    assert result["status"] == "completed", {"compiler": compiler, "result": result}
    assert any(item["ruleId"] == "tx-origin" for item in result["findings"]), {
        "compiler": compiler, "result": result
    }

print(f"Wake compiler matrix smoke test passed: {len(SUPPORTED_SOLC_VERSIONS)} Solidity versions.")
