-- Add mainstream EVM networks while preserving existing chain IDs and data.
INSERT INTO chains (id, name, chain_id, enabled) VALUES
  ('polygon', 'Polygon PoS', 137, TRUE),
  ('arbitrum', 'Arbitrum One', 42161, TRUE),
  ('optimism', 'OP Mainnet', 10, TRUE),
  ('avalanche', 'Avalanche C-Chain', 43114, TRUE)
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name, chain_id = EXCLUDED.chain_id, enabled = TRUE;
