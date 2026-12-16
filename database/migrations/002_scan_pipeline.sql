ALTER TABLE scan_tasks
  DROP CONSTRAINT IF EXISTS scan_tasks_status_check;

ALTER TABLE scan_tasks
  ADD CONSTRAINT scan_tasks_status_check
  CHECK (status IN ('queued','running','completed','failed','cancelled','blocked'));

ALTER TABLE scan_tasks
  ADD COLUMN IF NOT EXISTS contract_version_id BIGINT
  REFERENCES contract_versions(id);

CREATE UNIQUE INDEX IF NOT EXISTS contract_versions_contract_source_uidx
  ON contract_versions(contract_id, source_hash)
  WHERE source_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS scan_tasks_status_created_idx
  ON scan_tasks(status, created_at DESC);

CREATE INDEX IF NOT EXISTS scan_results_task_created_idx
  ON scan_results(task_id, created_at DESC);
