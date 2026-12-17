# 更新日志

## Unreleased

- 合约档案支持打开合约详情，集中查看代理关系、代理升级历史、Diamond Facet/selector、部分观测完整性提示，以及部署、扫描和漏洞记录。

## Unreleased

- 修复 Foundry/Echidna 模糊测试目标发现：Echidna 合约必须位于 src/ 编译源目录，API 和隔离 Runner 均校验目标合约声明；E2E fixture 改为正确的 Foundry 项目布局。
- 修复 Forge 测试结果解析，兼容每个测试套件下的 test_results 结构，确保失败测试进入漏洞结果；区分带有失败证据的测试结果与编译/执行错误。
- 修复 Fuzz Runner 属性检测 helper 与局部变量同名造成的 UnboundLocalError，避免 Foundry/Echidna 请求直接返回 HTTP 500。

## Unreleased

- 增加代理实现与 Diamond facet 变化历史：按规范化快照哈希记录真实变化，合约详情返回最近 100 条历史，并在历史发现 E2E 中验证首次快照持久化。

## Unreleased

- 修复 Foundry/Echidna Fuzz E2E 的离线编译失败：Foundry 配置改用请求隔离的 solc-select 编译器包装器绝对路径，避免 CryticCompile/Forge 在 offline 模式下尝试联网安装已预装的 Solidity 版本；增加配置回归测试。

## Unreleased

- 自定义 AST 规则新增状态变量可见性和可变性匹配器，覆盖 public/internal/private 以及 constant/immutable/mutable 声明，并补充 schema、执行器和端到端单元测试。

## Unreleased

- 强化代理识别对抗性输入处理：严格校验 ABI 地址填充和 bytes4 返回值，去重 Diamond facet selector，并识别附带 immutable arguments 的 EIP-1167 克隆合约。
- 修复 Mythril Runner 超时配置在容器启动后动态设置时未同步到 CPU 限制、执行参数和进程超时的问题。

## Unreleased

- 修复异步导出清理竞态：保留排队/运行中的导出文件，孤立 XLSX 文件经过 24 小时宽限期才清理；导出任务过期后不会标记为可下载，重试前会清理上次失败留下的残缺文件。

- 修正 Wake 5.0.0 的 Solidity 编译器矩阵：移除不受支持的 0.4.x/0.5.x，真实容器测试覆盖当前支持的 10 个版本。
- 强化备份恢复 E2E：备份后主动篡改 PostgreSQL、Redis 和导出文件，再验证恢复后的原始内容；Redis AOF 重写失败或超时会阻止生成备份。
- Mythril Runner 将标准输出和错误输出重定向到临时文件并执行大小检查，避免 `capture_output` 将不受控输出全部缓存在进程内存；补充超限测试。

## Unreleased

- 修复 Foundry/Echidna Runner 多版本编译器选择：每个任务使用独立 solc-select 状态目录，共享只读预装二进制，避免并发任务切换全局编译器造成交叉污染；扩展健康检查并增加非默认编译器 E2E。

## Unreleased

- 新增 EIP-2535 Diamond loupe/facet 检测，解析 facet 地址和函数选择器，持久化代理关系并自动加入 facet 源码采集队列。

## Unreleased

- 为归一化漏洞增加 0–100 启发式风险优先级分和风险级别，并提供确认、误报、接受风险、已修复等复核状态、原因记录、复核历史和审计日志。

## Unreleased

- 扩展 EVM 网络至 7 条：新增 Polygon PoS、Arbitrum One、OP Mainnet、Avalanche C-Chain；接通 RPC 主备、链 ID 校验、历史发现、实时监控、扫描与 Fuzz API、管理后台选择器和数据库迁移。
- 管理后台根据 Solidity pragma 在 12 个预装编译器中自动选择版本；不支持的 pragma 会明确提示，不会错误降级到 0.8.30。

## Unreleased

- 为 Wake、Mythril、Foundry/Echidna Runner 加入与 Slither 一致的 12 个 Solidity 编译器版本矩阵；各引擎按请求选择编译器，避免多个并发任务互相覆盖全局版本。
- 修复 Wake Runner 在只读容器中切换全局 SVM 版本时写入 HOME 失败的问题，改为使用 Wake 的请求级 `--target-version`。

## Unreleased

- 修复 Slither Runner 在只读容器中执行预装编译器失败的问题：CI 为编译器缓存 tmpfs 显式启用 exec；该挂载只包含镜像内预装的 Solidity 编译器，并继续保留 nosuid、nodev 和非 root 用户运行。

## Unreleased

- 修复 Slither Runner 在只读容器启动时继承 `SOLC_VERSION` 环境变量、覆盖全局编译器选择的问题；启动脚本现在显式初始化 HOME、清除覆盖变量并检查所选编译器文件。
- 增强真实 Slither Runner 集成测试的编译器失败诊断，输出 solc-select 版本列表、运行环境和编译器标准错误。

## Unreleased

- 新增 BullMQ 异步 XLSX 导出任务、状态查询、按用户授权下载、24 小时过期和定期文件清理。
- 增加 PostgreSQL 持久化登录防爆破，按邮箱和来源 IP 限制失败次数。
- 增加 TOTP MFA、加密密钥保护、一次性恢复码和可配置邮箱验证。
- 增加管理员手动触发的 Resend 邮件与 Telegram 外部通知；可选内部新漏洞告警默认关闭，只发送到部署者配置的运维渠道，不提供通知投递状态跟踪。
- 增加 Foundry 单元测试和 Echidna 属性模糊测试的隔离 Runner、异步任务和资源限制。
- 增加多 RPC 节点轮询、故障退避、链 ID 校验、节点级请求限速和方法能力缓存。
- Slither/自定义 AST Runner 增加 Solidity 多版本预装矩阵，并串行化共享编译器切换，避免并发分析误用编译器。
- 增加 Oracle Cloud 部署指南、Caddy TLS 配置、健康检查以及 PostgreSQL/Redis/导出文件备份恢复脚本。
- 新增项目级持续开发 Skill，明确 develop-only 规则、验收流程和本轮排除范围。


