# 链上合约发现

## 单区块发现核心

`apps/api/src/chain-discovery.ts` 通过 JSON-RPC 识别顶层 CREATE、Parity trace 和 Geth callTracer 中的内部 CREATE/CREATE2，并使用 `eth_getCode` 过滤没有运行时代码的地址。trace 不可用时显式报告降级状态。

## 历史区块任务 API

- `POST /api/v1/discovery/jobs`：创建指定链、起止区块和批次大小的历史发现任务。
- `GET /api/v1/discovery/jobs`：分页列出任务，可按链和状态筛选。
- `GET /api/v1/discovery/jobs/{jobId}`：查询进度、下一个区块、trace 能力和错误。
- `POST /api/v1/discovery/jobs/{jobId}/pause`：暂停任务；当前批次完成后保存游标。
- `POST /api/v1/discovery/jobs/{jobId}/resume`：从游标恢复。
- `POST /api/v1/discovery/jobs/{jobId}/cancel`：取消未完成任务。
- `discovery-worker`：按批次扫描区块，将发现结果写入 `contracts` 和 `contract_deployments`，并在同一事务写入 `source_fetch_jobs` outbox。历史任务更新自己的 `next_block`，不会推进实时监听专用的 `chain_cursors`。

## 实时监控

独立 `live-monitor` 进程持续轮询已配置的 Ethereum、BNB Chain、Base、Polygon PoS、Arbitrum One、OP Mainnet 和 Avalanche C-Chain RPC，按确认数计算安全区块高度，逐块发现部署并持久化区块哈希。首次启动从当前安全区块初始化，不会擅自从创世区块开始扫描；需要补历史数据时，使用历史发现任务。

每轮处理数量受 `LIVE_MONITOR_MAX_BLOCKS_PER_POLL` 限制。游标区块哈希变化时，监控进程将高于回退祖先区块的部署记录标记为非规范记录，再从祖先继续扫描。发现记录和源码采集 outbox 在同一事务中提交。配置项详见[实时监控说明](live-monitor.md)。

## 自动源码采集

源码采集 Worker 从数据库 outbox 领取任务。批量自动采集只调用配置的 Etherscan API V2，并按 `SOURCE_FETCH_DELAY_MS` 限速；未配置 `ETHERSCAN_API_KEY` 时将状态标记为 `not_configured`。Sourcify API v2 只用于单合约按需查询，不会被用于遍历大量地址。

源码采集 Worker 同时执行只读代理识别：检查 EIP-1967 implementation slot、Beacon 的 `implementation()` 返回值，以及 EIP-1167 Minimal Proxy runtime pattern。识别到实现合约后，保存代理关系并为实现合约创建源码采集任务。每次检测会规范化实现地址、Beacon 地址和 Diamond facet/selector 集合；仅当快照相对上次观测发生变化时写入 `contract_proxy_history`，并在合约详情的 `proxyHistory` 返回最近 100 条观测记录。检测事务会锁定代理合约行，避免并发 Source Worker 产生乱序重复快照。获取到已验证源码后，系统保存源码版本和来源，并创建扫描任务。源码未验证、供应商不可用、编译器版本不支持等情况都会分别记录，不会把无源码的合约标记为已完成扫描。

## RPC 配置

在 `.env` 中配置 `ETHEREUM_RPC_URLS`、`BSC_RPC_URLS`、`BASE_RPC_URLS`、`POLYGON_RPC_URLS`、`ARBITRUM_RPC_URLS`、`OPTIMISM_RPC_URLS`、`AVALANCHE_RPC_URLS`，使用逗号分隔多个节点；原有单节点 `ETHEREUM_RPC_URL` 等变量继续兼容。`RpcClient` 按节点轮询，遇到 HTTP 429/5xx、超时、网络错误或链 ID 不匹配时切换备用节点，并对故障节点执行指数退避和熔断。每个节点单独按 `RPC_MIN_INTERVAL_MS` 限速。优先使用 `trace_block`；不支持时尝试 `debug_traceBlockByNumber` + `callTracer`。两个接口均不可用时，任务仍能识别顶层 CREATE，但 trace 状态会标记为 unsupported。

## 数据库迁移

- `003_chain_discovery.sql`：新增 `discovery_jobs`、`chain_cursors` 和 `contract_deployments`。
- `004_live_monitor.sql`：增加区块哈希、规范链标记和实时 trace 状态。
- `005_source_providers.sql`：记录源码供应商。
- `006_source_fetch_queue.sql`：新增源码状态字段和事务性 outbox 队列表。
- `007_proxy_relations.sql`：保存代理合约与实现合约之间的关系。
- `020_diamond_proxy_facets.sql`：保存 Diamond facet 与函数选择器。
- `021_proxy_history.sql`：保存实现地址、Beacon 和 facet 集合的变化快照。

## 当前限制

- 历史任务最多允许回溯 1,000,001 个区块；目前按区块顺序逐个读取。
- trace 接口返回结构因客户端而异，必须在目标 RPC 上做真实兼容性验证；不支持 trace 时不能保证发现工厂内部创建的合约。
- 自动批量源码采集依赖 Etherscan API Key 和供应商配额；Sourcify 仅支持按需单合约查询。
- 多 RPC 故障切换和自适应限速已实现，但不同供应商的 trace 数据结构仍需真实链环境验证；代理识别目前覆盖 EIP-1967、Beacon、EIP-1167 Minimal Proxy 和 EIP-2535 Diamond；代理历史记录的是成功识别到的代理快照变化，无法将 RPC 故障解释为代理已消失。
- 所有发现操作只执行只读查询，不发送交易、不调用合约写方法。
