# API reference

Base URL: `http://localhost:3000`

## Health

`GET /health`

Returns API status and Redis/PostgreSQL connectivity. A degraded dependency returns HTTP 503.

## Supported chains

`GET /api/v1/chains`

Returns the initial chain catalogue. Entries are metadata only; chain ingestion is not enabled yet.

## Submit a scan task

`POST /api/v1/scans`

The caller must provide source code explicitly. Explorer-based source acquisition is not implemented. A submitted bundle is stored as operator-provided source and is not marked as explorer-verified.

Request:

```json
{
  "chain": "base",
  "address": "0x0000000000000000000000000000000000000000",
  "reason": "manual",
  "compilerVersion": "0.8.24",
  "files": [
    {
      "path": "src/Example.sol",
      "content": "pragma solidity ^0.8.24; contract Example {}"
    }
  ]
}
```

- `chain`: `ethereum`, `bsc`, or `base`
- `address`: 20-byte EVM address
- `reason`: `manual`, `deployment`, or `rescan` (defaults to `manual`)
- `compilerVersion`: optional compiler version string
- `files`: 1–100 relative source paths and UTF-8 contents; total bundle limit is 2 MiB

Absolute paths, dot-segments, duplicate paths, oversized files, and unknown fields are rejected.

Returns HTTP 202 after the contract, source version, and scan task have been persisted and the BullMQ job has been accepted:

```json
{
  "data": {
    "taskId": "00000000-0000-4000-8000-000000000000",
    "state": "queued",
    "chain": "base",
    "address": "0x0000000000000000000000000000000000000000"
  }
}
```

## Get scan task status

`GET /api/v1/scans/{taskId}`

Returns the persisted task status and timestamps. Status values are:

- `queued`: persisted and waiting for a worker
- `running`: worker has claimed the task
- `completed`: scanner returned completed engine results
- `blocked`: source was accepted, but safe engine execution is unavailable or prerequisites are missing
- `failed`: an infrastructure or processing error occurred
- `cancelled`: reserved for future cancellation support

A queued response is not evidence that a scan completed. In the current milestone, the scanner deliberately returns `not_implemented`, so valid tasks will end in `blocked` until the isolated runner is available.

## Get normalized findings

`GET /api/v1/scans/{taskId}/findings`

Returns normalized vulnerabilities detected by the task, ordered by severity, with evidence grouped from the engine runs belonging to that task. Each evidence item retains its engine, engine version, rule ID, source location, snippet, and raw finding when supplied.

Findings are deduplicated across engines using a fingerprint derived from chain, contract address, source hash, canonical vulnerability category, normalized source path, and source line. Engine-specific rule IDs are stored as evidence provenance and do not define vulnerability identity.

This endpoint returns an empty array until an engine actually reports findings. The current scanner still does not execute Slither or Aderyn, so adding this persistence layer does not mean real vulnerability scanning is available.
