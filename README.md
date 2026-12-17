# ChainSentinel

**ChainSentinel** 是一个面向 EVM 智能合约的安全监控平台，目标是主动发现链上合约、获取已验证源码、执行多引擎安全分析、归并漏洞结果，并管理负责任的漏洞披露流程。

> **项目状态：早期开发阶段。** 已具备手动源码扫描、Slither/Wake 双引擎分析、历史区块回溯、持续区块监控、已验证源码采集、代理实现与 Diamond facet 识别、合约档案、漏洞统计和 XLSX 导出。模拟 RPC 端到端测试覆盖历史发现、持续追块、源码 outbox 和 Minimal Proxy 实现地址跟踪。Mythril 已加入可选深度分析 Runner，自定义 AST 规则已接入；多用户登录、RBAC、登录防爆破、TOTP MFA、邮箱验证、邮件/Telegram 手动通知、可选内部漏洞告警和异步 XLSX 导出已接入，正在进行 CI 与 Docker Compose 端到端验证；Foundry/Echidna 模糊测试已接入，生产部署与灾备脚本已加入，仍待 CI、OCI 实机和恢复演练验证。具体状态以[功能进度](docs/feature-status.md)为准。

## 项目目标

- 监控 Ethereum、BNB Smart Chain、Base、Polygon PoS、Arbitrum One、OP Mainnet 和 Avalanche C-Chain。
- 发现合约部署，跟踪合约及代理实现合约的变化，并支持多 RPC 节点故障切换。
- 从支持的区块浏览器和源码验证平台获取已验证源码。
- 通过统一适配接口调用多个安全分析引擎。
- 对不同引擎的告警进行关联和去重，而不是简单累加；按严重级别与置信度生成启发式风险优先级分，并支持误报复核和处理历史。
- 保留可核查的漏洞证据、扫描来源和合约历史档案。
- 未经人工审核，不自动发送漏洞披露通知。

## 当前架构

```text
历史区块发现 ─┐   实时区块监控 ─┐
              ▼                ▼
         Fastify API ───── PostgreSQL
              │                │
              ▼                ▼
          BullMQ / Redis   源码采集 outbox
              │                │
              ▼                ▼
         扫描 Worker       Source Worker
              │          ┌─────┴─────┐
              │          ▼           ▼
              │      代理识别     Etherscan API
              │          │
              ▼          ▼
         Python 扫描服务 ◄── 已验证源码
              │
      ┌──────────┼───────────────┐
      ▼          ▼               ▼
   Slither     Wake         Mythril（可选）
   Runner      Runner           Runner
      └──────────┼───────────────┘
                 ▼
          漏洞归一化与证据
                 │
      合约档案 / 统计 / XLSX Export Worker

Foundry / Echidna 深度测试通过独立 Fuzz Worker 和 Fuzz Runner 执行，不与静态分析容器共享运行环境。
```

Slither、Wake 和 Mythril 在独立容器中运行，不挂载 Docker Socket，并设置 CPU、内存、进程数和执行时间限制。各引擎的 Solidity 编译器支持范围并不完全相同：Wake 5.0.0 从 Solidity 0.6.2 起支持，因此 Wake Runner 预装并验证 0.6.12、0.7.6、0.8.0、0.8.17、0.8.20、0.8.24、0.8.26、0.8.28、0.8.29、0.8.30；Slither、Mythril 和 Foundry/Echidna 使用各自声明的版本矩阵。Runner 不会用不匹配的编译器冒充成功，具体范围以各引擎健康接口和 CI 为准。

## 当前功能

- 手动提交 Solidity 源码并通过 BullMQ 执行扫描。
- Slither 0.11.6 与 Wake 5.0.0 双引擎静态分析；可选 Mythril 0.24.8 深度符号执行（deep profile）。
- Slither 检测基准集覆盖 9 类漏洞并包含 safe baseline。
- 声明式 AST 自定义规则，支持成员访问、函数调用、函数可见性和 modifier 使用六种匹配器，可在扫描前试跑并保存历史。
- 漏洞标准化、跨引擎指纹去重、证据和原始结果持久化；提供非 CVSS 的内部风险优先级分、误报标记、接受风险、修复状态和复核审计历史。
- Ethereum、BNB Chain、Base、Polygon PoS、Arbitrum One、OP Mainnet、Avalanche C-Chain 七条 EVM 网络的历史合约发现任务和持续区块监控。
- 顶层 CREATE、trace_block 和 Geth callTracer 内部创建发现；trace 不可用时明确标记降级。
- 新发现合约自动写入源码采集 outbox；配置 Etherscan API Key 后按限速策略获取已验证源码并创建扫描任务。
- 按需通过 Sourcify API v2 查询单个合约，不批量遍历其接口。
- EIP-1967、Beacon、EIP-1167 Minimal Proxy 和 EIP-2535 Diamond 识别；Diamond 会解析 facet 地址与函数选择器，将每个 facet 关联到代理并加入源码采集。
- 合约档案、部署记录、扫描历史、全局漏洞列表、漏洞统计 API。
- Next.js 管理后台：总览、合约档案、漏洞列表、扫描任务、历史发现任务和自定义规则页面。
- 多工作表 XLSX 导出：支持同步小型导出和 BullMQ 异步大型导出，含任务状态、权限控制、下载与过期清理；工作表行数有明确上限。
- 新漏洞内部告警：仅对新插入的漏洞按严重级别向环境配置的运维邮箱/Telegram 发送告警，默认关闭，不向外部项目披露。
- Foundry 单元测试与 Echidna 属性模糊测试：通过独立容器运行用户提供的 Solidity Harness，关闭 FFI 和外网访问，并限制 CPU、内存、进程数和执行时间。
- 多用户登录与角色权限：管理员、分析员、只读用户；支持会话管理、密码修改、用户停用和操作审计。

