const apiBase = process.env.CHAIN_SENTINEL_API_URL ?? "http://localhost:3000";
const webBase = process.env.CHAIN_SENTINEL_WEB_URL ?? "http://localhost:3001";
const adminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL ?? "admin@chainsentinel.test";
const adminPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? "ci-bootstrap-password-long-1234";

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
assert(adminMe.data.role === "admin", "Bootstrap account must have admin role");

const viewerEmail = "viewer@chainsentinel.test";
const viewerPassword = "viewer-password-123";
const viewerCreate = await request(apiBase, "/api/v1/users", {
  method: "POST", cookie: adminCookie,
  body: { email: viewerEmail, password: viewerPassword, role: "viewer" }
});
await expectStatus(viewerCreate, 201, "Create viewer");
const viewer = (await viewerCreate.json()).data;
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

console.log("Authentication E2E passed: login, RBAC, account lifecycle, password rotation, audit log, proxy and brute-force protection.");
