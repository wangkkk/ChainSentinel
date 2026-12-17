# 功能进度

本文区分代码实现、自动化验证和真实链验证。CI 通过不代表已对所有主网场景完成验证。

## 已实现


| 功能 | 状态 | 验证范围 / 限制 |
|---|---|---|
| 多链 EVM 网络支持 | 已接入，待最新 CI 验证 | Ethereum、BNB Chain、Base、Polygon PoS、Arbitrum One、OP Mainnet、Avalanche C-Chain；支持链配置、历史发现、实时监控、源码扫描和前端选择 |
| Fastify API、PostgreSQL、Redis/BullMQ | 已实现 | CI 构建、类型检查、数据库集成测试 |
| Slither 静态分析 | 已实现，待修复 tmpfs 执行权限后的 CI 复验 | 隔离容器、真实 Solidity fixture；CI 为预装编译器缓存单独启用 exec（保留 nosuid/nodev 和非 root 用户）；支持 0.4.26、0.5.17、0.6.12、0.7.6、0.8.0、0.8.17、0.8.20、0.8.24、0.8.26、0.8.28、0.8.29、0.8.30 |
| Wake 第二静态分析引擎 | 多版本实现中，待 CI 验证 | 独立隔离容器；Wake 5.0.0 最低支持 Solidity 0.6.2，当前预装并验证 0.6.12、0.7.6、0.8.0、0.8.17、0.8.20、0.8.24、0.8.26、0.8.28、0.8.29、0.8.30；编译器版本由每次分析请求指定。
| Mythril 深度分析 | 多版本实现中，待 CI 验证 | 独立可选容器；已加入 12 个 Solidity 版本的安装矩阵，分析时通过 SOLC_VERSION 选择，保留 tx.origin / SWC-115 符号执行样例。
| 跨引擎漏洞归一化和证据 | 已实现 | PostgreSQL 集成测试 |
| 风险评分与误报复核 | 已实现，待 E2E 验证 | 按严重级别与置信度生成 0–100 启发式优先级分（不是 CVSS）；支持确认、误报、接受风险、已修复状态和复核历史；false_positive / accepted_risk 必须填写原因。
| 自定义 AST 规则 | 已实现，待最新 CI 复验 | member_access、function_call、function_visibility、modifier_usage、state_variable_visibility、state_variable_mutability 六种 AST 匹配器；覆盖函数与状态变量声明，真实 Slither Runner E2E |
| Slither 检测基准库 | 已实现 | 多类别 Solidity fixture 和 safe baseline |
| 历史合约发现 | 已实现 | 模拟 RPC E2E；真实 trace 覆盖依赖 RPC provider |
| 实时区块监控 | 已实现 | 模拟 RPC E2E；主网只读 smoke 只验证 chain ID / block height；多 RPC 故障切换和节点级限速已加入 |
| Sourcify / Etherscan 源码采集 | 已实现 | API 适配器单元测试；自动批量 outbox 以 Etherscan 为主 |
| 代理识别与升级历史 | 已实现，待 CI 验证 | EIP-1967、Beacon、EIP-1167（含附加 immutable arguments）、EIP-2535 Diamond facet/loupe；严格校验 ABI 返回值；持久化实现地址、facet、selector 的变化快照；合约档案详情面板展示当前关系、最近 100 条历史、Facet/selector 和不完整观测提示 |
| 合约档案、扫描列表、全局漏洞列表和统计 API | 已实现 | 合约列表、详情、统计 E2E；列表筛选 API 已加入 |
| 同步 XLSX 导出 | 已实现 | 多工作表结构、公式注入防护测试；单类明细最多 10,000 行 |
| 历史发现任务管理 | 已实现 | 列表、创建、查询、暂停、恢复、取消 API；模拟 RPC E2E 覆盖任务状态流转 |
| Next.js 管理后台 | 已实现 | 总览、合约档案（含合约详情、代理升级历史和 Facet 选择器）、漏洞列表、扫描任务、历史发现、规则管理、账号管理和 XLSX 下载 |
| 多用户认证和角色权限 | 已实现 | scrypt 密码哈希、数据库会话、HttpOnly/SameSite Cookie、admin/analyst/viewer、用户管理、账号停用、密码修改、审计日志；登录防爆破已编码，等待最新 CI 验证 |
| 服务级 API Token | 已实现 | 作为管理员级运维凭据；生产环境强制配置，Web 不注入该 Token |

## 进行中与待完成（本项目继续开发范围）

