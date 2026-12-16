import { createHmac } from "node:crypto";
const apiBase = process.env.CHAIN_SENTINEL_API_URL ?? "http://localhost:3000";
const webBase = process.env.CHAIN_SENTINEL_WEB_URL ?? "http://localhost:3001";
const adminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL ?? "admin@chainsentinel.test";
const adminPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? "ci-bootstrap-password-long-1234";

function decodeBase32(value) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, buffer = 0;
  const output = [];
  for (const character of value) {
    buffer = (buffer << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) { output.push((buffer >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(output);
}
function totp(secret, timestamp = Date.now()) {
  const counter = BigInt(Math.floor(timestamp / 30000));
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(counter);
  const digest = createHmac("sha1", decodeBase32(secret)).update(message).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = ((digest[offset] & 127) << 24) | ((digest[offset + 1] & 255) << 16) |
    ((digest[offset + 2] & 255) << 8) | (digest[offset + 3] & 255);
  return String(binary % 1000000).padStart(6, "0");
}
async function loginWithMfa(base, email, password, secret) {
  const response = await request(base, "/api/v1/auth/login", {
    method: "POST", body: { email, password, totpCode: totp(secret) }
  });
  assert(response.status === 200, "MFA login failed for " + email + ": HTTP " + response.status);
  return cookieFrom(response);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function cookieFrom(response) {
  const header = response.headers.get("set-cookie") ?? "";
  const pair = header.split(";", 1)[0];
  assert(pair.startsWith("cs_session="), "Expected the API to set a session cookie");
  return pair;
}
async function request(base, path, { method = "GET", cookie, body } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  return fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}
async function login(base, email, password) {
  const response = await request(base, "/api/v1/auth/login", {
    method: "POST", body: { email, password }
  });
  assert(response.status === 200, `Login failed for ${email}: HTTP ${response.status}`);
  return cookieFrom(response);
}
async function expectStatus(response, status, label) {
  assert(response.status === status, `${label}: expected HTTP ${status}, received ${response.status}`);
}

const adminCookie = await login(apiBase, adminEmail, adminPassword);
const adminMe = await (await request(apiBase, "/api/v1/auth/me", { cookie: adminCookie })).json();
await expectStatus(await request(apiBase, "/api/v1/auth/email/verify", { method: "POST", body: { token: "invalid" } }), 400, "Expose email verification confirmation without login");
assert(adminMe.data.role === "admin", "Bootstrap account must have admin role");

const viewerEmail = "viewer@chainsentinel.test";
const viewerPassword = "viewer-password-123";
const viewerCreate = await request(apiBase, "/api/v1/users", {
  method: "POST", cookie: adminCookie,
  body: { email: viewerEmail, password: viewerPassword, role: "viewer" }
});
await expectStatus(viewerCreate, 201, "Create viewer");
const viewer = (await viewerCreate.json()).data;
assert(viewer.email_verified_at, "Email verification should be considered complete when the feature is disabled");
await expectStatus(await request(apiBase, `/api/v1/users/${viewer.id}/verification`, { method: "POST", cookie: adminCookie, body: {} }), 409, "Reject verification resend when email verification is disabled");
const viewerCookie = await login(apiBase, viewerEmail, viewerPassword);
const viewerCookieOther = await login(apiBase, viewerEmail, viewerPassword);

await expectStatus(await request(apiBase, "/api/v1/contracts", { cookie: viewerCookie }), 200, "Viewer read");
await expectStatus(await request(apiBase, "/api/v1/scans", { method: "POST", cookie: viewerCookie, body: {} }), 403, "Viewer write");
await expectStatus(await request(apiBase, "/api/v1/users", { cookie: viewerCookie }), 403, "Viewer user listing");
await expectStatus(await request(apiBase, "/api/v1/audit-logs", { cookie: viewerCookie }), 403, "Viewer audit listing");

const analystEmail = "analyst@chainsentinel.test";
const analystPassword = "analyst-password-123";
const analystCreate = await request(apiBase, "/api/v1/users", {
  method: "POST", cookie: adminCookie,
  body: { email: analystEmail, password: analystPassword, role: "analyst" }
});
await expectStatus(analystCreate, 201, "Create analyst");
const analystCookie = await login(apiBase, analystEmail, analystPassword);
const mfaSetupResponse = await request(apiBase, "/api/v1/auth/mfa/setup", { method: "POST", cookie: analystCookie, body: {} });
await expectStatus(mfaSetupResponse, 200, "Start TOTP enrollment");
const mfaSetup = (await mfaSetupResponse.json()).data;
assert(mfaSetup.secret && mfaSetup.otpauthUri.startsWith("otpauth://totp/"), "MFA setup must return an authenticator provisioning URI");
const mfaEnabledResponse = await request(apiBase, "/api/v1/auth/mfa/enable", { method: "POST", cookie: analystCookie, body: { code: totp(mfaSetup.secret) } });
await expectStatus(mfaEnabledResponse, 200, "Enable TOTP MFA");
const recoveryCodes = (await mfaEnabledResponse.json()).data.recoveryCodes;
await expectStatus(await request(apiBase, "/api/v1/auth/password", { method: "POST", cookie: analystCookie, body: { currentPassword: analystPassword, newPassword: "analyst-new-password-1234" } }), 401, "Require MFA reauthentication for password changes");
assert(Array.isArray(recoveryCodes) && recoveryCodes.length === 10, "MFA must issue ten one-time recovery codes");
await expectStatus(await request(apiBase, "/api/v1/auth/login", { method: "POST", body: { email: analystEmail, password: analystPassword } }), 401, "Require MFA during login");
const analystMfaCookie = await loginWithMfa(apiBase, analystEmail, analystPassword, mfaSetup.secret);
await expectStatus(await request(apiBase, "/api/v1/auth/me", { cookie: analystMfaCookie }), 200, "Accept TOTP login");
const recoveryLogin = await request(apiBase, "/api/v1/auth/login", { method: "POST", body: { email: analystEmail, password: analystPassword, totpCode: recoveryCodes[0] } });
await expectStatus(recoveryLogin, 200, "Accept a recovery code");
const reusedRecovery = await request(apiBase, "/api/v1/auth/login", { method: "POST", body: { email: analystEmail, password: analystPassword, totpCode: recoveryCodes[0] } });
await expectStatus(reusedRecovery, 401, "Reject a reused recovery code");
await expectStatus(await request(apiBase, "/api/v1/auth/mfa/disable", { method: "POST", cookie: analystMfaCookie, body: { currentPassword: analystPassword, code: totp(mfaSetup.secret) } }), 200, "Disable TOTP MFA with password and current code");
await expectStatus(await request(apiBase, "/api/v1/scans", {
  method: "POST", cookie: analystCookie, body: {}
}), 400, "Analyst may submit scans");
await expectStatus(await request(apiBase, "/api/v1/users", {
  method: "POST", cookie: analystCookie, body: {}
}), 403, "Analyst cannot create users");

await expectStatus(await request(apiBase, `/api/v1/users/${adminMe.data.id}`, {
  method: "PATCH", cookie: adminCookie, body: { role: "viewer" }
}), 409, "Protect the last active administrator");

await expectStatus(await request(apiBase, "/api/v1/auth/password", {
  method: "POST", cookie: viewerCookie,
  body: { currentPassword: viewerPassword, newPassword: "viewer-password-updated-456" }
}), 200, "Change password");
await expectStatus(await request(apiBase, "/api/v1/auth/me", { cookie: viewerCookie }), 200, "Keep current session");
await expectStatus(await request(apiBase, "/api/v1/auth/me", { cookie: viewerCookieOther }), 401, "Revoke other sessions");
await expectStatus(await request(apiBase, "/api/v1/auth/login", {
  method: "POST", body: { email: viewerEmail, password: viewerPassword }
}), 401, "Reject old password");
const viewerNewCookie = await login(apiBase, viewerEmail, "viewer-password-updated-456");
await expectStatus(await request(apiBase, "/api/v1/auth/logout", {
  method: "POST", cookie: viewerNewCookie, body: {}
}), 200, "Logout");
await expectStatus(await request(apiBase, "/api/v1/auth/me", { cookie: viewerNewCookie }), 401, "Reject logged-out session");

const audit = await (await request(apiBase, "/api/v1/audit-logs?page=1&pageSize=100", { cookie: adminCookie })).json();
const actions = new Set(audit.data.map(entry => entry.action));
assert(actions.has("auth.login") && actions.has("user.create") && actions.has("auth.password_change"),
  "Audit log must include login, account creation and password change");

let webCookie;
let webError;
for (let attempt = 0; attempt < 30 && !webCookie; attempt++) {
  try {
    webCookie = await login(webBase, adminEmail, adminPassword);
  } catch (error) {
    webError = error;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}
assert(webCookie, `Next.js proxy did not become ready: ${webError instanceof Error ? webError.message : webError}`);
const webMe = await (await request(webBase, "/api/v1/auth/me", { cookie: webCookie })).json();
assert(webMe.data.authenticated === true && webMe.data.role === "admin",
  "Next.js proxy must forward session cookies and login responses");
await expectStatus(await request(webBase, `/api/v1/users/${viewer.id}`, {
  method: "PATCH", cookie: webCookie, body: { isActive: false }
}), 200, "Next.js proxy must forward PATCH requests");

const bruteForceEmail = "rate-limit@chainsentinel.test";
for (let attempt = 0; attempt < 10; attempt++) {
  await expectStatus(await request(apiBase, "/api/v1/auth/login", {
    method: "POST", body: { email: bruteForceEmail, password: "wrong-password" }
  }), 401, `Failed login attempt ${attempt + 1}`);
}
const limited = await request(apiBase, "/api/v1/auth/login", {
  method: "POST", body: { email: bruteForceEmail, password: "wrong-password" }
});
await expectStatus(limited, 429, "Block repeated login attempts");
assert(Number(limited.headers.get("retry-after")) >= 60, "Rate limit must include a Retry-After header");

await expectStatus(await request(apiBase, "/api/v1/notifications/email", {
  method: "POST", cookie: adminCookie,
  body: { to: "security@example.test", subject: "CI notification test", text: "This must not be sent because no provider is configured." }
}), 503, "Report missing email provider configuration");
await expectStatus(await request(apiBase, "/api/v1/notifications/telegram", {
  method: "POST", cookie: adminCookie, body: { chatId: "ci-chat", text: "No real message should be sent." }
}), 503, "Report missing Telegram provider configuration");
await expectStatus(await request(apiBase, "/api/v1/notifications/email", {
  method: "POST", cookie: analystCookie,
  body: { to: "security@example.test", subject: "Unauthorized", text: "No send." }
}), 403, "Restrict outbound notifications to administrators");

console.log("Authentication E2E passed: login, RBAC, account lifecycle, password rotation, audit log, proxy and brute-force protection.");
