ALTER TABLE contract_proxy_relations
  DROP CONSTRAINT IF EXISTS contract_proxy_relations_proxy_type_check;
ALTER TABLE contract_proxy_relations
  ADD CONSTRAINT contract_proxy_relations_proxy_type_check
  CHECK (proxy_type IN ('eip1967','beacon','minimal-proxy','diamond'));

CREATE TABLE IF NOT EXISTS contract_proxy_facets (
  relation_id BIGINT PRIMARY KEY REFERENCES contract_proxy_relations(id) ON DELETE CASCADE,
  chain_id BIGINT NOT NULL REFERENCES chains(chain_id),
  proxy_contract_id BIGINT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  facet_contract_id BIGINT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  facet_address CHAR(42) NOT NULL,
  function_selectors TEXT[] NOT NULL DEFAULT '{}',
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(proxy_contract_id,facet_address)
);
CREATE INDEX IF NOT EXISTS contract_proxy_facets_facet_idx
  ON contract_proxy_facets(chain_id,facet_address);
