import assert from "node:assert/strict";
import test from "node:test";
import { getChainId, getChainNameById, SUPPORTED_CHAINS, SUPPORTED_CHAIN_IDS } from "./config.js";

test("all supported EVM networks map to stable chain IDs", () => {
  const expected = [
    ["ethereum", 1],
    ["bsc", 56],
    ["base", 8453],
    ["polygon", 137],
    ["arbitrum", 42161],
    ["optimism", 10],
    ["avalanche", 43114]
  ] as const;
  assert.deepEqual(SUPPORTED_CHAIN_IDS, expected.map(([name]) => name));
  assert.deepEqual(SUPPORTED_CHAINS.map(({ id, chainId }) => [id, chainId]), expected);
  for (const [name, chainId] of expected) {
    assert.equal(getChainId(name), chainId);
    assert.equal(getChainNameById(chainId), name);
  }
  assert.equal(getChainNameById(999999), undefined);
});
