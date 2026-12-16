import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { isBearerAuthorized, registerApiAuthentication } from "./auth.js";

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

test("protects API routes while leaving the health endpoint public", async () => {
  const app = Fastify();
  registerApiAuthentication(app, "test-token-123");
  app.get("/health", async () => ({ status: "ok" }));
  app.get("/api/v1/contracts", async () => ({ data: [] }));

  try {
    const health = await app.inject({ method: "GET", url: "/health" });
    assert.equal(health.statusCode, 200);

    const missing = await app.inject({ method: "GET", url: "/api/v1/contracts" });
    assert.equal(missing.statusCode, 401);

    const incorrect = await app.inject({
      method: "GET",
      url: "/api/v1/contracts",
      headers: { authorization: "Bearer wrong" }
    });
    assert.equal(incorrect.statusCode, 401);

    const authorized = await app.inject({
      method: "GET",
      url: "/api/v1/contracts",
      headers: { authorization: "Bearer test-token-123" }
    });
    assert.equal(authorized.statusCode, 200);
  } finally {
    await app.close();
  }
});

test("leaves API routes accessible when authentication is not configured", async () => {
  const app = Fastify();
  registerApiAuthentication(app, "");
  app.get("/api/v1/contracts", async () => ({ data: [] }));

  try {
    const response = await app.inject({ method: "GET", url: "/api/v1/contracts" });
    assert.equal(response.statusCode, 200);
  } finally {
    await app.close();
  }
});
