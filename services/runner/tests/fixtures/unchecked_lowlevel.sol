// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
contract UncheckedLowLevelCall {
    function execute(address target, bytes calldata data) external {
        target.call(data);
    }
}
