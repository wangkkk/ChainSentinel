# Configuration

Copy `.env.example` to `.env`. Never commit real credentials or RPC API keys.

| Variable | Default | Purpose |
|---|---|---|
| NODE_ENV | development | Runtime mode |
| API_HOST | 0.0.0.0 | API bind address |
| API_PORT | 3000 | API port |
| POSTGRES_PASSWORD | change-me | Local PostgreSQL password (change before deployment) |
| DATABASE_URL | local Compose URL | PostgreSQL connection string |
| REDIS_URL | redis://redis:6379 | Redis connection |
| SCANNER_URL | http://scanner:8000 | Scanner service base URL |
| SCAN_QUEUE_NAME | contract-scans | BullMQ queue name |
| SCAN_WORKER_CONCURRENCY | 1 | Planned worker concurrency |
| ETHEREUM_RPC_URL | empty | Ethereum RPC endpoint |
| BSC_RPC_URL | empty | BNB Chain RPC endpoint |
| BASE_RPC_URL | empty | Base RPC endpoint |
| ETHERSCAN_API_KEY | empty | Explorer API key |

RPC and explorer credentials are not required by the current scaffold. Chain ingestion and source collection are not enabled yet.
