# 扫描流程与分析引擎

本文说明 ChainSentinel 从接收源码到保存漏洞结果的完整扫描链路。功能实现状态和验证范围以[功能进度](feature-status.md)为准。

## 扫描链路

1. API 接收 Solidity 源码包，校验链、合约地址、文件数量、相对路径和总大小。
2. API 保存合约档案、源码版本和扫描任务，再将任务 ID 写入 BullMQ。
3. Scan Worker 领取任务，从数据库读取源码包及当前启用的自定义规则。
4. Worker 调用 Python Scanner 服务。Scanner 根据分析配置选择引擎，并将源码交给对应的隔离 Runner。
5. Runner 在受限容器内编译和分析源码，返回统一格式的引擎结果。
6. Worker 将各引擎结果交给归一化模块，生成漏洞指纹，并在 PostgreSQL 事务中保存漏洞、引擎证据和任务状态。

队列任务进入 `queued` 只表示已接收；只有 Worker 完成处理并保存结果后，任务才会进入终态。缺少源码或执行环境不满足要求时会标记为 `blocked`，基础设施或分析过程发生错误时会标记为 `failed`。

## 分析配置

| 配置 | 引擎 | 用途 |
|---|---|---|
| `standard` | Slither、Wake、自定义规则 | 默认快速静态分析 |
| `deep` | standard 全部引擎 + Mythril | 在标准分析基础上追加符号执行，耗时和资源开销更高 |

Mythril Runner 是可选服务。未启用 Mythril 却提交 `deep` 任务时，任务会明确报告阻塞，不会把未执行的深度分析伪装成成功。已经完成的其他引擎结果仍会保存。

## 分析引擎

### Slither

Slither 是默认静态分析引擎，使用独立 Runner 容器运行。项目固定使用 Slither 0.11.6，并维护漏洞检测基准样例，覆盖多类常见问题及安全基线。

### Wake

Wake 作为第二套静态分析引擎独立运行，结果转换为统一 Finding 格式后参与归并。它与 Slither 分开部署，避免某个引擎的异常影响另一个引擎的执行边界。

### Mythril

Mythril 用于 `deep` 分析配置，通过符号执行补充静态分析。当前使用 Mythril 0.24.8 和独立 Python 3.10 Runner，默认不启动。符号执行资源开销较高，执行时间和容器资源均有限制。Runner 对分析输出和临时文件分别设置大小上限，并在请求级选择 Solidity 编译器。

### Foundry / Echidna

Fuzz Worker 将异步任务交给独立 Fuzz Runner，分别执行 Foundry 单元测试和 Echidna 属性测试。每个任务使用独立工作目录和 solc-select 状态目录，共享镜像内预装的只读编译器文件。Foundry 配置使用请求本地 solc-select 包装器的绝对路径，避免 CryticCompile 在离线容器中调用 svm 联网下载编译器。FFI、文件系统权限和外网访问均关闭，CPU、内存、进程数、输出大小和运行时间均受限。

### 自定义 AST 规则

自定义规则使用声明式 JSON，由 Slither AST 执行器处理，不接受任意 Python、Shell 或用户脚本。当前支持：

- `member_access`：匹配 `tx.origin`、`block.timestamp` 等成员访问。
- `function_call`：匹配 `delegatecall`、`selfdestruct`、`call` 等函数调用。
- `function_visibility`：匹配函数的 public、external、internal、private 可见性。
- `modifier_usage`：匹配函数是否使用指定 modifier。
- `state_variable_visibility`：匹配状态变量的 public、internal、private 可见性。
- `state_variable_mutability`：匹配状态变量的 constant、immutable、mutable 属性。

启用的规则会随 Worker 领取扫描任务时加载，并作为独立的 `custom-rules` 引擎结果保存。规则定义、API 和限制见[自定义漏洞规则](custom-rules.md)。

## Runner 隔离

