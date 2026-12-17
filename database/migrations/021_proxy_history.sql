CREATE TABLE IF NOT EXISTS contract_proxy_history (
  id BIGSERIAL PRIMARY KEY,
  chain_id BIGINT NOT NULL REFERENCES chains(chain_id),
  proxy_contract_id BIGINT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  proxy_address CHAR(42) NOT NULL,
  proxy_type TEXT NOT NULL CHECK (proxy_type IN ('eip1967','beacon','minimal-proxy','diamond')),
  snapshot_hash CHAR(64) NOT NULL,
  implementation_address CHAR(42),
  beacon_address CHAR(42),
  facets JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_complete BOOLEAN NOT NULL DEFAULT TRUE,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS contract_proxy_history_latest_idx
  ON contract_proxy_history(proxy_contract_id,id DESC);
CREATE INDEX IF NOT EXISTS contract_proxy_history_chain_idx
  ON contract_proxy_history(chain_id,proxy_address,observed_at DESC);
