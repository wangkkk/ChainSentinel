# 配置说明

将 `.env.example` 复制为 `.env`。不要把真实凭据或 RPC API Key 提交到 Git。生产环境必须设置 `NODE_ENV=production` 和至少 32 个字符的随机 `API_ACCESS_TOKEN`；开发环境留空时不启用认证。

| 配置项 | 默认值 | 用途 |
|---|---|---|
| NODE_ENV | development | 运行环境 |
| API_HOST | 0.0.0.0 | API 监听地址 |
| API_PORT | 3000 | API 端口 |
| API_ACCESS_TOKEN | 空 | 服务级 Bearer Token；生产环境必须设置至少 32 个字符的随机密钥 |
| POSTGRES_PASSWORD | change-me | 本地 PostgreSQL 密码，部署前必须修改 |
| DATABASE_URL | 本地 PostgreSQL 地址 | PostgreSQL 连接字符串 |
| REDIS_URL | redis://redis:6379 | Redis 连接地址 |
| SCANNER_URL | http://scanner:8000 | 扫描服务地址 |
| SCAN_QUEUE_NAME | contract-scans | BullMQ 队列名称 |
| SCAN_WORKER_CONCURRENCY | 1 | 扫描 Worker 并发数，允许 1–8 |
| DISCOVERY_QUEUE_NAME | contract-discovery | 历史发现队列名称 |
| DISCOVERY_WORKER_CONCURRENCY | 1 | 历史发现 Worker 并发数，允许 1–4 |
| DISCOVERY_BLOCK_DELAY_MS | 100 | 历史发现相邻区块间的等待时间，单位毫秒 |
| LIVE_MONITOR_ENABLED | true | 是否启用持续区块监控 |
| LIVE_MONITOR_POLL_INTERVAL_MS | 15000 | 实时监控轮询间隔，允许 3–300 秒 |
| LIVE_MONITOR_CONFIRMATIONS | 12 | 处理前等待的区块确认数 |
| LIVE_MONITOR_MAX_BLOCKS_PER_POLL | 20 | 每轮每条链最多处理的区块数 |
| ETHEREUM_RPC_URL | 空 | Ethereum RPC 地址 |
| BSC_RPC_URL | 空 | BNB Chain RPC 地址 |
| BASE_RPC_URL | 空 | Base RPC 地址（兼容单节点配置） |
| POLYGON_RPC_URL / ARBITRUM_RPC_URL / OPTIMISM_RPC_URL / AVALANCHE_RPC_URL | 空 | Polygon PoS、Arbitrum One、OP Mainnet、Avalanche C-Chain RPC 地址 |
| *_RPC_URLS | 空 | 对应链的逗号分隔备用 RPC 节点列表；主节点优先 |
| ETHEREUM_RPC_URLS / BSC_RPC_URLS / BASE_RPC_URLS / POLYGON_RPC_URLS / ARBITRUM_RPC_URLS / OPTIMISM_RPC_URLS / AVALANCHE_RPC_URLS | 空 | 逗号分隔的 RPC 节点列表；按顺序轮询并在 429、5xx、超时或链 ID 不匹配时切换 |
| RPC_MIN_INTERVAL_MS | 100 | 每个 RPC 节点的最小请求间隔，按节点独立限速 |
| RPC_FAILOVER_COOLDOWN_MS | 30000 | RPC 节点失败后的最大退避基准；连续失败采用指数退避，错误节点暂时熔断 |
| ALERTS_ENABLED | false | 是否自动向运维人员发送新漏洞告警 |
| ALERT_EMAIL_TO | 空 | 运维告警邮箱，多个地址用逗号或分号分隔 |
| ALERT_TELEGRAM_CHAT_ID | 空 | 运维告警 Telegram Chat ID |
| ALERT_MIN_SEVERITY | high | 自动告警最低严重级别：critical/high/medium/low |
| SOURCIFY_API_BASE_URL | https://sourcify.dev/server | Sourcify API v2 地址 |
| ETHERSCAN_API_BASE_URL | https://api.etherscan.io/v2/api | Etherscan API V2 地址 |
| ETHERSCAN_API_KEY | 空 | Etherscan API Key；自动批量源码采集需要配置 |
| SOURCE_FETCH_DELAY_MS | 1200 | 自动源码采集请求间隔，单位毫秒 |
| SOURCE_FETCH_MAX_ATTEMPTS | 5 | 源码采集最大重试次数 |
| SOURCE_FETCH_RETRY_DELAY_SECONDS | 30 | 源码采集失败后的重试间隔 |
| SLITHER_TIMEOUT_SECONDS | 120 | Slither 单次执行超时秒数 |
| WAKE_TIMEOUT_SECONDS | 120 | Wake 单次执行超时秒数 |
| MYTHRIL_RUNNER_URL | 空 | 可选 Mythril Runner 地址；留空时 deep profile 会阻塞 |
| MYTHRIL_RUNNER_TIMEOUT_SECONDS | 220 | Scanner 等待 Mythril Runner 的超时秒数 |
| MYTHRIL_TIMEOUT_SECONDS | 180 | Mythril 单次符号执行超时秒数 |

Compose 会根据 `POSTGRES_PASSWORD` 生成 API 和 Worker 使用的数据库连接字符串，避免密码不一致。Web 管理后台通过 HttpOnly 用户会话 Cookie 和服务端代理调用 API；服务级 Token 不注入 Web 容器，也不会暴露给浏览器。默认地址为 `http://localhost:3001`。在 Compose 外运行服务时，需要将 `DATABASE_URL` 和 `REDIS_URL` 设置为当前进程可访问的地址。

所有 Runner 统一预装 Solidity 0.4.26、0.5.17、0.6.12、0.7.6、0.8.0、0.8.17、0.8.20、0.8.24、0.8.26、0.8.28、0.8.29、0.8.30；Wake 按 `--target-version` 选择，Slither/Mythril/Foundry/Echidna 按各自的请求或子进程环境选择。源码编译版本必须与预装版本匹配，否则任务会明确阻塞，不会用错误版本强行编译。系统内置支持 Ethereum、BNB Chain、Base、Polygon PoS、Arbitrum One、OP Mainnet、Avalanche C-Chain 七条 EVM 网络。配置对应 RPC 后，历史发现 API 可执行指定区块范围；实时监控进程从当前安全区块初始化并持续追踪后续区块。首次启用不会自动从创世区块回溯，历史扫描需单独创建发现任务。

- `LIVE_MONITOR_ENABLED=false` 可关闭实时监控。
- Mythril 默认不启动。配置 `MYTHRIL_RUNNER_URL=http://mythril-runner:8012` 后，使用 `docker compose --profile mythril up -d` 启动可选服务。Mythril Runner 的内存上限为 4 GiB，资源不足时不要与高并发扫描同时运行。
- 只有配置了对应链 RPC 的链才会启动监控；RPC 必须支持 HTTP/HTTPS JSON-RPC。多节点配置优先使用 RPC_URLS，旧的单节点 RPC_URL 仍兼容。自动批量源码采集仅使用 Etherscan API V2，按请求间隔限速；未配置 API Key 时标记为 not_configured。Sourcify API v2 仅用于单合约按需查询，不用于遍历大量地址。