不可信 Solidity 源码不会在 API、Worker 或 Scanner 主进程中执行。各分析 Runner 使用独立容器，配置只读根文件系统、临时工作目录、CPU/内存/进程限制、移除 Linux capabilities、禁止提权，并且不挂载 Docker Socket。Runner 不对宿主机发布端口，只通过内部网络提供服务。

源码包在进入分析前还会校验文件数量、路径和大小。Runner 只接受干净的相对路径，防止路径穿越写入工作目录之外。

## 编译器支持

Slither/自定义 AST 规则 Runner 预装 Solidity 0.4.26、0.5.17、0.6.12、0.7.6、0.8.0、0.8.17、0.8.20、0.8.24、0.8.26、0.8.28、0.8.29、0.8.30，并根据源码包提供的编译器版本选择匹配版本。该 Runner 使用进程级互斥锁串行化编译器切换和分析，避免并发任务切换全局 solc 链接时互相干扰。容器入口会初始化运行时 HOME、清除可能覆盖全局版本选择的 `SOLC_VERSION` 环境变量，并在启动前检查默认编译器文件。Wake 通过 `--target-version` 使用请求版本；Mythril 通过请求级 `SOLC_VERSION` 选择版本；Foundry/Echidna 为每个任务创建独立 solc-select 状态目录，共享只读预装编译器文件，避免并发任务互相覆盖全局版本。每个 Runner 的多版本支持仍须通过当前 HEAD 的镜像构建和真实容器 smoke 才能标记为已验证。

## 风险评分与漏洞复核

每条归一化漏洞会根据严重级别和引擎置信度生成 0–100 的启发式优先级分，并映射为 critical/high/medium/low/informational 风险级别。该分数用于平台内排序，不是 CVSS，也不是漏洞可利用概率。分析员和管理员可将结果标记为待复核、已确认、误报、接受风险或已修复；误报和接受风险必须填写理由。每次状态变化写入漏洞复核历史和审计日志，后续扫描不会覆盖人工复核状态。

## 漏洞归一化与证据

不同引擎的 Finding 会映射到统一字段，包括引擎名称和版本、规则 ID、标准类别、标题、描述、严重程度、置信度、源码位置及证据。

系统根据链 ID、合约地址、源码哈希、标准类别、规范化文件路径、行号和签名生成指纹，用于合并不同引擎对同一位置问题的重复报告。引擎专属规则 ID 和原始 Finding 仍作为证据保留，便于追溯来源。

归一化与证据写入在同一 PostgreSQL 事务中完成；事务失败时回滚，避免只保存漏洞主记录而丢失对应证据。

## API

- `POST /api/v1/scans`：提交源码扫描任务，可通过 `analysisProfile` 选择 `standard` 或 `deep`。
- `GET /api/v1/scans/{taskId}`：查询任务状态和各引擎执行情况。
- `GET /api/v1/scans/{taskId}/findings`：查询该任务的标准化漏洞及引擎证据。
- `GET /api/v1/scans`：分页查询扫描任务。
- `GET /api/v1/findings`：分页查询全局漏洞列表。

请求字段、状态码和筛选参数见[API 文档](api.md)。

## 验证边界

自动化测试覆盖 API、队列、Worker、Scanner、Runner 和 PostgreSQL 的扫描闭环，也包含真实 Runner 容器检测样例。模拟源码和模拟 RPC 的 E2E 测试不能代替真实主网长期运行验证；主网只读 smoke test 目前只验证 RPC 链 ID 和区块高度。

静态分析和符号执行只能提供风险线索，不能证明合约不存在漏洞，也不能替代人工安全审计。对外披露必须经过人工审核。


## 代理与 Diamond facet 识别

Source Worker 通过只读 JSON-RPC 识别 EIP-1967 implementation slot、Beacon implementation()、EIP-1167 Minimal Proxy，以及 EIP-2535 Diamond 的 `facetAddresses()` / `facetFunctionSelectors(address)`。Diamond 每个 facet 都会建立代理关系，保存函数选择器，并加入独立源码采集任务。单个 facet 读取失败不会丢弃其余可用 facet。该检测不发送交易，也不修改链上状态。
