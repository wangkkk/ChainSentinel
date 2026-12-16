CREATE TABLE IF NOT EXISTS discovery_jobs (
  id UUID PRIMARY KEY,
  chain_id BIGINT NOT NULL REFERENCES chains(chain_id),
  start_block BIGINT NOT NULL CHECK (start_block >= 0),
  end_block BIGINT CHECK (end_block IS NULL OR end_block >= start_block),
  next_block BIGINT NOT NULL CHECK (next_block >= 0),
  chunk_size INTEGER NOT NULL DEFAULT 100 CHECK (chunk_size BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','paused','completed','failed','cancelled')),
  trace_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (trace_status IN ('unknown','supported','unsupported','partial')),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS discovery_jobs_chain_status_idx
  ON discovery_jobs(chain_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS chain_cursors (
  chain_id BIGINT PRIMARY KEY REFERENCES chains(chain_id),
  last_scanned_block BIGINT NOT NULL DEFAULT 0 CHECK (last_scanned_block >= 0),
  last_scanned_hash CHAR(66),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contract_deployments (
  id BIGSERIAL PRIMARY KEY,
  contract_id BIGINT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  chain_id BIGINT NOT NULL REFERENCES chains(chain_id),
  address CHAR(42) NOT NULL,
  creator_address CHAR(42),
  transaction_hash CHAR(66) NOT NULL,
  block_number BIGINT NOT NULL,
  transaction_index INTEGER NOT NULL DEFAULT 0,
  creation_method TEXT NOT NULL
    CHECK (creation_method IN ('create','create2','internal-create','internal-create2','unknown')),
  runtime_code_hash CHAR(64),
  discovered_by TEXT NOT NULL DEFAULT 'block-scan',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(chain_id, address, transaction_hash)
);

CREATE INDEX IF NOT EXISTS contract_deployments_chain_block_idx
  ON contract_deployments(chain_id, block_number DESC);

CREATE INDEX IF NOT EXISTS contract_deployments_creator_idx
  ON contract_deployments(chain_id, creator_address);
