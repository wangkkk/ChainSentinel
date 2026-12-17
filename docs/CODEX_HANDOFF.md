# ChainSentinel 开发交接文档（Codex）

> 文档日期：2026-12-17  
> 仓库：`wangkkk/ChainSentinel`  
> 当前开发分支：`develop`  
> 交接基线提交：`a2fe4fc9bb9cc344ec591914b0a65473720817de`  
> 当前状态：早期开发阶段；主要功能已有代码，但仍有 CI 失败和生产环境验证缺口。  
>
> 本文是 Codex 接手开发的入口文档。它描述的是截至上述提交的代码与验证状态，不代表所有功能已经达到生产可用标准。

---

## 1. 给 Codex 的首要指令

接手后先完整阅读：

1. 本文档 `docs/CODEX_HANDOFF.md`
2. `AGENTS.md`
3. `.agents/skills/chainsentinel-continuation/SKILL.md`
4. `docs/feature-status.md`
5. `docs/continuation-status.md`
6. 根目录 `TODO.md`
7. `README.md`、`docs/architecture.md`、`docs/api.md`

然后检查 Git 当前状态、`develop` 最新提交和最新 GitHub Actions 工作流。不要直接根据本文档盲目修改；应先对照当前代码确认每项功能是否仍然存在、是否已被后续提交改变。

### 必须遵守的开发约定

- **只在 `develop` 分支开发。** 未经项目所有者明确要求，不修改、不合并、不推送 `main`。
- 尽量按完整功能模块交付：数据库迁移、API、Worker、前端、测试、文档和更新日志一起完成，不要只做局部补丁。
- 先定位根因，再修复；不能为了让 CI 变绿而删除、跳过或弱化有意义的测试。
- 每个功能都区分代码实现、自动化测试、模拟环境 E2E、真实 RPC/真实云环境验证。
- 每个完整模块完成后执行相关单元、集成、容器和 E2E 测试；检查 CI 的每个 Job 和失败日志。
- 同步更新中文文档、`docs/feature-status.md`、`docs/continuation-status.md`、`TODO.md`（如适用）和 `CHANGELOG.md`。
- 不要将密钥、Token、RPC Key、SMTP 凭据或生产数据写入代码、日志或提交。
- 不得未经授权创建付费云资源、发送真实外部通知或向受影响项目自动披露漏洞。
- 如果一次工作量超出单次会话限制，先把已完成事项、精确文件位置、测试结果、提交和剩余步骤写入续作文档，再继续后续工作。

### 明确禁止擅自实现的功能

以下四项由项目所有者明确决定暂缓，不能通过改名、拆分或以“顺手完善”为由绕过：

1. 多用户数据隔离（Workspace / Tenant）。
2. 联系人管理。
3. 人工漏洞披露审批工作流。
4. 通知投递状态跟踪。

这四项必须继续保留在根目录 `TODO.md` 的“暂缓开发”部分。现有多用户登录/RBAC 不代表已经有租户数据隔离；所有账号目前共享业务数据空间。

---

## 2. 产品目标与已确定的部署方案

ChainSentinel 是一个面向 EVM 智能合约的主动发现、持续监控和漏洞分析平台。

目标流程：

1. 从链上实时区块和历史区块中发现新部署的合约。
2. 获取已验证 Solidity 源码。
3. 识别代理合约及其实现合约、Beacon、Diamond facets。
4. 将源码提交到多个隔离的分析引擎。
5. 归一化不同引擎的漏洞结果，合并重复告警并保留证据。
6. 建立合约档案、扫描历史、漏洞历史和代理升级历史。
7. 提供风险排序、人工复核、统计、Excel 导出和内部运维告警。
8. 长期运行，支持备份、恢复和运维监控。

### 已确定的技术与部署约束

