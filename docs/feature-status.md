# 智能合约扫描流程

## 引擎策略

1. 校验源码包、文件路径和编译器元数据。
2. 在隔离 Runner 中执行 Slither，作为主要静态分析引擎。
3. 在独立隔离 Runner 中执行 Wake，作为第二静态分析引擎。
4. 标准分析使用 Slither + Wake；深度分析通过 `analysisProfile=deep` 追加 Mythril 符号执行。
5. 执行 ChainSentinel 声明式 AST 自定义规则。
6. 只有在具备合适测试 Harness 和明确安全属性时，才使用 Foundry/Echidna。
7. 对多引擎结果进行关联、去重和置信度评估，再进入人工审核。

Aderyn 已不再作为默认引擎依赖。新部署不应依赖已归档且不再持续维护的项目。

## 引擎适配器约定

每个引擎需要返回名称、版本、执行状态、耗时、标准化漏洞、规则 ID、严重程度、置信度、源码位置、稳定指纹、证据和原始输出引用。缺少可执行文件或编译器版本不支持时，必须返回跳过或阻塞状态，不能伪装成扫描成功且零漏洞。

## 自定义规则

自定义规则存放在 PostgreSQL，扫描 Worker 只加载启用的规则。规则不允许上传 Python、Shell 或任意正则表达式；当前支持两类 Solidity AST 匹配：`member_access`（如 `tx.origin`、`block.timestamp`）和 `function_call`（如 `delegatecall`、`selfdestruct`）。规则由 Slither Runner 的独立子进程执行，返回独立的 `custom-rules` 引擎结果，并参与统一漏洞归并。编译器缺失或版本不支持时标记为 blocked。规则 CRUD、试跑接口和历史记录见[自定义规则说明](custom-rules.md)。

## 隔离与资源限制

- 分析工具必须在独立 Runner 容器中执行，不得运行在 API 或普通扫描服务进程中。
- 限制墙钟时间、CPU、内存、进程数、输出大小和磁盘使用。
- Runner 只连接 Docker 内部网络，不允许访问外部网络。
- 所有源码文件和构建元数据都视为不可信输入。
- 不得对公开合约执行利用交易或尝试访问资金。
- 模糊测试必须使用受控本地分叉或专用测试 Harness，并定义安全属性。
- 没有发现漏洞不代表合约绝对安全。

## 当前实现

API 接收受限大小的源码包，校验相对路径、重复路径和文件总量，计算源码哈希并保存为合约版本。BullMQ Worker 读取持久化源码并调用 Python 扫描服务。扫描服务调用 Slither 和 Wake 两个独立 Runner。深度分析配置 `analysis_profile=deep` 时，还会调用可选 Mythril Runner；未启用 Mythril 时深度任务明确返回 blocked，不会把标准分析结果冒充为深度分析。各引擎执行状态和 Finding 独立返回给 Worker。Worker 对每个引擎单独保存结果；一个引擎失败不会抹掉另一个引擎已经完成的结果。

Slither Runner、Wake Runner 和 Mythril Runner 均为独立容器，不挂载 Docker Socket，使用非特权用户、只读根文件系统、临时文件系统、丢弃 capabilities、禁止提权和资源限制。Mythril 使用 Python 3.10 和 Mythril 0.24.8，独立安装 Solidity 0.8.30；由于符号执行资源开销较高，默认不启动，需显式启用 `mythril` Compose profile。Slither Runner 固定预装 Slither 0.11.6 和 solc 0.8.30；Wake Runner 固定预装 eth-wake 5.0.0 和 Wake SVM solc 0.8.30。两个引擎均只在提交的编译器版本匹配时执行，不会在扫描期间联网下载编译器。Wake 与 Slither 位于独立的隔离容器，使用相同的源码包但各自编译和分析。Wake Runner 只接收 `.sol` 文件，不加载用户提供的 Python 插件或 Wake detector。

Slither 与 Wake 的输出都会转换为统一 Finding 结构，保留规则 ID、描述、严重程度、置信度、源码位置和原始 JSON。编译失败、超时、输出超限、无效 JSON 和 Runner 不可用均会返回明确状态，不会当作零漏洞。无效 JSON 或 JSON success=false 会将整个引擎结果标记为 failed；JSON success=true 时，即使 Slither 因检测到问题返回非零退出码，也按有效分析结果处理。

## 链上合约发现

单区块发现核心位于 `apps/api/src/chain-discovery.ts`。它通过 JSON-RPC 识别顶层创建交易、查询 receipt 获取创建地址，并尝试使用 `trace_block` 或 `debug_traceBlockByNumber` + `callTracer` 发现内部 CREATE/CREATE2。发现地址还会通过 `eth_getCode` 检查，空代码地址会被过滤。

