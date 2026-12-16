import assert from "node:assert/strict";
import test from "node:test";
import { getReorgAncestor, getSafeHead } from "./live-monitor-utils.js";

test("safe head waits for the configured confirmation depth", () => {
  assert.equal(getSafeHead(100n, 12), 88n);
  assert.equal(getSafeHead(10n, 12), 0n);
  assert.equal(getSafeHead(10n, 0), 10n);
});

test("reorg recovery rewinds by the confirmation depth", () => {
  assert.equal(getReorgAncestor(100n, 12), 88n);
  assert.equal(getReorgAncestor(5n, 12), 0n);
});

test("invalid confirmation depth is rejected", () => {
  assert.throws(() => getSafeHead(1n, -1), /non-negative/);
  assert.throws(() => getSafeHead(1n, 1.5), /safe integer/);
  assert.throws(() => getSafeHead(-1n, 1), /negative/);
});
