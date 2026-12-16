ALTER TABLE chain_cursors
  ADD COLUMN IF NOT EXISTS trace_status TEXT NOT NULL DEFAULT 'unknown';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chain_cursors_trace_status_check'
  ) THEN
    ALTER TABLE chain_cursors
      ADD CONSTRAINT chain_cursors_trace_status_check
      CHECK (trace_status IN ('unknown','supported','unsupported','partial'));
  END IF;
END $$;

ALTER TABLE contract_deployments
  ADD COLUMN IF NOT EXISTS block_hash CHAR(66),
  ADD COLUMN IF NOT EXISTS is_canonical BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS contract_deployments_canonical_idx
  ON contract_deployments(chain_id, is_canonical, block_number DESC);
