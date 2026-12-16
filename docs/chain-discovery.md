# 链上合约发现

## 单区块发现核心

`apps/api/src/chain-discovery.ts` 通过 JSON-RPC 识别顶层 CREATE、Parity trace 和 Geth callTracer 中的内部 CREATE/CREATE2，并使用 `eth_getCode` 过滤没有运行时代码的地址。trace 不可用时显式报告降级状态。

## 历史区块任务 API

- `POST /api/v1/discovery/jobs`：创建指定链、起止区块和批次大小的历史发现任务。
- `GET /api/v1/discovery/jobs/{jobId}`：查询进度、下一个区块、trace 能力和错误。
- `discovery-worker`：按批次扫描区块，将发现结果写入 `contracts` 和 `contract_deployments`，更新任务自己的 `next_block`；批次完成后排入下一批。历史回溯任务不会推进实时监听专用的 `chain_cursors`。

## 实时监控

独立 `live-monitor` 进程持续轮询已配置的链，按确认数计算安全区块高度，逐块发现部署并持久化区块哈希。首次启动从当前安全区块初始化，不会擅自从创世区块开始扫描；需要补历史数据时，使用历史发现任务。

每轮处理数量受 `LIVE_MONITOR_MAX_BLOCKS_PER_POLL` 限制。游标区块哈希变化时，监控进程将高于回退祖先区块的部署记录标记为非规范记录，再从祖先继续扫描。配置项详见[实时监控说明](live-monitor.md)。

## RPC 配置

在 `.env` 中配置 `ETHEREUM_RPC_URL`、`BSC_RPC_URL`、`BASE_RPC_URL`。优先使用 `trace_block`；不支持时尝试 `debug_traceBlockByNumber` + `callTracer`。两个接口均不可用时，任务仍能识别顶层 CREATE，但 trace 状态会标记为 unsupported。

## 数据库

- `003_chain_discovery.sql`：新增 `discovery_jobs`、`chain_cursors` 和 `contract_deployments`。
- `004_live_monitor.sql`：增加区块哈希、规范链标记和实时 trace 状态。

## 当前限制

- 历史任务最多允许回溯 1,000,001 个区块；目前按区块顺序逐个读取。
- trace 接口返回结构因客户端而异，必须在目标 RPC 上做真实兼容性验证；不支持 trace 时不能保证发现工厂内部创建的合约。
- 当前没有多 RPC 故障切换、供应商动态限速和代理识别。
- 所有发现操作只执行只读查询，不发送交易、不调用合约写方法。
