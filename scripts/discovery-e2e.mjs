const api = process.env.API_URL ?? "http://127.0.0.1:3000";
const authHeaders = process.env.API_ACCESS_TOKEN ? { authorization: `Bearer ${process.env.API_ACCESS_TOKEN}` } : {};
async function apiFetch(url, options = {}) {
  return fetch(url, { ...options, headers: { ...authHeaders, ...options.headers } });
}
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

const response = await apiFetch(`${api}/api/v1/discovery/jobs`, {
  method: "POST",
  headers: { ...authHeaders, "content-type": "application/json" },
  body: JSON.stringify({ chain: "ethereum", startBlock: 100, endBlock: 100, chunkSize: 10 })
});
if (response.status !== 202) throw new Error(`Discovery job creation failed: HTTP ${response.status} ${await response.text()}`);
const created = await response.json();
const jobId = created.data.jobId;
console.log(`Created discovery job ${jobId}`);

const completed = await waitFor(async () => {
  const result = await apiFetch(`${api}/api/v1/discovery/jobs/${jobId}`);
  if (!result.ok) throw new Error(`Job lookup returned HTTP ${result.status}`);
  const payload = await result.json();
  if (payload.data.status === "failed") throw new Error(payload.data.last_error ?? "Discovery job failed");
  return payload.data.status === "completed" ? payload.data : null;
}, "historical discovery job to complete");

if (String(completed.next_block) !== "101") throw new Error(`Unexpected next block: ${completed.next_block}`);
const detail = await waitFor(async () => {
  const response = await apiFetch(`${api}/api/v1/contracts/1/${contract}`);
  if (!response.ok) throw new Error(`Contract detail returned HTTP ${response.status}`);
  const payload = await response.json();
  return payload.data.contract.source_status === "not_configured" ? payload : null;
}, "source worker to record missing Etherscan configuration");
if (detail.data.deployments.length !== 1) throw new Error(`Expected one deployment, received ${detail.data.deployments.length}`);
if (detail.data.deployments[0].creation_method !== "create") throw new Error("Unexpected creation method");
if (detail.data.proxyRelations.length !== 1) throw new Error("Expected one detected minimal-proxy relation");
if (!Array.isArray(detail.data.proxyHistory) || detail.data.proxyHistory.length !== 1) {
  throw new Error("Expected one initial proxy implementation snapshot");
}
if (detail.data.proxyHistory[0].proxy_type !== "minimal-proxy" ||
    detail.data.proxyHistory[0].implementation_address !== "0x4444444444444444444444444444444444444444") {
  throw new Error("Proxy history did not preserve the detected implementation snapshot");
}
if (detail.data.proxyRelations[0].implementation_address !== "0x4444444444444444444444444444444444444444") {
  throw new Error("Minimal-proxy implementation address was not recorded");
}

const listResponse = await apiFetch(`${api}/api/v1/contracts?page=1&pageSize=100&chainId=1`);
if (!listResponse.ok) throw new Error(`Contract list returned HTTP ${listResponse.status}`);
const list = await listResponse.json();
if (!list.data.some((item) => item.address.toLowerCase() === contract)) throw new Error("Discovered contract missing from archive list");

const scanListResponse = await apiFetch(`${api}/api/v1/scans?page=1&pageSize=10&chainId=1`);
if (!scanListResponse.ok) throw new Error(`Scan list returned HTTP ${scanListResponse.status}`);
const scanList = await scanListResponse.json();
if (!Array.isArray(scanList.data) || !scanList.pagination) throw new Error("Scan list response is malformed");

const findingsResponse = await apiFetch(`${api}/api/v1/findings?page=1&pageSize=10&chainId=1`);
if (!findingsResponse.ok) throw new Error(`Finding list returned HTTP ${findingsResponse.status}`);
const findingList = await findingsResponse.json();
if (!Array.isArray(findingList.data) || !findingList.pagination) throw new Error("Finding list response is malformed");

const statsResponse = await apiFetch(`${api}/api/v1/stats`);
if (!statsResponse.ok) throw new Error(`Statistics returned HTTP ${statsResponse.status}`);
const stats = await statsResponse.json();
if (stats.data.totals.deployments < 1 || stats.data.totals.contracts < 1) throw new Error("Statistics did not include the discovered deployment");

