import assert from "node:assert/strict";

const api = (process.env.API_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const token = process.env.API_ACCESS_TOKEN;
if (!token) throw new Error("API_ACCESS_TOKEN is required for fuzz E2E");

async function request(path, options = {}) {
  return fetch(api + path, {
    ...options,
    headers: { authorization: "Bearer " + token, "content-type": "application/json", ...options.headers }
  });
}

const body = {
  chain: "ethereum",
  address: "0x0000000000000000000000000000000000000001",
  contractName: "EchidnaCounter",
  compilerVersion: "0.8.30",
  testLimit: 100,
  seqLen: 10,
  timeoutSeconds: 30,
  files: [
    { path: "src/Counter.sol", content: "pragma solidity ^0.8.30; contract Counter { uint256 public count; function inc() external { count++; } }" },
    { path: "test/Counter.t.sol", content: "pragma solidity ^0.8.30; import \"../src/Counter.sol\"; contract CounterTest { function test_increment() public { Counter c = new Counter(); c.inc(); require(c.count() == 1); } }" },
    { path: "test/EchidnaCounter.sol", content: "pragma solidity ^0.8.30; contract EchidnaCounter { uint256 public count; function inc() public { count++; } function echidna_count_nonnegative() public view returns (bool) { return count >= 0; } }" }
  ]
};

const created = await request("/api/v1/fuzz-tasks", { method: "POST", body: JSON.stringify(body) });
const createdPayload = await created.json().catch(() => ({}));
assert.equal(created.status, 202, "Fuzz task should be accepted: " + created.status + " " + JSON.stringify(createdPayload));
const taskId = createdPayload.data?.taskId;
assert.ok(taskId, "Fuzz task response must include taskId");

let task;
for (let attempt = 0; attempt < 120; attempt++) {
  await new Promise(resolve => setTimeout(resolve, 1500));
  const response = await request("/api/v1/fuzz-tasks/" + taskId);
  assert.equal(response.status, 200, "Fuzz task status request failed");
  task = (await response.json()).data;
  if (["completed", "failed", "blocked"].includes(task.status)) break;
}
assert.equal(task?.status, "completed", "Fuzz pipeline did not complete: " + JSON.stringify(task));
const engines = task.results?.engines ?? [];
assert.ok(engines.some(engine => engine.engine === "foundry" && engine.status === "completed"), "Foundry must complete: " + JSON.stringify(engines));
assert.ok(engines.some(engine => engine.engine === "echidna" && engine.status === "completed"), "Echidna must complete: " + JSON.stringify(engines));
assert.equal((task.results?.findings ?? []).length, 0, "Safe fixture should not produce findings");
console.log("Foundry and Echidna fuzz pipeline E2E passed for task " + taskId);