历史回溯和实时监听是两个独立流程：实时监听从当前安全区块初始化并持续追踪，历史回溯由用户指定范围。真实 RPC 节点的 trace 能力取决于供应商配置；CI 使用模拟 JSON-RPC 验证历史发现、持续追块、源码 outbox 和代理关系，主网只读 smoke test 目前验证链 ID 和区块高度，不代表已验证所有主网内部创建场景。自动批量源码采集需要 Etherscan API Key。

## 技术栈

- TypeScript、Node.js 22、pnpm Workspace
- Fastify、BullMQ、Redis
- PostgreSQL
- Python、FastAPI
- Slither、Wake、Mythril
- Docker Compose

## 快速启动

需要 Docker Engine 和 Docker Compose 插件。本地开发还需要 Node.js 22+、pnpm 9+。

1. 复制 `.env.example` 为 `.env`。
2. 修改 `.env` 中的 `POSTGRES_PASSWORD`。首次部署建议同时设置 `BOOTSTRAP_ADMIN_EMAIL` 和 `BOOTSTRAP_ADMIN_PASSWORD` 创建初始管理员；生产环境还必须设置至少 32 个字符的 `API_ACCESS_TOKEN`。
3. 配置需要使用的链 RPC，例如 `ETHEREUM_RPC_URL`、`BSC_RPC_URL`、`BASE_RPC_URL`。未配置 RPC 时，历史发现 API 会返回 503。
4. 启动服务：

   ```bash
   docker compose -f deploy/docker-compose.yml up --build
   ```

5. 检查 API：`http://localhost:3000/health`。
6. 打开管理后台：`http://localhost:3001`。

Mythril 默认关闭。如需深度分析，在 `.env` 中设置 `MYTHRIL_RUNNER_URL=http://mythril-runner:8012`，再运行 `docker compose -f deploy/docker-compose.yml --profile mythril up -d`。提交扫描任务时将 `analysisProfile` 设置为 `deep`。

常用接口：

- `POST /api/v1/scans`：提交源码扫描任务。
- `GET /api/v1/scans/{taskId}`：查询扫描任务。
- `POST /api/v1/discovery/jobs`：创建历史区块发现任务。
- `POST /api/v1/contracts/{chainId}/{address}/source-scan`：按需获取已验证源码并扫描。
- `GET /api/v1/discovery/jobs/{jobId}`：查询发现任务进度。
- `GET /api/v1/contracts`：分页查询合约档案。
- `GET /api/v1/contracts/{chainId}/{address}`：查询合约详情。
- `GET /api/v1/stats`：查询统计数据。
- `GET /api/v1/findings`：按链、严重程度、风险级别和复核状态查询漏洞。
- `PATCH /api/v1/findings/{findingId}/triage`：更新漏洞复核状态并保留处理历史。
- `GET /api/v1/exports/contracts.xlsx`：导出 Excel 工作簿。

详细请求格式和限制见[API 文档](docs/api.md)。生产环境必须配置至少 32 个字符的 `API_ACCESS_TOKEN`，作为管理员级运维凭据。普通用户通过管理后台登录，使用数据库会话和角色权限；服务级 Token 不会注入 Web 容器，也不会下发到浏览器。

## 文档

- [Codex 开发交接文档（已完成内容、待开发事项和当前 CI 状态）](docs/CODEX_HANDOFF.md)

- [系统架构](docs/architecture.md)
- [开发环境搭建](docs/development.md)
- [配置说明](docs/configuration.md)
- [数据库设计](docs/database.md)
- [扫描流程](docs/scanning.md)
- [链上合约发现](docs/chain-discovery.md)
- [API 接口](docs/api.md)
- [安全原则与负责任披露](docs/security.md)
- [功能进度与路线图](docs/feature-status.md)\n- [开发 TODO 与延期事项](TODO.md)
- [Oracle Cloud 部署与灾备](deploy/oracle-cloud/README.md)
- [更新日志](CHANGELOG.md)

## 开发约定

- `main` 是稳定分支。
- 新功能先在 `develop` 分支开发和验证。
- 每次重要功能变更都要同步更新中文文档和功能进度。
- 只有实现和验证均达到要求，才能标记为已完成。

## 安全原则

ChainSentinel 用于防御性监控和负责任披露。不得利用本项目攻击公开合约、转移资产、干扰服务或测试未经授权的系统。所有提交源码均视为不可信输入。分析工具必须运行在隔离且有资源限制的执行环境中。对外漏洞披露必须经过人工审核；内部运维告警需由部署者显式开启并配置内部收件渠道。

## 许可证

项目尚未选择开源许可证。在仓库正式添加许可证之前，默认保留所有权利。
