# 链上合约发现

## 当前实现范围

`apps/api/src/chain-discovery.ts` 提供单区块发现模块：

- 通过 `eth_getBlockByNumber` 获取区块及交易。
- 对顶层创建交易（`to = null`）查询 receipt，读取 `contractAddress`。
- 优先使用 Parity 风格的 `trace_block` 查找内部 CREATE/CREATE2。
- trace 方法不存在时，回退到 Geth 风格的 `debug_traceBlockByNumber` + `callTracer`。
- 对候选地址调用 `eth_getCode`，过滤空代码地址。
- 对地址去重，并保留创建者、交易哈希、区块号、交易序号和创建方式。
- trace RPC 不可用时，返回 `traceSupported=false`。此时只能确认顶层创建，不能声称发现了工厂合约内部创建的全部子合约。

## RPC 兼容性

普通 JSON-RPC 节点通常支持区块、交易回执和代码查询，但 trace 能力并不统一。不同节点供应商可能关闭调试接口、使用不同的权限策略或限制单次 trace 请求。部署时应为每条链配置经过验证的 RPC URL，并单独验证 trace 方法。

本模块通过 HTTP/HTTPS JSON-RPC 调用节点，不依赖某一家供应商。请求有超时；调用方应实施区块批次、并发和速率限制。

## 数据库结构

迁移 `003_chain_discovery.sql` 新增：

- `discovery_jobs`：历史回溯任务的区块范围、游标、批次大小、状态和 trace 能力记录。
- `chain_cursors`：持续监听的已扫描区块游标和区块哈希。
- `contract_deployments`：部署交易、部署区块、创建者、创建方式和 runtime code hash。

## 尚未完成

当前提交只提供单区块发现核心、数据库结构和单元测试；尚未将其接入 API、BullMQ Worker 或持续区块调度器，也尚未写入 `contracts` / `contract_deployments`。链重组回滚、确认数策略、历史范围任务控制、实时监听、代理识别和源码采集仍需后续实现。不要把该模块描述为已经具备自动全链扫描能力。
