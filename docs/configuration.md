# Configuration

Copy `.env.example` to `.env`. Never commit real credentials or RPC API keys.

| Variable | Default | Purpose |
|---|---|---|
| NODE_ENV | development | Runtime mode |
| API_HOST | 0.0.0.0 | API bind address |
| API_PORT | 3000 | API port |
| POSTGRES_PASSWORD | change-me | Local PostgreSQL password; change before deployment |
| DATABASE_URL | local PostgreSQL URL | PostgreSQL connection string |
| REDIS_URL | redis://redis:6379 | Redis connection |
| SCANNER_URL | http://scanner:8000 | Scanner service base URL |
| SCAN_QUEUE_NAME | contract-scans | BullMQ queue name |
| SCAN_WORKER_CONCURRENCY | 1 | Worker concurrency, currently limited to 1–8 |
| ETHEREUM_RPC_URL | empty | Ethereum RPC endpoint |
| BSC_RPC_URL | empty | BNB Chain RPC endpoint |
| BASE_RPC_URL | empty | Base RPC endpoint |
| ETHERSCAN_API_KEY | empty | Explorer API key |

Compose derives the API and worker database connection string from `POSTGRES_PASSWORD`, so the credentials stay aligned. When running services outside Compose, set `DATABASE_URL` and `REDIS_URL` to addresses reachable from that process.

RPC and explorer credentials are not required by the current pipeline. Chain ingestion and automated source collection are not enabled yet.