const exportResponse = await apiFetch(`${api}/api/v1/exports/contracts.xlsx?chainId=1`);
if (!exportResponse.ok) throw new Error(`Excel export returned HTTP ${exportResponse.status}`);
if (!exportResponse.headers.get("content-type")?.includes("spreadsheetml.sheet")) throw new Error("Excel export returned the wrong content type");
const exportBytes = Buffer.from(await exportResponse.arrayBuffer());
if (exportBytes.length < 100 || exportBytes.readUInt32LE(0) !== 0x04034b50) throw new Error("Excel export is not a valid ZIP/XLSX package");


const managedJobResponse = await apiFetch(`${api}/api/v1/discovery/jobs`, {
  method: "POST", headers: { ...authHeaders, "content-type": "application/json" },
  body: JSON.stringify({ chain: "ethereum", startBlock: 100, endBlock: 100000, chunkSize: 1 })
});
if (managedJobResponse.status !== 202) throw new Error(`Managed discovery job creation failed: HTTP ${managedJobResponse.status}`);
const managedJob = (await managedJobResponse.json()).data;
const pauseResponse = await apiFetch(`${api}/api/v1/discovery/jobs/${managedJob.jobId}/pause`, { method: "POST" });
if (!pauseResponse.ok) throw new Error(`Discovery pause failed: HTTP ${pauseResponse.status} ${await pauseResponse.text()}`);
const paused = await apiFetch(`${api}/api/v1/discovery/jobs/${managedJob.jobId}`);
if ((await paused.json()).data.status !== "paused") throw new Error("Discovery job did not enter paused state");
const resumeResponse = await apiFetch(`${api}/api/v1/discovery/jobs/${managedJob.jobId}/resume`, { method: "POST" });
if (!resumeResponse.ok) throw new Error(`Discovery resume failed: HTTP ${resumeResponse.status} ${await resumeResponse.text()}`);
const cancelResponse = await apiFetch(`${api}/api/v1/discovery/jobs/${managedJob.jobId}/cancel`, { method: "POST" });
if (!cancelResponse.ok) throw new Error(`Discovery cancel failed: HTTP ${cancelResponse.status} ${await cancelResponse.text()}`);
const cancelled = await apiFetch(`${api}/api/v1/discovery/jobs/${managedJob.jobId}`);
const cancelledPayload = await cancelled.json();
if (cancelledPayload.data.status !== "cancelled") throw new Error("Discovery job did not enter cancelled state");
const jobsList = await apiFetch(`${api}/api/v1/discovery/jobs?page=1&pageSize=20&status=cancelled`);
if (!jobsList.ok || !(await jobsList.json()).data.some((item) => item.id === managedJob.jobId)) {
  throw new Error("Discovery job list did not return the cancelled job");
}
const asyncExportResponse = await apiFetch(`${api}/api/v1/exports/jobs`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ chainId: 1 })
});
if (asyncExportResponse.status !== 202) throw new Error(`Async export creation failed: HTTP ${asyncExportResponse.status} ${await asyncExportResponse.text()}`);
const asyncExportId = (await asyncExportResponse.json()).data.exportId;
const asyncExport = await waitFor(async () => {
  const response = await apiFetch(`${api}/api/v1/exports/jobs/${asyncExportId}`);
  if (!response.ok) throw new Error(`Async export status returned HTTP ${response.status}`);
  const payload = await response.json();
  if (payload.data.status === "failed") throw new Error(payload.data.error ?? "Async export failed");
  return payload.data.status === "completed" ? payload.data : null;
}, "asynchronous XLSX export to complete", 90_000);
if (!asyncExport.downloadUrl) throw new Error("Completed export did not provide a download URL");
const asyncDownload = await apiFetch(`${api}${asyncExport.downloadUrl}`);
if (!asyncDownload.ok || !asyncDownload.headers.get("content-type")?.includes("spreadsheetml.sheet")) {
  throw new Error(`Async export download failed: HTTP ${asyncDownload.status}`);
}
const asyncBytes = Buffer.from(await asyncDownload.arrayBuffer());
if (asyncBytes.length < 100 || asyncBytes.readUInt32LE(0) !== 0x04034b50) throw new Error("Async export is not a valid XLSX package");
console.log("Historical discovery, archive, statistics, synchronous and asynchronous Excel export E2E passed.");