- 首期确定部署目标：Oracle Cloud Infrastructure（OCI）免费 VPS。
- 首期重点网络：Ethereum、BNB Smart Chain、Base。
- 当前代码已扩展到七条 EVM 网络：Ethereum、BNB Smart Chain、Base、Polygon PoS、Arbitrum One、OP Mainnet、Avalanche C-Chain。
- OCI 完整扫描栈应使用 AMD x86-64；当前官方 Echidna 镜像的部署约束不适合直接使用 ARM Ampere A1。
- 系统目标是云端 7×24 小时运行，不是只在开发机上手动执行扫描。
- 不得把“免费 VPS”理解为所有资源和流量永远没有成本；真实部署前需核实 OCI 配额、带宽、磁盘和资源限制。

---

## 3. 当前系统架构

| 层 | 组件 | 主要职责 |
|---|---|---|
| Web | Next.js | 管理总览、合约档案、漏洞、扫描、历史发现、规则、账号、导出 |
| API | Fastify / TypeScript | REST API、认证授权、业务编排、任务入队 |
| 数据库 | PostgreSQL | 链、合约、部署、源码、扫描、漏洞、证据、用户、会话、审计和历史 |
| 队列 | Redis / BullMQ | 扫描、历史发现、异步导出、模糊测试任务 |
| Scan Worker | Node.js | 领取扫描任务并调度 Python Scanner |
| Discovery Worker | Node.js | 历史区块合约发现 |
| Live Monitor | Node.js | 持续区块监听、确认数和链重组处理 |
| Source Worker | Node.js | 源码 outbox、源码获取、代理识别和关系更新 |
| Export Worker | Node.js | 大型 XLSX 异步导出、下载和过期清理 |
| Fuzz Worker | Node.js | Foundry/Echidna 深度测试任务 |
| Python Scanner | Python | 分析引擎协调、结果标准化 |
| Slither Runner | 独立容器 | Slither 静态分析 |
| Wake Runner | 独立容器 | Wake 静态分析 |
| Mythril Runner | 可选独立容器 | 符号执行深度分析 |
| Fuzz Runner | 独立隔离容器 | Foundry / Echidna 测试 |

分析 Runner 必须与 API 和普通 Worker 隔离，不挂载 Docker Socket，并使用非 root 用户、CPU/内存/进程/时间限制。用户提供的 Solidity 源码和测试代码均视为不可信输入。

### 主要目录

- `apps/api`：Fastify API、数据库访问、认证、队列、业务服务。
- `apps/web`：Next.js 管理后台。
- `services/scanner`：Python 扫描协调与结果归一化。
- `services/*runner`：各分析引擎隔离执行服务。
- `database/migrations`：按文件名顺序执行的数据库迁移。
- `scripts`：模拟 RPC、E2E、备份恢复和运维脚本。
- `deploy`：Docker Compose 与 OCI 部署配置。
- `docs`：架构、API、开发、配置、数据库、功能状态和运维文档。
- `.agents/skills/chainsentinel-continuation`：跨会话续作规则。

---

## 4. 已经实现的功能

下表表示截至交接基线代码中已有实现。右栏明确区分验证程度；没有标注“真实环境验证通过”的功能，不得宣称已在生产环境验证。

### 4.1 链接入、合约发现与源码采集

| 功能 | 已实现内容 | 验证情况与限制 |
|---|---|---|
| EVM 网络配置 | Ethereum、BNB、Base、Polygon、Arbitrum、Optimism、Avalanche 七条链 | 有配置和 RPC smoke；主网 smoke 只验证 chain ID 与区块高度 |
| 多 RPC 故障切换 | 多节点轮询、链 ID 校验、429/5xx/超时/网络错误退避、节点最小请求间隔 | 有单元测试；需真实供应商长期验证 |
| 历史合约发现 | 指定链和区块范围创建回溯任务，分块入队，保存游标 | 模拟 RPC E2E 覆盖任务流程 |
| 自动发现合约 | 识别顶层 CREATE，并在支持时使用 trace_block / Geth callTracer 发现内部创建 | trace 能力依赖 RPC Provider；不支持时需明确降级 |
| 实时区块监控 | 持续追块、确认数和链重组处理 | 模拟 RPC E2E；需真实环境长期运行验证 |
| 历史任务管理 | 创建、查询、暂停、恢复、取消和进度信息 | 有 API 和模拟 RPC E2E |
| 源码采集 | Sourcify API v2、Etherscan API V2 适配 | 有适配器测试；批量 outbox 主要依赖 Etherscan Key |
| 源码自动扫描 | 新合约进入源码采集 outbox，获取源码后创建扫描任务 | 模拟 RPC E2E 覆盖 outbox；真实限速和供应商兼容仍需验证 |
| 源码限制 | Solidity 文件类型、文件数和总大小限制 | 代码中有输入限制，仍需系统安全测试 |