## 未发布 - 2026-12-16

### 修复
- 将服务级 Bearer Token 校验注册到 Fastify 全局请求钩子；除健康检查和登录外，API 必须通过服务 Token 或用户会话认证，并按角色检查写入权限。
- 自定义规则对 `tx.origin` 等嵌套成员访问增加 Slither IR 读取回退，修复 `require(tx.origin == owner)` 场景的漏检，并补充对应单元测试。
- 修正自定义 AST 规则执行器的 Slither 调用方式：逐个分析 Solidity 源文件，而不是把普通源码目录误当成 Foundry/Hardhat 项目；增加多文件和去重单元测试。
- 放宽 Mythril 临时签名数据库文件写入上限至 256 MiB，同时保留 10 MiB 分析输出限制，避免初始化阶段因 RLIMIT_FSIZE 过小而失败。

### 新增
- 增加多用户认证基础：scrypt 密码哈希、数据库会话、角色权限、账号管理、密码修改和审计日志，并接入管理后台登录页。
- 管理后台扫描表单可选择 `standard` 或 `deep` 分析配置，深度配置会追加 Mythril（需要启用可选 Runner）。

- 增加 Next.js 管理后台，提供总览、合约档案、漏洞列表、扫描任务、历史发现和自定义规则管理，并支持 XLSX 下载。
- 增加服务级 Bearer Token 运维认证；生产环境强制配置。Web 使用 HttpOnly 用户会话 Cookie，服务级密钥不注入 Web 容器。
- 增加历史发现任务分页、暂停、恢复和取消 API。
- 增加全局扫描任务列表和漏洞列表 API，支持分页和筛选。
- 增加历史发现任务暂停、恢复、取消和列表查询的模拟 RPC E2E 覆盖。
- 漏洞标准分类、引擎无关指纹、事务性漏洞与证据持久化。
- 独立 Slither Runner、Wake Runner 和可选 Mythril Runner；新增 `standard` / `deep` 分析配置。
- 声明式 AST 自定义漏洞规则，支持规则 CRUD、启停、试跑历史和扫描 Worker 自动加载。
- Slither 漏洞检测基准集，覆盖 9 类常见漏洞并包含 safe baseline。
- 历史区块发现任务 API 和 Worker，支持 Ethereum、BNB Chain、Base 指定区块范围回溯、分批处理、任务游标和 trace 能力降级标记。
- 实时区块监控进程，支持确认数、安全游标、区块哈希检查和链重组回退。
- 合约档案分页/详情 API、部署与扫描历史查询、严重程度和链分布统计 API。
- 多工作表 XLSX 导出，包含概览、合约档案、部署记录、漏洞记录和扫描历史，并防止公式注入。
- Sourcify API v2 与 Etherscan API V2 已验证源码读取适配器，支持多文件 Solidity 源码包规范化及安全限制。
- 新合约发现后写入数据库源码采集 outbox，由独立 Worker 按配置限速调用 Etherscan API V2；未配置 API Key 时明确标记为 `not_configured`。
- Source Worker 通过只读 JSON-RPC 检测 EIP-1967 implementation slot、Beacon implementation() 和 EIP-1167 Minimal Proxy，记录代理与实现合约关系，并将实现合约加入源码采集流程。

### 验证

- API、BullMQ Worker、Scanner、Slither/Wake Runner、PostgreSQL 的完整扫描链路通过 CI 端到端测试。
- Slither 重入漏洞样例和 Wake tx.origin 样例通过真实容器检测。
- 历史区块发现、实时监控、源码 outbox、代理关系、合约档案、统计和 Excel 下载通过模拟 RPC 端到端测试。
- PostgreSQL 集成测试覆盖跨引擎漏洞去重、证据来源和事务回滚。
- Ethereum、BNB Chain、Base 主网 RPC 只读连通性检查通过。

### 调整

- 所有新增和修改文档统一使用中文。
- Slither Runner 固定 Slither 0.11.6，Wake Runner 固定 eth-wake 5.0.0；当前静态分析 Runner 使用 Solidity 0.8.30，版本不匹配时明确阻塞或跳过。
- Mythril 0.24.8 使用独立 Python 3.10 容器，仅 deep profile 调用，默认关闭以控制资源开销。
- Worker 区分阻塞任务和执行失败，并保留已完成引擎的结果。

### 尚未完成或待验证

- Mythril 已完成容器构建和基础接口测试；真实漏洞检测样例及 deep profile 端到端验证仍在 CI 中验证。
- 自定义规则和 9 类 Slither 基准集已加入真实容器测试，尚待 CI 验证结果。
- 真实主网验证目前只覆盖 RPC 只读连通性；不同供应商的 trace 接口和长期运行稳定性仍需验证。
- 自动批量源码采集依赖 Etherscan API Key；尚未验证多个供应商的配额和长期吞吐。
- 多用户认证和角色权限、限流、通知审核、Email/Telegram 披露流程。
- 复杂 Hardhat/Foundry 项目和多 Solidity 编译器版本支持。
- 生产主机上的 Runner 容器运行验证、ARM64 兼容性和资源参数调优。
