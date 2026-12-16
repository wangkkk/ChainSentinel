ALTER TABLE vulnerabilities
  ADD COLUMN IF NOT EXISTS contract_version_id BIGINT REFERENCES contract_versions(id),
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'other:unknown',
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS source_path TEXT,
  ADD COLUMN IF NOT EXISTS source_line INTEGER;

ALTER TABLE vulnerability_evidence
  ADD COLUMN IF NOT EXISTS rule_id TEXT,
  ADD COLUMN IF NOT EXISTS end_line INTEGER,
  ADD COLUMN IF NOT EXISTS column_number INTEGER,
  ADD COLUMN IF NOT EXISTS raw_finding JSONB;

CREATE INDEX IF NOT EXISTS vulnerabilities_contract_version_idx
  ON vulnerabilities(contract_version_id, last_detected_at DESC);
CREATE INDEX IF NOT EXISTS vulnerabilities_category_severity_idx
  ON vulnerabilities(category, severity);
CREATE INDEX IF NOT EXISTS vulnerability_evidence_result_idx
  ON vulnerability_evidence(scan_result_id);

CREATE UNIQUE INDEX IF NOT EXISTS vulnerability_evidence_identity_uidx
  ON vulnerability_evidence(
    vulnerability_id, scan_result_id,
    COALESCE(rule_id, ''), COALESCE(file_path, ''), COALESCE(line_number, 0)
  );