注意：自动批量源码采集以 Etherscan API V2 为主，需配置 `ETHERSCAN_API_KEY`。Sourcify 仅用于单合约按需查询，不应批量遍历其接口。

### 4.2 代理合约与升级历史

已经实现：

- EIP-1967 implementation slot 识别。
- Beacon proxy 识别。
- EIP-1167 Minimal Proxy 识别，包含运行时代码后附加 immutable arguments 的变体。
- EIP-2535 Diamond loupe/facet 识别。
- 对 Diamond loupe ABI 返回值进行严格校验，去重 selector，并保留可用的部分 facet 结果。
- 每个 facet 可关联代理并进入源码采集流程。
- 数据库迁移 `021_proxy_history.sql`，新增 `contract_proxy_history`。
- Source Worker 对规范化后的 implementation、Beacon、facet 和 selector 集合计算快照。
- 仅当相邻快照发生变化时写入历史；相同快照不重复写入。
- RPC 失败或空结果不能被当成代理已经消失。
- 合约详情 API 返回最近 100 条代理历史。
- Web 合约详情面板展示当前代理关系、升级历史、Diamond facet/selector，以及不完整观测提示。

尚需强化的测试见第 6 节，尤其是历史状态变更、回滚和异常观测的数据库级 E2E。

### 4.3 扫描引擎与编译器

| 引擎 | 已实现内容 | 当前限制 |
|---|---|---|
| Slither | 独立 Runner、静态分析、真实 Solidity fixture | 编译器镜像矩阵仍需以最新 CI 为准 |
| Wake | 第二套独立静态分析引擎，支持请求级编译器版本 | Wake 5.0.0 最低支持 Solidity 0.6.2 |
| Mythril | 可选深度符号执行 Runner，支持 deep profile | 默认关闭，需启用独立容器；仍需完整 CI/E2E 验证 |
| Foundry | 用户提交的 Solidity Harness 测试 | 当前是本地模拟，不是主网 Fork |
| Echidna | 属性模糊测试 | 当前是本地模拟；最新 CI 有失败，见第 5 节 |

当前文档记录的 Solidity 编译器版本矩阵：

- 0.4.26
- 0.5.17
- 0.6.12
- 0.7.6
- 0.8.0
- 0.8.17
- 0.8.20
- 0.8.24
- 0.8.26
- 0.8.28
- 0.8.29
- 0.8.30

各 Runner 的支持范围并不完全相同，尤其 Wake 不支持低于 0.6.2 的版本。必须按源码 pragma 选择匹配编译器；不能使用不匹配的编译器冒充扫描成功。并发任务不得共享可变的全局编译器选择。

已经完成的专项修复包括：

- Mythril 动态超时配置同步到 CPU 限制、分析参数和进程超时。
- Mythril 输出重定向到临时文件并限制大小，避免无上限占用内存。
- Foundry 配置使用请求级离线 solc-select 包装器；关闭 FFI、外网和不必要文件访问。
- Echidna 目标合约必须在 `src/` 源码集内，API 和 Runner 均校验目标合约及属性函数。
- Forge JSON 结果解析兼容按测试套件返回的 `test_results` 结构。
- 区分带失败证据的测试结果和编译/执行错误。
- Echidna 2.4 的 JSON campaign 可能输出到 stderr，且前面混有诊断日志；当前代码已增加从 stdout/stderr 提取 JSON、检查 campaign success 和退出码的逻辑。
- Echidna 属性状态 `fuzzing` 不一定代表 campaign 失败；只有 `solved` 才代表属性被证伪，`error` 是执行错误而非漏洞证据。