Trace 接口不是所有 RPC 节点都开放。发现结果会显式返回 trace 是否可用；trace 不可用时只能确认顶层部署，不能宣称完整发现工厂合约部署。历史任务、游标和部署记录表结构见 `docs/chain-discovery.md`。

历史发现 API 已接入 BullMQ Worker 和 PostgreSQL：`POST /api/v1/discovery/jobs` 创建指定链和区块范围的任务，`GET /api/v1/discovery/jobs/{jobId}` 查询进度。Worker 按区块批次读取、保存部署记录并更新任务自己的 `next_block`，支持失败重试和断点续扫。CI 使用本地模拟 JSON-RPC 完成任务创建、链 ID 校验、部署发现和数据库持久化的端到端验证。

实时监控已实现独立进程、确认数、安全游标、区块哈希校验和链重组回退，并通过模拟 RPC 端到端测试。真实 RPC 供应商的 trace 接口仍需逐个验证。历史任务按区块顺序处理，默认相邻区块间等待 100ms。

## 检测基准库

`services/runner/tests/fixtures/manifest.json` 维护固定版本 Slither 的真实检测基准，包含重入、tx.origin、未授权 selfdestruct、未检查低级调用、任意 delegatecall、时间戳依赖、弱随机数、未初始化状态变量、锁定资产和 safe baseline。CI 会在隔离 Runner 容器中逐个编译并检查 detector ID 和严重程度。只有通过这组真实样例验证的规则才标记为已验证。该基准集不构成完整审计证明。

## Mythril 深度分析\n\n- API 请求可设置 `analysisProfile` 为 `standard` 或 `deep`，默认 `standard`。\n- `standard` 运行 Slither 和 Wake。\n- `deep` 在标准引擎之外追加 Mythril；需要设置 `MYTHRIL_RUNNER_URL` 并使用 `docker compose --profile mythril up -d` 启动可选容器。\n- 当前 Mythril 0.24.8 只使用 Solidity 0.8.30。其他版本会跳过，不能把跳过当成深度扫描完成。\n- Mythril 只分析已提交源码，不会对公开链发送交易。\n\n## 漏洞归一化与证据

引擎 Finding 在写入数据库前转换为共享结构。漏洞类别根据规则 ID 和描述初步推断；引擎规则 ID 保留在证据中。SHA-256 指纹使用链、合约地址、源码包哈希、标准漏洞类别、规范化文件路径和源码行号计算。

每次引擎运行单独保存。引擎结果会更新标准漏洞记录，并添加包含引擎规则、源码范围、代码片段和原始 Finding 的证据记录。引擎结果、漏洞、证据和任务最终状态在同一事务中提交。

PostgreSQL 集成测试已覆盖跨引擎去重、证据来源、严重程度选择和事务回滚。这仍是初步归一化机制，不能保证不同位置的告警一定属于同一个根因。

## 链连接测试

CI 会对 Ethereum、BNB Smart Chain 和 Base 主网执行只读 JSON-RPC 检查，验证链 ID 和区块高度。这只能证明 RPC 可连接，不代表链监听、合约发现或漏洞扫描已经实现。

## 合约档案、统计与导出

`GET /api/v1/contracts` 提供分页和筛选；`GET /api/v1/contracts/{chainId}/{address}` 返回部署记录、扫描历史和漏洞档案；`GET /api/v1/stats` 返回合约、部署、扫描和漏洞汇总。`GET /api/v1/exports/contracts.xlsx` 生成包含概览、合约档案、部署记录、漏洞记录和扫描历史的多工作表 XLSX。每类明细最多导出 10,000 行，所有文本使用 inline string 写入，不作为 Excel 公式执行。

## 完整链路验证

CI 会启动完整 Docker Compose 环境，提交包含重入与 tx.origin 风险的本地测试合约，等待 Worker 分别执行 Slither 和 Wake，并验证 reentrancy-eth 与 tx-origin 漏洞及引擎证据已经写入 PostgreSQL，最后通过 findings API 读取。另一个端到端测试使用模拟 RPC 执行历史合约发现，并验证合约详情、档案列表、统计接口和 XLSX 导出。所有这些测试均使用本地测试源码或模拟 RPC，不向公开链发送交易，也不对公开合约进行攻击性测试。

## 多文件源码包

Runner 会将源码包中的每个 `.sol` 文件分别作为 Slither 入口执行，以覆盖未被其他文件导入的独立合约。导入依赖可能使同一告警在多个入口中重复出现，Runner 会按规则、文件、行号、标题和描述去重。所有入口共用总执行时限和输出上限；任一入口编译或分析失败，整个引擎结果会标记为 failed，同时保留已经获得的部分告警。该多文件行为已纳入真实 Runner 容器集成测试，并在 CI 中通过。复杂 Hardhat/Foundry 构建配置、Remappings 和依赖下载仍未支持。
