import assert from "node:assert/strict";
import test from "node:test";
import { createTotpCode, decryptTotpSecret, encryptTotpSecret, generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, verifyTotpCode } from "./mfa.js";

test("matches the RFC 6238 SHA-1 test vector", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(createTotpCode(secret, 59_000), "287082");
  assert.equal(verifyTotpCode(secret, "287082", 59_000), true);
  assert.equal(verifyTotpCode(secret, "000000", 59_000), false);
});

test("encrypts TOTP secrets with authenticated encryption", () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  const secret = generateTotpSecret();
  const encrypted = encryptTotpSecret(secret, key);
  assert.notEqual(encrypted, secret);
  assert.equal(decryptTotpSecret(encrypted, key), secret);
  assert.throws(() => decryptTotpSecret(encrypted, Buffer.alloc(32, 8).toString("base64")));
});

test("generates unique one-time recovery codes and user-scoped hashes", () => {
  const codes = generateRecoveryCodes(10);
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  assert.notEqual(hashRecoveryCode("user-a", codes[0]), hashRecoveryCode("user-b", codes[0]));
});
