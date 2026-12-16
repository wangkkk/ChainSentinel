// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
contract TxOriginAuthorization {
    address public owner;
    constructor() { owner = msg.sender; }
    receive() external payable {}
    function withdraw() external {
        require(tx.origin == owner, "not owner");
        payable(owner).transfer(address(this).balance);
    }
}