| 功能 | 状态 | 说明 |
|---|---|---|
| MFA / TOTP | 已实现，待 CI 验证 | TOTP 绑定/验证/停用、AES-256-GCM 密钥加密、一次性恢复码和登录二次验证；需配置稳定的 `AUTH_ENCRYPTION_KEY` |
| 邮箱验证 | 已实现，待 CI 验证 | 可配置强制模式；一次性令牌仅存 SHA-256 摘要，24 小时过期，Resend 发送和管理员重发受 5 分钟限速保护 |
| 邮件通知 | 已实现，待 CI 验证 | Resend API 纯文本发送；外部发送由管理员显式调用；可选内部运维告警默认关闭；CI 使用 Mock |
| Telegram 通知 | 已实现，待 CI 验证 | Telegram Bot API 发送；外部发送由管理员显式调用；可选内部运维告警默认关闭；CI 使用 Mock |
| 异步大型 Excel 导出 | 已实现，待 CI 验证 | BullMQ Export Worker、持久化任务、按用户授权下载、24 小时过期；清理任务保留排队/运行中的文件，孤立文件设置 24 小时宽限期，过期任务不会发布为可下载；每工作表默认最多 100,000 行 |
| Foundry / Echidna 深度模糊测试 | 修复中，待完整 E2E 复验 | Foundry 使用请求本地 solc-select 包装器离线编译；Echidna 目标必须在 src/ 下声明，属性函数可被识别；解析 Forge 按测试套件返回的 test_results，避免漏报失败测试；区分带失败证据的测试结果与编译/执行错误；修复属性检测函数与局部变量同名导致的 Python UnboundLocalError；兼容 Echidna 2.4 将带诊断日志的 JSON campaign 输出写入 stderr，并按 campaign success / exit code 判断 testLimit 正常结束；12 个版本请求隔离选择；FFI/外网关闭、资源限制；E2E 使用非默认 0.8.17；当前使用本地模拟而非主网 Fork |
| 生产环境部署与灾备验证 | 部分实现，待 CI 验证 | Oracle Cloud x86 AMD 部署指南、Caddy TLS、回环端口绑定、PostgreSQL/Redis/导出文件一致性备份与恢复、CI 恢复演练和容器健康检查已加入；仍需真实 OCI 环境长期运行、异地备份验证和负载测试 |
| 新漏洞内部告警 | 已实现，待 CI 验证 | 仅对新插入的漏洞按严重级别发送至环境配置的运维邮箱/Telegram；默认关闭，不跟踪投递状态 |
| 多 RPC 故障切换与节点限速 | 已实现，待 CI 验证 | 多节点轮询、HTTP 429/5xx/超时/网络错误退避、链 ID 校验、单节点最小请求间隔 |
| 登录防爆破 | 已编码，待 CI 验证 | PostgreSQL 持久化；邮箱和来源 IP 双维度失败次数限制，默认 15 分钟邮箱 10 次、IP 40 次 |

## 暂缓开发

以下项目经项目所有者确认，当前不开发，统一记录在仓库根目录的 [TODO.md](../TODO.md)：
- 多用户数据隔离（Workspace / Tenant）。
- 联系人管理。
- 人工漏洞披露审批工作流。
- 通知投递状态跟踪。

这些是明确延期的功能，不应计入当前版本的已实现能力。外部通知发送必须由有权限的操作员明确触发，并由调用方提供接收地址和内容；可选的自动告警仅发送到部署者配置的内部运维渠道，默认关闭，绝不自动向外部项目披露漏洞。

## 当前限制

- 各扫描引擎的 Solidity 编译器支持范围不完全相同。Wake 5.0.0 最低支持 0.6.2，当前矩阵从 0.6.12 起；其它 Runner 按各自依赖声明和镜像预装版本执行。未预装的版本会明确阻塞，不会使用不匹配的编译器。多版本能力需以当前 HEAD 的容器 CI 结果为准。
- RPC 的 trace 方法并非所有供应商都支持，工厂内部 CREATE/CREATE2 的发现完整度取决于 RPC 能力。
- CI 主网测试只读查询链 ID 和区块高度，不会发送交易。
- 风险评分是用于排序的内部启发式分数，不是 CVSS，不代表可利用性概率；静态分析结果不能替代人工审计，也不能证明合约不存在漏洞。
- 对外披露必须保留人工审核；当前没有联系人管理、披露审批或通知状态跟踪模块。
- 当前多用户账号共享同一业务数据空间；租户级数据隔离已明确延期，详见 [TODO.md](../TODO.md)。
- 邮箱验证仅在配置 `EMAIL_VERIFICATION_REQUIRED=true` 时强制执行；未配置时新建账号默认标记为已验证。
