const api = process.env.API_URL ?? "http://127.0.0.1:3000";
const contract = "0x1111111111111111111111111111111111111111";

async function waitFor(check, description, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) { lastError = error; }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Timed out waiting for ${description}: ${lastError ?? "condition not met"}`);
}

const response = await fetch(`${api}/api/v1/discovery/jobs`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ chain: "ethereum", startBlock: 100, endBlock: 100, chunkSize: 10 })
});
if (response.status !== 202) throw new Error(`Discovery job creation failed: HTTP ${response.status} ${await response.text()}`);
const created = await response.json();
const jobId = created.data.jobId;
console.log(`Created discovery job ${jobId}`);

const completed = await waitFor(async () => {
  const result = await fetch(`${api}/api/v1/discovery/jobs/${jobId}`);
  if (!result.ok) throw new Error(`Job lookup returned HTTP ${result.status}`);
  const payload = await result.json();
  if (payload.data.status === "failed") throw new Error(payload.data.last_error ?? "Discovery job failed");
  return payload.data.status === "completed" ? payload.data : null;
}, "historical discovery job to complete");

if (String(completed.next_block) !== "101") throw new Error(`Unexpected next block: ${completed.next_block}`);
const detail = await waitFor(async () => {
  const response = await fetch(`${api}/api/v1/contracts/1/${contract}`);
  if (!response.ok) throw new Error(`Contract detail returned HTTP ${response.status}`);
  const payload = await response.json();
  return payload.data.contract.source_status === "not_configured" ? payload : null;
}, "source worker to record missing Etherscan configuration");
if (detail.data.deployments.length !== 1) throw new Error(`Expected one deployment, received ${detail.data.deployments.length}`);
if (detail.data.deployments[0].creation_method !== "create") throw new Error("Unexpected creation method");
if (detail.data.proxyRelations.length !== 1) throw new Error("Expected one detected minimal-proxy relation");
if (detail.data.proxyRelations[0].implementation_address !== "0x4444444444444444444444444444444444444444") {
  throw new Error("Minimal-proxy implementation address was not recorded");
}

const listResponse = await fetch(`${api}/api/v1/contracts?page=1&pageSize=100&chainId=1`);
if (!listResponse.ok) throw new Error(`Contract list returned HTTP ${listResponse.status}`);
const list = await listResponse.json();
if (!list.data.some((item) => item.address.toLowerCase() === contract)) throw new Error("Discovered contract missing from archive list");

const scanListResponse = await fetch(`${api}/api/v1/scans?page=1&pageSize=10&chainId=1`);
if (!scanListResponse.ok) throw new Error(`Scan list returned HTTP ${scanListResponse.status}`);
const scanList = await scanListResponse.json();
if (!Array.isArray(scanList.data) || !scanList.pagination) throw new Error("Scan list response is malformed");

const findingsResponse = await fetch(`${api}/api/v1/findings?page=1&pageSize=10&chainId=1`);
if (!findingsResponse.ok) throw new Error(`Finding list returned HTTP ${findingsResponse.status}`);
const findingList = await findingsResponse.json();
if (!Array.isArray(findingList.data) || !findingList.pagination) throw new Error("Finding list response is malformed");

const statsResponse = await fetch(`${api}/api/v1/stats`);
if (!statsResponse.ok) throw new Error(`Statistics returned HTTP ${statsResponse.status}`);
const stats = await statsResponse.json();
if (stats.data.totals.deployments < 1 || stats.data.totals.contracts < 1) throw new Error("Statistics did not include the discovered deployment");

const exportResponse = await fetch(`${api}/api/v1/exports/contracts.xlsx?chainId=1`);
if (!exportResponse.ok) throw new Error(`Excel export returned HTTP ${exportResponse.status}`);
if (!exportResponse.headers.get("content-type")?.includes("spreadsheetml.sheet")) throw new Error("Excel export returned the wrong content type");
const exportBytes = Buffer.from(await exportResponse.arrayBuffer());
if (exportBytes.length < 100 || exportBytes.readUInt32LE(0) !== 0x04034b50) throw new Error("Excel export is not a valid ZIP/XLSX package");

console.log("Historical discovery, archive, statistics and Excel export end-to-end test passed.");
