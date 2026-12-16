// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
contract UninitializedState {
    address public destination;
    function forward() external payable {
        payable(destination).transfer(msg.value);
    }
}
