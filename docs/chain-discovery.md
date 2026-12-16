# 链上合约发现

## 单区块发现核心

`apps/api/src/chain-discovery.ts` 通过 JSON-RPC 识别顶层 CREATE、Parity trace 和 Geth callTracer 中的内部 CREATE/CREATE2，并使用 `eth_getCode` 过滤没有运行时代码的地址。trace 不可用时显式报告降级状态。

## 历史区块任务 API

- `POST /api/v1/discovery/jobs`：创建指定链、起止区块和批次大小的历史发现任务。
- `GET /api/v1/discovery/jobs/{jobId}`：查询进度、下一个区块、trace 能力和错误。
- `discovery-worker`：按批次扫描区块，将发现结果写入 `contracts` 和 `contract_deployments`，更新任务自己的 `next_block`；批次完成后排入下一批。历史回溯任务不会推进实时监听专用的 `chain_cursors`，避免从非连续历史区间错误推进全局游标。

任务需要配置对应链的 RPC URL。未配置时 API 返回 503，不会生成一个看似成功的空任务。当前历史任务只处理明确给定的有限区块范围，不会自动追到最新区块。

## RPC 配置

在 `.env` 中配置 `ETHEREUM_RPC_URL`、`BSC_RPC_URL`、`BASE_RPC_URL`。普通 JSON-RPC 节点通常支持区块、交易回执和代码查询，但 trace 能力并不统一。优先使用 `trace_block`；不支持时尝试 `debug_traceBlockByNumber` + `callTracer`。两个接口均不可用时，任务仍能识别顶层 CREATE，但 `trace_status` 会标记为 unsupported。部分区块支持 trace、部分不支持时标记为 partial。

## 数据库

迁移 `003_chain_discovery.sql` 新增 `discovery_jobs`、`chain_cursors` 和 `contract_deployments`。部署记录按链、地址和交易哈希去重。

## 自动化验证\n\nCI 使用本地模拟 JSON-RPC 节点执行完整发现任务：API 创建 Ethereum 历史区块任务，Worker 校验链 ID、读取区块、获取创建交易回执、检查 runtime code，并将部署写入 PostgreSQL；随后通过合约详情、档案列表和统计 API 验证持久化结果。该测试验证任务链路和数据库写入，不替代真实 RPC 供应商兼容性验证。另有只读主网 smoke test 验证 Ethereum、BNB Chain、Base 的链 ID 和区块高度。\n\n## 当前限制

- 历史区块任务已接入 API、BullMQ 和独立 Worker；目前按区块顺序逐个读取，单任务最多允许回溯 1,000,001 个区块；已有固定区块间隔，尚未加入按供应商配额动态限速、并发控制和动态批量调优。
- 尚未实现持续追块、确认数策略、区块哈希校验及链重组回滚。
- 尚未实现代理识别、Sourcify/Etherscan 源码获取和自动漏洞扫描联动。
- Trace 方法的返回结构会因客户端不同而有差异，必须在目标 RPC 上做真实兼容性验证；不能仅凭 API 可配置就声称支持内部创建全覆盖。
- 当前发现功能只执行只读查询，不发送交易、不调用合约写方法。
