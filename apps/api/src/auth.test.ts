import assert from "node:assert/strict";
import test from "node:test";
import { isBearerAuthorized } from "./auth.js";

test("accepts the exact configured bearer token", () => {
  assert.equal(isBearerAuthorized("Bearer test-token-123", "test-token-123"), true);
});

test("rejects missing, malformed, empty and incorrect tokens", () => {
  assert.equal(isBearerAuthorized(undefined, "test-token-123"), false);
  assert.equal(isBearerAuthorized("test-token-123", "test-token-123"), false);
  assert.equal(isBearerAuthorized("Bearer wrong", "test-token-123"), false);
  assert.equal(isBearerAuthorized("Bearer ", "test-token-123"), false);
  assert.equal(isBearerAuthorized("Bearer anything", ""), false);
});
