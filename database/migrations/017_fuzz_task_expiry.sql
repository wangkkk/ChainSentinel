ALTER TABLE fuzz_tasks ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days');
CREATE INDEX IF NOT EXISTS fuzz_tasks_expiry_idx ON fuzz_tasks(expires_at);
