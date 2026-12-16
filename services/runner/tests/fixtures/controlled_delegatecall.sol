// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
contract ControlledDelegatecall {
    function execute(address target, bytes calldata data) external {
        (bool success,) = target.delegatecall(data);
        require(success, "delegatecall failed");
    }
}
