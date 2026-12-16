# API reference

Base URL: `http://localhost:3000`

## Health

`GET /health`

Returns API status and Redis connectivity. A degraded dependency returns HTTP 503.

## Supported chains

`GET /api/v1/chains`

Returns the initial chain catalogue. Entries are metadata only; chain ingestion is not enabled yet.

## Submit a scan task

`POST /api/v1/scans`

Request:

```json
{
  "chain": "base",
  "address": "0x0000000000000000000000000000000000000000",
  "reason": "manual"
}
```

- `chain`: `ethereum`, `bsc`, or `base`
- `address`: 20-byte EVM address
- `reason`: `manual`, `deployment`, or `rescan` (defaults to `manual`)

Returns HTTP 202 with a queue task ID. This endpoint currently enqueues work, but no scanner consumer is connected yet. An accepted task is not a completed scan.
