CREATE TABLE IF NOT EXISTS chains (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  chain_id BIGINT NOT NULL UNIQUE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO chains (id, name, chain_id) VALUES
  ('ethereum','Ethereum',1),('bsc','BNB Smart Chain',56),('base','Base',8453)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS contracts (
  id BIGSERIAL PRIMARY KEY,
  chain_id BIGINT NOT NULL REFERENCES chains(chain_id),
  address CHAR(42) NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (chain_id,address)
);

CREATE TABLE IF NOT EXISTS contract_versions (
  id BIGSERIAL PRIMARY KEY,
  contract_id BIGINT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  source_hash CHAR(64),
  bytecode_hash CHAR(64),
  compiler_version TEXT,
  source_bundle JSONB,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scan_tasks (
  id UUID PRIMARY KEY,
  contract_id BIGINT NOT NULL REFERENCES contracts(id),
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled')),
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  error TEXT
);

CREATE TABLE IF NOT EXISTS scan_results (
  id BIGSERIAL PRIMARY KEY,
  task_id UUID NOT NULL REFERENCES scan_tasks(id) ON DELETE CASCADE,
  engine TEXT NOT NULL,
  engine_version TEXT,
  status TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  raw_output JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vulnerabilities (
  id BIGSERIAL PRIMARY KEY,
  contract_id BIGINT NOT NULL REFERENCES contracts(id),
  fingerprint CHAR(64) NOT NULL,
  title TEXT NOT NULL,
  severity TEXT NOT NULL,
  confidence TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'needs_review',
  first_detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (contract_id,fingerprint)
);

CREATE TABLE IF NOT EXISTS vulnerability_evidence (
  id BIGSERIAL PRIMARY KEY,
  vulnerability_id BIGINT NOT NULL REFERENCES vulnerabilities(id) ON DELETE CASCADE,
  scan_result_id BIGINT NOT NULL REFERENCES scan_results(id) ON DELETE CASCADE,
  file_path TEXT,
  line_number INTEGER,
  evidence TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  vulnerability_id BIGINT REFERENCES vulnerabilities(id),
  channel TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_review',
  recipient TEXT,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ
);
