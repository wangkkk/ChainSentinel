CREATE TABLE IF NOT EXISTS custom_rules (
  rule_key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('critical','high','medium','low','informational')),
  confidence TEXT NOT NULL CHECK (confidence IN ('high','medium','low')),
  definition JSONB NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS custom_rules_enabled_idx
  ON custom_rules(enabled,rule_key);

CREATE TABLE IF NOT EXISTS custom_rule_test_runs (
  id BIGSERIAL PRIMARY KEY,
  rule_key TEXT NOT NULL REFERENCES custom_rules(rule_key) ON DELETE CASCADE,
  source_hash CHAR(64),
  status TEXT NOT NULL CHECK (status IN ('completed','failed','blocked')),
  matched_count INTEGER NOT NULL DEFAULT 0 CHECK (matched_count >= 0),
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS custom_rule_test_runs_recent_idx
  ON custom_rule_test_runs(rule_key,created_at DESC);
