# Slither 漏洞检测基准集

本目录用于验证固定版本 Slither 在 Solidity 0.8.30 下的实际检测能力。

- `manifest.json` 是唯一基准清单，记录每个样例应命中的 detector、预期严重程度或禁止命中的规则。
- 每个样例独立编译，避免不同合约之间互相影响。
- `safe_baseline.sol` 用于检查明显安全的 Checks-Effects-Interactions 提现流程不会被误报为重入。
- CI 在真实隔离 Runner 容器中执行整个基准集；只有通过真实检测的规则才可在功能状态文档中标记为已验证。

当前基准集覆盖重入、tx.origin、未授权 selfdestruct、未检查低级调用、任意 delegatecall、时间戳依赖、弱随机数、未初始化状态变量和锁定资产。该基准集不等于完整审计，也不能证明没有其他漏洞。
