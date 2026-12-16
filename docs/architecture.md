# 系统架构

## 服务边界

| 组件 | 职责 | 当前状态 |
|---|---|---|
| Fastify API | HTTP 接口、输入校验、源码提交、发现任务、档案、统计和导出 | 核心接口已实现；尚无身份认证 |
| PostgreSQL | 链、合约、部署记录、源码版本、任务、漏洞和证据 | 连接池及版本化迁移已实现 |
| Redis / BullMQ | 扫描和历史发现异步任务、重试 | 已接入 |
| 扫描 Worker | 领取源码扫描任务、调用扫描服务、保存结果 | 已实现 |
| 历史发现 Worker | 按指定区块范围识别顶层及 trace 内部部署 | 已实现；模拟 RPC 端到端测试通过 |
| 实时监控进程 | 持续追踪最新区块、确认数和链重组 | CI 已验证；模拟 RPC 端到端测试通过 |
| 源码采集 Worker | 领取数据库 outbox 任务，识别代理关系并按限速策略获取已验证源码 | 已实现；只读识别 EIP-1967、Beacon、Minimal Proxy，并跟踪实现合约 |
| Python 扫描服务 | 按标准/深度 profile 协调多个分析引擎 | Slither、Wake 已接入；Mythril 作为可选深度引擎 |
| Slither Runner | 隔离运行 Slither | 已实现并通过真实容器测试 |
| Wake Runner | 隔离运行 Wake | 已实现并通过真实容器检测及扫描入库测试 |
| Mythril Runner | 对指定源码入口执行符号执行 | 独立可选容器；仅 deep profile 调用，默认关闭 |
| 自定义规则执行器 | 基于 Solidity AST 匹配声明式规则 | 在 Slither Runner 内隔离执行，支持 member_access 和 function_call |
| 管理后台 | 合约、漏洞、任务和规则管理界面 | 尚未实现 |
| 披露管理 | 联系人验证、审批、通知和审计 | 尚未实现 |

## 当前数据流

1. 历史发现 Worker 按用户指定的区块范围回溯；实时监控进程持续追踪配置的链。
2. 两类发现流程都在同一数据库事务中写入合约档案、部署记录和源码采集 outbox，避免部署记录保存成功但源码任务丢失。
3. 源码采集 Worker 使用 PostgreSQL `FOR UPDATE SKIP LOCKED` 领取 outbox 任务，先通过只读 RPC 检测 EIP-1967、Beacon 和 Minimal Proxy，将实现合约关系写入数据库，并为实现合约创建源码采集任务。自动批量查询只调用配置的 Etherscan API V2，并按请求间隔限速；没有 API Key 时将状态标记为 `not_configured`。Sourcify API v2 只用于单合约按需查询，不用于批量遍历。
4. 成功获取并校验源码后，Worker 保存源码版本和来源信息，创建扫描任务并提交到扫描队列。
5. 扫描 Worker 调用 Python 扫描服务；standard profile 调用 Slither 和 Wake，deep profile 追加 Mythril 符号执行。
6. Worker 将引擎执行结果、漏洞、证据和任务状态写入 PostgreSQL。
7. API 提供合约档案、漏洞统计和 XLSX 导出。

## 设计约束

- 不得把多个引擎的相似告警直接当成多个独立漏洞。
- 保留引擎原始输出，确保结果可追溯。
- 未验证源码必须明确标记，不得声称已完成源码级分析。
- trace 接口是否可用取决于 RPC 供应商；不可用时明确标记内部创建发现能力受限。
- 历史回溯与实时监听游标分离。
- 自动源码采集对 Etherscan 请求限速；Sourcify 不用于批量地址遍历。
- 分析工具必须限制执行时间、内存、文件、进程和网络。
- Runner 不挂载 Docker Socket，不接收或执行用户提供的 Python 插件。
- 小型 VPS 上应控制并发，避免扫描任务影响数据库和 API。
- 当前 API 尚无身份认证，不应直接暴露到公网。
