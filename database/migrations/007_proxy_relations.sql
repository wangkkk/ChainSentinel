CREATE TABLE IF NOT EXISTS contract_proxy_relations (
  id BIGSERIAL PRIMARY KEY,
  chain_id BIGINT NOT NULL REFERENCES chains(chain_id),
  proxy_contract_id BIGINT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  implementation_contract_id BIGINT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  proxy_address CHAR(42) NOT NULL,
  implementation_address CHAR(42) NOT NULL,
  proxy_type TEXT NOT NULL CHECK (proxy_type IN ('eip1967','beacon','minimal-proxy')),
  beacon_address CHAR(42),
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(chain_id,proxy_address,implementation_address)
);

CREATE INDEX IF NOT EXISTS contract_proxy_implementation_idx
  ON contract_proxy_relations(chain_id,implementation_address);
