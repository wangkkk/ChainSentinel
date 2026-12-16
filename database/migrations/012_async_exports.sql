CREATE TABLE IF NOT EXISTS export_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  chain_id BIGINT,
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','expired')),
  file_size BIGINT,
  error TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS export_jobs_owner_created_idx ON export_jobs(requested_by,created_at DESC);
CREATE INDEX IF NOT EXISTS export_jobs_expiry_idx ON export_jobs(expires_at) WHERE status='completed';