### 4.4 漏洞归一化、规则与复核

已经实现：

- 多引擎漏洞结果标准化。
- 跨引擎 fingerprint 去重。
- 保存原始引擎输出和证据。
- 漏洞严重程度、置信度和来源定位。
- 0–100 内部启发式风险优先级分。
- 漏洞状态：`needs_review`、`confirmed`、`false_positive`、`accepted_risk`、`resolved`。
- `false_positive` 和 `accepted_risk` 必须填写原因。
- 保存复核历史和审计事件。
- Slither 检测基准 fixture，包含多类漏洞和 safe baseline。
- 声明式自定义 AST 规则，支持六类 matcher：
  - `member_access`
  - `function_call`
  - `function_visibility`
  - `modifier_usage`
  - `state_variable_visibility`
  - `state_variable_mutability`
- 自定义规则可试跑并保存历史。

风险分数是内部排序启发式分，不是 CVSS，也不代表漏洞可利用概率。静态分析不能证明合约没有漏洞。

### 4.5 合约档案、管理后台和导出

已经实现：

- 合约列表分页和筛选。
- 合约详情：地址、链、首次发现、源码状态、部署记录、扫描记录、漏洞和代理关系。
- 代理升级历史面板，最多展示最近 100 条历史。
- Diamond facet/selector 展示和部分观测提示。
- 全局漏洞列表和筛选。
- 统计 API：合约、部署、扫描、漏洞、严重程度、链分布和任务状态。
- Next.js 管理后台：总览、合约档案、漏洞、扫描任务、历史发现、自定义规则、账号管理和导出。
- 同步多工作表 XLSX 导出，包含概览、合约、部署、漏洞和扫描历史；同步明细有行数上限。
- Excel 公式注入防护。
- 异步大型 XLSX 导出：BullMQ Export Worker、任务状态、创建者/管理员下载权限、文件过期和清理逻辑。

### 4.6 账号安全、通知和运维

已经实现或已有代码：

- 多用户登录、scrypt 密码哈希、数据库会话。
- HttpOnly / SameSite Cookie。
- admin / analyst / viewer 角色。
- 用户管理、停用、密码修改和操作审计。
- 登录防爆破（邮箱和来源 IP 双维度持久化限制）。
- TOTP MFA、恢复码和 AES-256-GCM 加密；需要稳定的 `AUTH_ENCRYPTION_KEY`。
- 邮箱验证，可配置强制模式；Resend 发送。
- 管理员显式调用邮件通知和 Telegram 通知。
- 可选内部漏洞运维告警，默认关闭，仅发往部署者配置的内部渠道。
- 内部告警不向外部项目自动披露漏洞。
- OCI 部署指南、Docker Compose、Caddy TLS 配置。
- PostgreSQL、Redis 和导出文件备份/恢复脚本。
- CI 中加入内容级备份恢复校验。
- 健康检查脚本和容器健康检查。

特别注意：多用户认证不等于多用户数据隔离。所有账号目前共享业务数据空间。邮件/Telegram 不提供完整投递状态追踪，这属于明确暂缓项。

---

## 5. 当前 CI 基线与已知失败

### 最新提交

`a2fe4fc9bb9cc344ec591914b0a65473720817de`

提交信息：`fix: parse Echidna campaign output reliably`

### 最新 CI

