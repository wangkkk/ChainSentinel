const api = process.env.API_URL ?? "http://127.0.0.1:3000";
const authHeaders = process.env.API_ACCESS_TOKEN ? { authorization: `Bearer ${process.env.API_ACCESS_TOKEN}` } : {};
async function apiFetch(url, options = {}) {
  return fetch(url, { ...options, headers: { ...authHeaders, ...options.headers } });
}
const contract = "0x3333333333333333333333333333333333333333";

async function waitFor(check, description, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${description}: ${lastError ?? "condition not met"}`);
}

const detail = await waitFor(async () => {
  const response = await apiFetch(`${api}/api/v1/contracts/1/${contract}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Contract detail returned HTTP ${response.status}`);
  const payload = await response.json();
  const deployment = payload.data.deployments.find(item => item.discovered_by === "live-monitor");
  return deployment && payload.data.contract.source_status === "not_configured" ? payload.data : null;
}, "live monitor to discover and persist the new deployment");

const deployment = detail.deployments.find(item => item.discovered_by === "live-monitor");
if (String(deployment.block_number) !== "102") {
  throw new Error(`Expected live deployment at block 102, received ${deployment.block_number}`);
}
if (detail.proxyRelations.length !== 1 ||
    detail.proxyRelations[0].implementation_address !== "0x4444444444444444444444444444444444444444") {
  throw new Error("Live monitor did not record the minimal-proxy implementation");
}
console.log("Continuous contract monitoring end-to-end test passed.");
