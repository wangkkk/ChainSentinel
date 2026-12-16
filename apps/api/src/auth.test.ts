import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import {
  clearSessionCookie,
  createSessionToken,
  hashPassword,
  hashSessionToken,
  isBearerAuthorized,
  readSessionCookie,
  registerApiAuthentication,
  sessionCookie,
  verifyPassword
} from "./auth.js";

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

test("hashes passwords and verifies only the matching password", async () => {
  const encoded = await hashPassword("a-strong-password-123");
  assert.match(encoded, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await verifyPassword("a-strong-password-123", encoded), true);
  assert.equal(await verifyPassword("another-password", encoded), false);
  assert.equal(await verifyPassword("a-strong-password-123", "invalid"), false);
});

test("creates opaque session tokens and parses only the session cookie", () => {
  const token = createSessionToken();
  assert.match(token, /^[A-Za-z0-9_-]{40,60}$/);
  assert.equal(hashSessionToken(token).length, 64);
  assert.equal(readSessionCookie(`other=value; cs_session=${token}`), token);
  assert.equal(readSessionCookie("cs_session=invalid value"), null);
  assert.equal(readSessionCookie(undefined), null);
  assert.match(sessionCookie(token, 3600, true), /HttpOnly; SameSite=Strict; Path=\/; Max-Age=3600; Secure/);
  assert.match(clearSessionCookie(false), /Max-Age=0/);
});

test("protects API routes while leaving health and login endpoints public", async () => {
  const app = Fastify();
  registerApiAuthentication(app, "test-token-123", async () => null);
  app.get("/health", async () => ({ status: "ok" }));
  app.post("/api/v1/auth/login", async () => ({ ok: true }));
  app.get("/api/v1/contracts", async () => ({ data: [] }));

  try {
    assert.equal((await app.inject({ method: "GET", url: "/health" })).statusCode, 200);
    assert.equal((await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: {} })).statusCode, 200);
    assert.equal((await app.inject({ method: "GET", url: "/api/v1/contracts" })).statusCode, 401);
    assert.equal((await app.inject({
      method: "GET",url: "/api/v1/contracts",headers: { authorization: "Bearer wrong" }
    })).statusCode, 401);
    assert.equal((await app.inject({
      method: "GET",url: "/api/v1/contracts",headers: { authorization: "Bearer test-token-123" }
    })).statusCode, 200);
  } finally {
    await app.close();
  }
});

test("applies viewer and administrator role boundaries to session users", async () => {
  const app = Fastify();
  const viewerToken = createSessionToken();
  const adminToken = createSessionToken();
  registerApiAuthentication(app, "", async (tokenHash) => tokenHash === hashSessionToken(viewerToken)
    ? { id: "viewer-id",email: "viewer@example.com",role: "viewer",sessionId: "session-id" }
    : tokenHash === hashSessionToken(adminToken)
      ? { id: "admin-id",email: "admin@example.com",role: "admin",sessionId: "admin-session-id" }
      : null, true);
  app.get("/api/v1/contracts", async () => ({ ok: true }));
  app.post("/api/v1/scans", async () => ({ ok: true }));
  app.post("/api/v1/auth/logout", async () => ({ ok: true }));
  app.post("/api/v1/auth/password", async () => ({ ok: true }));
  app.get("/api/v1/users", async () => ({ ok: true }));

  try {
    const viewerCookie = { cookie: `cs_session=${viewerToken}` };
    assert.equal((await app.inject({ method: "GET",url: "/api/v1/contracts",headers: viewerCookie })).statusCode, 200);
    assert.equal((await app.inject({ method: "POST",url: "/api/v1/scans",headers: viewerCookie,payload: {} })).statusCode, 403);
    assert.equal((await app.inject({ method: "POST",url: "/api/v1/auth/logout",headers: viewerCookie,payload: {} })).statusCode, 200);
    assert.equal((await app.inject({ method: "POST",url: "/api/v1/auth/password",headers: viewerCookie,payload: {} })).statusCode, 200);
    assert.equal((await app.inject({ method: "GET",url: "/api/v1/users",headers: viewerCookie })).statusCode, 403);
    assert.equal((await app.inject({
      method: "POST",url: "/api/v1/scans",headers: { cookie: `cs_session=${adminToken}` },payload: {}
    })).statusCode, 200);
  } finally {
    await app.close();
  }
});

test("rejects invalid sessions when authentication is configured", async () => {
  const app = Fastify();
  registerApiAuthentication(app, "configured-service-token", async () => null);
  app.get("/api/v1/contracts", async () => ({ ok: true }));
  try {
    assert.equal((await app.inject({
      method: "GET",url: "/api/v1/contracts",headers: { cookie: `cs_session=${createSessionToken()}` }
    })).statusCode, 401);
  } finally {
    await app.close();
  }
});

test("requires a session when multi-user authentication is enabled without a service token", async () => {
  const app = Fastify();
  registerApiAuthentication(app, "", async () => null, true);
  app.get("/api/v1/contracts", async () => ({ ok: true }));
  try {
    assert.equal((await app.inject({ method: "GET",url: "/api/v1/contracts" })).statusCode, 401);
  } finally {
    await app.close();
  }
});

test("leaves API routes accessible in development when authentication is not configured", async () => {
  const app = Fastify();
  registerApiAuthentication(app, "", async () => null);
  app.get("/api/v1/contracts", async () => ({ data: [] }));
  try {
    assert.equal((await app.inject({ method: "GET",url: "/api/v1/contracts" })).statusCode, 200);
  } finally {
    await app.close();
  }
});