- Workflow Run：[#608](https://github.com/wangkkk/ChainSentinel/actions/runs/49991500934)
- Branch：`develop`
- 结论：**失败**
- `chain-readonly-smoke`：成功
- `api`：失败
- 失败步骤：`Verify API-to-PostgreSQL scan pipeline end to end`

失败日志的关键内容：

E2E 断言预期数据库中存在 category 为 `reentrancy-eth` 的 finding，但 API 返回的持久化 findings 包含 category 为 `reentrancy` 的 Wake Reentrancy 告警，以及 `tx-origin` 告警。测试因此报错：

`Expected persisted reentrancy-eth finding`

这说明当前 E2E 对漏洞类别的预期与实际扫描引擎/归一化结果不一致，必须检查断言、引擎输出和 category 映射，确认测试应验证哪个稳定契约。不要简单把断言改成“任意 finding 存在”，也不要硬编码一个不符合实际的类别来绕过测试。

### 最近几次 CI 的上下文

- #606：Foundry 已完成；Echidna 2.4 把带诊断日志的 JSON campaign 写到 stderr，Runner 只解析 stdout，导致误判。
- #605：发现 Runner 中 helper 函数名与局部变量同名导致 Python `UnboundLocalError`，已修复。
- #606 之后的提交 `a2fe4fc`：增加 stdout/stderr JSON 提取、campaign-level success / error / exit code 判断，以及完整 Runner API 路径回归测试。
- #608：上述 Echidna 修复已进入 CI，但 API-to-PostgreSQL scan E2E 仍失败，具体见本节。

**Codex 的第一项工作应是修复 #608 的真实失败并重新跑完整 CI。** 不能把 Echidna 标为已完成，除非完整 Foundry/Echidna E2E 和后续所有 Job 通过。

---

## 6. 仍需开发、修复或强化验证的事项

以下按优先级排序。先解决当前 CI 阻塞，再按完整功能切片推进。

### P0：恢复完整 CI 绿色

1. 修复 #608 的 API-to-PostgreSQL scan pipeline E2E：
   - 检查 `scripts/` 下对应 E2E 脚本和 fixture。
   - 检查 Wake 的 `reentrancy` / `tx-origin` 原始输出。
   - 检查 Scanner 的漏洞 category 映射、fingerprint 和 API 持久化结果。
   - 明确测试应该断言引擎无关的稳定字段，还是具体 detector category。
   - 保留对漏洞内容、证据、持久化和查询链路的实质断言。
2. 修复后完整执行 CI，不得只重跑单个失败脚本。
3. 检查每个 Job 和每个失败步骤日志。
4. 对 Foundry/Echidna 0.8.17 非默认编译器路径完成真实容器 E2E 验收。
5. 更新 `docs/feature-status.md` 和续作文档，准确记录实际通过的范围。

### P1：代理升级历史数据库级 E2E

当前有实现和 UI，但仍需加强真正的数据库流程测试：

- 相同代理快照重复观测应去重。
- implementation 地址发生变化时新增历史记录。
- implementation 从 A 变到 B 再恢复 A 时，必须保留三个时间点的状态变化，不能因历史上曾出现过 A 就去重掉回滚事件。
- Diamond facet 新增、删除、selector 增删和 selector 迁移。
- 部分 loupe 响应应标记为不完整观测，不得把缺失 facet 直接认定为已删除。
- RPC 超时、错误、空返回或 ABI 格式错误不得制造代理消失记录。
- 代理重新检测后，当前关系与历史快照保持一致。
- 验证 API 和 Web 详情面板展示的历史顺序、部分状态和 facet 信息。

建议扩展 `scripts/mock-rpc.mjs`，让测试能按阶段控制 storage、bytecode 和 Diamond loupe 返回；通过真实 API 创建/重跑源码任务，检查 PostgreSQL 中实际记录，而不只测纯函数。

### P1：自定义 AST 规则能力

已有六种 matcher，但仍有规则表达能力缺口：

- 扩充 Solidity AST 结构覆盖和边界测试。
- 验证不同 Solidity 版本、继承、接口、库、重载函数和状态变量声明。
- 完善规则 schema、错误提示、试跑结果、历史版本和执行审计。
- 评估跨函数数据流、权限上下文和经济模型规则；这些目前未实现，需设计后再开发。
- 防止规则执行造成过量 CPU/内存消耗或误报失控。

### P1：扫描结果质量与多引擎一致性

- 对 Slither、Wake、Mythril 建立可重复的标准 fixture 基准。
- 覆盖漏洞类别映射、严重程度映射、置信度、证据定位和跨引擎去重。
- 测试同一漏洞被多个引擎发现时的归并行为。
- 测试引擎错误、超时、编译器不支持、无结果和部分结果的区分。
- 完善风险分数的透明性和可解释性；保持它是内部启发式分，不要称为 CVSS。
- 增加误报复核和 accepted risk 的权限、原因和审计测试。

### P1：安全、并发和可靠性

- 对 API 认证、Cookie 会话、RBAC、MFA、邮箱验证、用户停用和审计进行安全测试。
- 测试 API Token 与普通用户会话的权限边界。
- 测试上传源码、源码供应商响应、超大输入、恶意 Solidity、恶意 Foundry 测试和 Runner 沙箱边界。
- 测试队列重复投递、任务幂等、Worker 崩溃、重启恢复、超时、重试、取消和数据库事务。
- 测试多链并发、RPC 限速和故障切换。
- 测试导出任务权限、文件过期、孤立文件清理、磁盘满和 Worker 中断。
- 检查日志是否泄露源码、Token、通知正文、邮箱或其他敏感信息。

### P2：真实链与数据供应商兼容性

当前七条链的只读 smoke 主要验证 chain ID 和 block height，不代表真实发现完整度。

需要：

- 在用户实际配置的 RPC 供应商上验证七条链。
- 对比各供应商是否支持 `trace_block`、`debug_traceBlockByNumber` 或 Geth callTracer。
- 验证顶层 CREATE、内部 CREATE/CREATE2、代理合约和工厂合约场景。
- 验证 429、配额、超时、节点落后、链 ID 错配和故障切换。
- 验证 Etherscan API V2 的源码查询、限速和异常响应。
- 验证 Sourcify 单合约查询行为。
- 对不支持 trace 的供应商明确显示发现能力降级，不能把未发现内部部署说成链上不存在。

### P2：历史发现效率和长期监控

- 测试大区块范围分片、断点续跑和任务恢复。
- 评估重复区块、链重组、重复部署事件和重复源码任务的幂等性。
- 建立多链吞吐量、队列积压、数据库增长和 RPC 请求量基线。
- 测试长时间运行时内存、文件句柄、连接池和日志增长。
- 优化历史扫描速度与 RPC 供应商限速之间的平衡。

### P2：生产部署和灾备

已提供 OCI 部署和备份/恢复脚本，但尚未在用户真实 OCI 环境完成完整验收：

- 在真实 OCI AMD x86 VM 上部署。
- 配置 DNS、Caddy TLS、主机防火墙、OCI NSG 和持久化 Block Volume。
- 验证升级、数据库迁移、容器重启和主机重启。
- 验证 PostgreSQL、Redis、导出卷备份和恢复。
- 做异地加密备份，并实际恢复到独立环境。
- 记录 RPO / RTO。
- 验证磁盘空间不足、备份失败、数据库异常和 Runner 崩溃的告警。
- 做压力测试并明确低配免费实例可承载的并发量。
- 监控 OCI 免费资源配额和可能产生费用的资源。

不得未经授权创建 OCI 资源或产生付费服务。

### P2：产品可用性与文档

- 以真实用户流程走查 Web：注册/登录、MFA、发现任务、合约详情、漏洞复核、扫描、导出、账号管理。
- 补齐关键操作的加载、空状态、错误提示和权限拒绝提示。
- 检查小屏幕布局、长地址、超长源码路径和大量漏洞列表。
- 确保 UI 对不完整代理观测、trace 降级、源码未验证、引擎失败和扫描部分完成有明确说明。
- 保持 README、API 文档、配置文档和功能状态与代码一致。

---

## 7. 明确暂缓的四项功能

以下只记录，不开发：

| 功能 | 当前决定 | 说明 |
|---|---|---|
| 多用户数据隔离（Workspace / Tenant） | 暂缓 | 所有账号共享业务数据空间；不能误称已完成租户隔离 |
| 联系人管理 | 暂缓 | 不开发联系人资料、归属、验证和管理 |
| 人工漏洞披露审批 | 暂缓 | 对外披露仍必须由有权限的操作员明确触发；不得自动披露 |
| 通知投递状态跟踪 | 暂缓 | 不开发完整的 queued/sent/failed/retry 状态追踪 |

即使其它通知功能需要修复，也不能借机加入联系人管理、披露审批或投递状态跟踪。

---

## 8. 通知和披露安全边界

- 邮件和 Telegram 发送能力已有代码。
- 外部消息必须由授权操作员显式调用，并提供目标地址/Chat ID 和内容。
- 可选内部漏洞告警默认关闭，只能发送到部署者配置的内部运维渠道。
- 不能把受影响项目联系人配置成内部告警接收人。
- 不能因漏洞被发现就自动向外部项目发送披露消息。
- 人工披露审批系统当前明确暂缓。
- 通知投递状态追踪当前明确暂缓。

---

## 9. 推荐的 Codex 开发顺序

1. **先修复最新 CI #608**：定位扫描 E2E 对 category 的不一致，修复根因，跑完整 CI。
2. **完成代理历史数据库级 E2E**：覆盖快照去重、变更、回滚、Diamond facet 变化和 RPC 异常。
3. **完成 Foundry/Echidna 真实容器 CI 验证**：尤其是 stderr JSON、campaign success、非默认 Solidity 编译器版本。
4. **完成扫描引擎质量基准**：Slither/Wake/Mythril 的标准 fixture、类别归一化、证据和去重。
5. **补齐 AST 规则边界与能力**：先完善已有六种 matcher，再评估跨函数数据流等新能力。
6. **安全与可靠性测试**：认证、权限、Runner 隔离、队列、RPC、导出和异常恢复。
7. **真实 RPC 供应商兼容性测试**：七条链、trace 能力、源码供应商和限速。
8. **生产部署与灾备演练**：真实 OCI、备份恢复、RPO/RTO、压力和长期运行。
9. 每完成一个模块，更新功能状态、TODO、续作状态和 CHANGELOG；检查 CI 后再提交到 develop。

不要为了追求“功能数量”而同时开启多个未完成模块。应优先消除当前 CI 阻塞，然后按端到端验收闭环推进。

---

## 10. 验收标准

一个模块只有同时满足以下条件，才能从“待开发/待验证”转为“已完成”：

- 代码已实现，异常和边界情况有处理。
- 数据库迁移（如需要）完整且可重复部署。
- API、Worker 和 Web 行为一致。
- 有单元测试和相应集成测试。
- 关键业务流程有 E2E 测试。
- CI 对应 Job 全部通过，并检查过失败日志。
- 文档和配置示例已更新。
- 没有把 Mock 测试、只读 RPC smoke 或代码编译冒充成真实生产验证。
- 对外通知、密钥和用户源码的安全边界未被破坏。
- 没有实现四项明确暂缓的功能。

---

## 11. 相关文档

- [项目 README](../README.md)
- [开发规则](../AGENTS.md)
- [功能进度](feature-status.md)
- [继续开发状态](continuation-status.md)
- [项目 TODO](../TODO.md)
- [系统架构](architecture.md)
- [API 文档](api.md)
- [开发环境](development.md)
- [配置说明](configuration.md)
- [数据库设计](database.md)
- [扫描流程](scanning.md)
- [链上合约发现](chain-discovery.md)
- [安全原则](security.md)
- [OCI 部署与灾备](../deploy/oracle-cloud/README.md)
- [跨会话续作 Skill](../.agents/skills/chainsentinel-continuation/SKILL.md)
- [最新失败 CI #608](https://github.com/wangkkk/ChainSentinel/actions/runs/49991500934)

