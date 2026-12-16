import { Worker } from "bullmq";
import { setTimeout as delay } from "node:timers/promises";
import { Redis } from "ioredis";
import { config, getChainRpcUrls } from "./config.js";
import { closeDatabase, db, migrate } from "./database.js";
import { discoverBlockDeployments, RpcClient } from "./chain-discovery.js";
import { discoveryQueue } from "./queue.js";

interface DiscoveryJob { jobId: string }
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true });
const chainById: Record<number, "ethereum" | "bsc" | "base"> = { 1: "ethereum", 56: "bsc", 8453: "base" };
const rpcClients = new Map<"ethereum" | "bsc" | "base", RpcClient>();
await migrate();

const worker = new Worker<DiscoveryJob>(config.DISCOVERY_QUEUE_NAME, async (job) => {
  const result = await db.query(
    `SELECT id,chain_id,end_block,next_block,chunk_size,status FROM discovery_jobs WHERE id=$1`, [job.data.jobId]
  );
  const record = result.rows[0];
  if (!record || ["completed","paused","cancelled","failed"].includes(record.status)) return;
  const chain = chainById[Number(record.chain_id)];
  if (!chain) throw new Error(`Unsupported chain ID: ${record.chain_id}`);
  const urls = getChainRpcUrls(chain);
  if (!urls.length) throw new Error(`RPC URL is not configured for ${chain}`);
  const expectedChainId = { ethereum: 1n, bsc: 56n, base: 8453n }[chain];
  let rpc = rpcClients.get(chain);
  if (!rpc) {
    rpc = new RpcClient(urls, fetch, expectedChainId);
    rpcClients.set(chain, rpc);
  }
  const actualChainId = BigInt(await rpc.call<string>("eth_chainId", []));
  if (actualChainId !== expectedChainId) {
    throw new Error("RPC chain ID mismatch for " + chain + ": expected " + expectedChainId + ", received " + actualChainId);
  }
  const start = BigInt(record.next_block);
  const end = BigInt(record.end_block);
  const chunkEnd = start + BigInt(record.chunk_size) - 1n > end ? end : start + BigInt(record.chunk_size) - 1n;
  const started = await db.query(
    `UPDATE discovery_jobs SET status='running',started_at=COALESCE(started_at,NOW()),updated_at=NOW()
     WHERE id=$1 AND status IN ('queued','running') RETURNING status`,
    [job.data.jobId]
  );
  if (!started.rowCount) return;

  let supported = 0, unsupported = 0;
  const deployments = [];
  for (let block=start; block<=chunkEnd; block++) {
    const found = await discoverBlockDeployments((method,params)=>rpc.call(method,params),block);
    if (found.traceSupported) supported++; else unsupported++;
    deployments.push(...found.deployments);
    if (block < chunkEnd && config.DISCOVERY_BLOCK_DELAY_MS > 0) {
      await delay(config.DISCOVERY_BLOCK_DELAY_MS);
    }
  }

  const client = await db.connect();
  const next = chunkEnd + 1n;
  try {
    await client.query("BEGIN");
    for (const deployment of deployments) {
      const contract = await client.query(
        `INSERT INTO contracts(chain_id,address,is_verified) VALUES($1,$2,FALSE)
         ON CONFLICT(chain_id,address) DO UPDATE SET address=EXCLUDED.address RETURNING id`,
        [Number(record.chain_id),deployment.address]
      );
      await client.query(
        `INSERT INTO contract_deployments(contract_id,chain_id,address,creator_address,transaction_hash,
          block_number,transaction_index,creation_method,discovered_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,'block-scan')
         ON CONFLICT(chain_id,address,transaction_hash) DO NOTHING`,
        [contract.rows[0].id,Number(record.chain_id),deployment.address,deployment.creator,
          deployment.transactionHash,deployment.blockNumber.toString(),deployment.transactionIndex,deployment.method]
      );
      await client.query(
        `INSERT INTO source_fetch_jobs(contract_id,chain_id,address,status)
         VALUES($1,$2,$3,'queued') ON CONFLICT(contract_id) DO NOTHING`,
        [contract.rows[0].id,Number(record.chain_id),deployment.address]
      );
    }
    const traceStatus = supported && unsupported ? "partial" : unsupported ? "unsupported" : "supported";
    await client.query(
      `UPDATE discovery_jobs SET next_block=$2,
       trace_status=CASE WHEN trace_status='partial' OR $3='partial' OR (trace_status='supported' AND $3='unsupported')
         OR (trace_status='unsupported' AND $3='supported') THEN 'partial'
         WHEN trace_status='unknown' THEN $3 ELSE trace_status END,
       last_error=NULL,updated_at=NOW(),
       status=CASE WHEN status IN ('paused','cancelled') THEN status
         WHEN $2::bigint>end_block THEN 'completed' ELSE 'running' END,
       finished_at=CASE WHEN status='cancelled' THEN finished_at
         WHEN $2::bigint>end_block THEN NOW() ELSE NULL END WHERE id=$1`,
      [job.data.jobId,next.toString(),traceStatus]
    );
    await client.query("COMMIT");
  } catch(error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }

  const state = await db.query("SELECT status FROM discovery_jobs WHERE id=$1",[job.data.jobId]);
  if (next<=end && state.rows[0]?.status === "running") {
    await discoveryQueue.add("discover-range",{jobId:job.data.jobId},{jobId:`${job.data.jobId}-${next}-${Date.now()}`});
  }
}, { connection, concurrency: config.DISCOVERY_WORKER_CONCURRENCY });

worker.on("failed", async (job,error) => {
  console.error("Discovery chunk failed",job?.id,error.message);
  if (job && job.attemptsMade>=Number(job.opts.attempts??1)) {
    await db.query("UPDATE discovery_jobs SET status='failed',last_error=$2,finished_at=NOW(),updated_at=NOW() WHERE id=$1 AND status<>'completed'",
      [job.data.jobId,error.message.slice(0,4000)]).catch(console.error);
  }
});
async function shutdown() {
  await worker.close(); await discoveryQueue.close(); await connection.quit(); await closeDatabase(); process.exit(0);
}
process.once("SIGINT",()=>void shutdown());
process.once("SIGTERM",()=>void shutdown());
