ALTER TABLE contracts
  ADD COLUMN IF NOT EXISTS source_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS source_checked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS source_error TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='contracts_source_status_check') THEN
    ALTER TABLE contracts ADD CONSTRAINT contracts_source_status_check
      CHECK (source_status IN ('pending','fetching','verified','not_found','not_configured','failed'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS source_fetch_jobs (
  id BIGSERIAL PRIMARY KEY,
  contract_id BIGINT NOT NULL UNIQUE REFERENCES contracts(id) ON DELETE CASCADE,
  chain_id BIGINT NOT NULL REFERENCES chains(chain_id),
  address CHAR(42) NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','completed','failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS source_fetch_jobs_queue_idx
  ON source_fetch_jobs(status,next_attempt_at,id);
