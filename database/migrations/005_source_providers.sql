ALTER TABLE contract_versions
  ADD COLUMN IF NOT EXISTS source_provider TEXT;

CREATE INDEX IF NOT EXISTS contract_versions_provider_idx
  ON contract_versions(source_provider, captured_at DESC);
