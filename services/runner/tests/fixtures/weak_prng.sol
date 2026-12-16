// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
contract WeakRandomness {
    function randomValue() external view returns (uint256) {
        return uint256(keccak256(abi.encodePacked(block.timestamp, blockhash(block.number - 1)))) % 100;
    }
}
