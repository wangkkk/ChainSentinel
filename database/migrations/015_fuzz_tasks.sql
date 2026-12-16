CREATE TABLE IF NOT EXISTS fuzz_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  chain TEXT NOT NULL CHECK (chain IN ('ethereum','bsc','base')),
  address CHAR(42) NOT NULL,
  contract_name TEXT NOT NULL,
  request JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','blocked')),
  results JSONB,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days')
);
CREATE INDEX IF NOT EXISTS fuzz_tasks_owner_created_idx ON fuzz_tasks(requested_by,created_at DESC);
CREATE INDEX IF NOT EXISTS fuzz_tasks_status_created_idx ON fuzz_tasks(status,created_at);

CREATE INDEX IF NOT EXISTS fuzz_tasks_expiry_idx ON fuzz_tasks(expires_at);
