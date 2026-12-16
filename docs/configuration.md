# 配置说明

将 `.env.example` 复制为 `.env`。不要把真实凭据或 RPC API Key 提交到 Git。

| 配置项 | 默认值 | 用途 |
|---|---|---|
| NODE_ENV | development | 运行环境 |
| API_HOST | 0.0.0.0 | API 监听地址 |
| API_PORT | 3000 | API 端口 |
| POSTGRES_PASSWORD | change-me | 本地 PostgreSQL 密码，部署前必须修改 |
| DATABASE_URL | 本地 PostgreSQL 地址 | PostgreSQL 连接字符串 |
| REDIS_URL | redis://redis:6379 | Redis 连接地址 |
| SCANNER_URL | http://scanner:8000 | 扫描服务地址 |
| SCAN_QUEUE_NAME | contract-scans | BullMQ 队列名称 |
| SCAN_WORKER_CONCURRENCY | 1 | Worker 并发数，允许 1–8 |
| ETHEREUM_RPC_URL | 空 | Ethereum RPC 地址 |
| BSC_RPC_URL | 空 | BNB Chain RPC 地址 |
| BASE_RPC_URL | 空 | Base RPC 地址 |
| ETHERSCAN_API_KEY | 空 | 区块浏览器 API Key |
| SLITHER_TIMEOUT_SECONDS | 120 | Slither 单次执行超时秒数 |

Compose 会根据 `POSTGRES_PASSWORD` 生成 API 和 Worker 使用的数据库连接字符串，避免密码不一致。在 Compose 外运行服务时，需要将 `DATABASE_URL` 和 `REDIS_URL` 设置为当前进程可访问的地址。

Runner 当前仅预装 Solidity 0.8.30。源码提交中的编译器版本必须与预装版本匹配，否则任务会被阻塞。RPC 和浏览器密钥目前还不会触发自动链监听或源码采集，这些功能尚未实现。
