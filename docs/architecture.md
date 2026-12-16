# 系统架构

## 服务边界

| 组件 | 职责 | 当前状态 |
|---|---|---|
| Fastify API | HTTP 接口、Cookie 会话认证、RBAC、源码提交、发现任务、档案、统计、导出和用户管理 | 已实现；生产环境要求服务级运维 Token |
| PostgreSQL | 链、合约、部署记录、源码版本、任务、漏洞、证据、用户、会话和审计记录 | 连接池及版本化迁移已实现 |
| Redis / BullMQ | 扫描、历史发现、异步导出和模糊测试任务 | 已接入 |
| Scan Worker | 领取源码扫描任务、调用扫描服务、保存结果 | 已实现 |
| Discovery Worker | 按指定区块范围识别顶层及 trace 内部部署 | 已实现 |
| Live Monitor | 持续追踪最新区块、确认数和链重组；支持多 RPC 节点故障切换 | 已实现 |
| Source Worker | 领取数据库 outbox 任务，识别代理关系并按限速策略获取已验证源码 | 已实现；当前识别 EIP-1967、Beacon 和 EIP-1167 |
| Export Worker | 后台生成大型 XLSX、管理任务状态和过期文件 | 已实现 |
| Fuzz Worker | 调度 Foundry/Echidna 任务并保存结果 | 已实现 |
| Python Scanner | 按 standard/deep profile 协调分析引擎，并向独立 Fuzz Runner 转发属性测试 | 已实现 |
| Slither Runner | 隔离运行 Slither | 已实现 |
| Wake Runner | 隔离运行 Wake | 已实现 |
| Mythril Runner | 对指定源码入口执行符号执行 | 独立可选容器；默认关闭 |
| Foundry/Echidna Runner | 执行用户提交的 Foundry 测试和 Echidna 属性 Harness | 独立内部网络容器；无外网、FFI 禁用、资源受限 |
| 自定义规则执行器 | 基于 Solidity AST 匹配声明式规则 | 在 Slither Runner 内隔离执行，支持 member_access、function_call、function_visibility 和 modifier_usage；Slither/自定义规则预装多版本 solc |
| Next.js 管理后台 | 总览、合约、漏洞、扫描、发现、深度测试、规则、账号、审计和导出 | 已实现 |
| 认证与账号安全 | scrypt 密码、HttpOnly 会话、RBAC、登录限速、TOTP MFA、邮箱验证 | 已实现 |
| 通知发送 | 管理员显式触发 Resend 邮件和 Telegram Bot 消息 | 已实现；不自动向外部项目披露漏洞 |

## 当前数据流

1. 历史发现 Worker 按用户指定区块范围回溯；Live Monitor 持续追踪配置的链，并通过多 RPC 节点轮询、退避和熔断提高可用性。
2. 两类发现流程在同一数据库事务中写入合约档案、部署记录和源码采集 outbox。
3. Source Worker 使用 PostgreSQL outbox 获取任务，执行只读代理识别和已验证源码采集；成功后保存源码版本并创建扫描任务。
4. Scan Worker 调用 Python Scanner；standard profile 执行 Slither、Wake 和启用的自定义规则，deep profile 追加 Mythril。
5. 需要 Foundry/Echidna 时，用户提交独立 Harness，由 Fuzz Worker 调用 Scanner 的内部接口，再交给隔离 Fuzz Runner 执行。当前只运行本地模拟，不自动 Fork 主网或广播交易。
6. Worker 将引擎结果、漏洞、证据和任务状态写入 PostgreSQL。
7. Export Worker 领取大型导出任务，生成多工作表 XLSX，并将下载文件保存在共享持久化卷；下载按用户授权，文件默认 24 小时过期。
8. Next.js 通过服务端代理将 HttpOnly Cookie 转发给 API。服务级 API Token 不注入 Web 容器。
9. 管理员可显式触发邮件和 Telegram 通知；系统不自动向外部项目发送漏洞披露信息。

## 设计约束

- 不得把多个引擎的相似告警直接当成多个独立漏洞。
- 保留引擎原始输出，确保结果可追溯。
- 未验证源码必须明确标记，不得声称已完成源码级分析。
- trace 接口是否可用取决于 RPC 供应商；不可用时明确标记内部创建发现能力受限。
- 历史回溯与实时监听游标分离。
- 自动源码采集对 Etherscan 请求限速；Sourcify 不用于批量地址遍历。
- 分析工具和 Fuzz Runner 必须限制执行时间、内存、文件、进程和网络。
- Runner 不挂载 Docker Socket，不接收或执行用户提供的 Python 插件。
- 不可信 Solidity Harness 仅在独立 Fuzz Runner 中运行；禁用 FFI 和外网访问。
- 小型 VPS 上应控制并发，避免扫描任务影响数据库和 API。
- API 和 Web 的宿主机端口仅绑定 127.0.0.1，由反向代理提供 HTTPS。
- 本轮不实现联系人管理、人工披露审批工作流和通知投递状态跟踪。
