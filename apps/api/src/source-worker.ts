import { randomUUID, createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { config, getChainNameById, getChainRpcUrls, type SupportedChain } from "./config.js";
import { RpcClient } from "./chain-discovery.js";
import { detectProxy } from "./proxy-detection.js";
import { closeDatabase, db, migrate } from "./database.js";
import { fetchVerifiedSource } from "./source-providers.js";
import { scanQueue } from "./queue.js";

await migrate();
let stopping = false;

async function claimJob() {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const selected = await client.query(
      `SELECT j.id,j.contract_id,j.chain_id,j.address,j.attempts
       FROM source_fetch_jobs j JOIN contracts c ON c.id=j.contract_id
       WHERE ((j.status='queued' AND j.next_attempt_at<=NOW()) OR (j.status='running' AND j.updated_at<NOW()-INTERVAL '5 minutes'))
         AND c.source_status IN ('pending','failed','fetching')
       ORDER BY j.id
       LIMIT 1
       FOR UPDATE OF j SKIP LOCKED`
    );
    if (!selected.rowCount) {
      await client.query("COMMIT");
      return null;
    }
    const job = selected.rows[0];
    await client.query(
      "UPDATE source_fetch_jobs SET status='running',attempts=attempts+1,updated_at=NOW() WHERE id=$1",
      [job.id]
    );
    await client.query(
      "UPDATE contracts SET source_status='fetching',source_error=NULL WHERE id=$1",
      [job.contract_id]
    );
    await client.query("COMMIT");
    return { ...job, attempts: Number(job.attempts) + 1 };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function finishJob(jobId: number, contractId: number, status: "completed" | "failed", error?: string) {
  await db.query(
    `UPDATE source_fetch_jobs SET status=$2,last_error=$3,
     finished_at=CASE WHEN $2 IN ('completed','failed') THEN NOW() ELSE NULL END,updated_at=NOW()
     WHERE id=$1`,
    [jobId, status, error ?? null]
  );
  if (status === "failed") {
    await db.query(
      "UPDATE contracts SET source_status='failed',source_checked_at=NOW(),source_error=$2 WHERE id=$1",
      [contractId, (error ?? "Source retrieval failed").slice(0, 2000)]
    );
  }
}

const rpcClients = new Map<SupportedChain, RpcClient>();

async function detectAndStoreProxy(job: { contract_id: number; chain_id: number; address: string }) {
  const chain = getChainNameById(Number(job.chain_id));
  const rpcUrls = chain ? getChainRpcUrls(chain) : [];
  if (!chain || !rpcUrls.length) return;
  let rpc = rpcClients.get(chain);
  if (!rpc) {
    rpc = new RpcClient(rpcUrls, fetch, BigInt(job.chain_id));
    rpcClients.set(chain, rpc);
  }
  await rpc.call("eth_chainId", []);
  const info = await detectProxy(rpc, String(job.address).trim());
  if (!info) return;

  const targets = info.type === "diamond"
    ? info.facets
    : [{ address: info.implementationAddress, selectors: [] as string[] }];
  const snapshot = {
    proxyType: info.type,
    implementationAddress: info.type === "diamond" ? null : info.implementationAddress,
    beaconAddress: info.type === "diamond" ? null : info.beaconAddress,
    facets: info.type === "diamond"
      ? info.facets.map(facet => ({ address: facet.address, selectors: [...facet.selectors].sort() }))
          .sort((left, right) => left.address.localeCompare(right.address))
      : [],
    complete: info.type === "diamond" ? info.complete : true
  };
  const snapshotHash = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    // Serialize observations per proxy and keep a compact history of actual changes.
    await client.query("SELECT id FROM contracts WHERE id=$1 FOR UPDATE", [Number(job.contract_id)]);
    const previousSnapshot = await client.query(
      "SELECT snapshot_hash FROM contract_proxy_history WHERE proxy_contract_id=$1 ORDER BY id DESC LIMIT 1",
      [Number(job.contract_id)]
    );
    if (!previousSnapshot.rowCount || previousSnapshot.rows[0].snapshot_hash.trim() !== snapshotHash) {
      await client.query(
        `INSERT INTO contract_proxy_history
          (chain_id,proxy_contract_id,proxy_address,proxy_type,snapshot_hash,implementation_address,beacon_address,facets,is_complete)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)`,
        [Number(job.chain_id), Number(job.contract_id), String(job.address).trim().toLowerCase(),
          info.type, snapshotHash, snapshot.implementationAddress, snapshot.beaconAddress,
          JSON.stringify(snapshot.facets), snapshot.complete]
      );
    }
    if (info.type !== "diamond" || info.complete) {
      await client.query(
        "DELETE FROM contract_proxy_relations WHERE proxy_contract_id=$1 AND TRIM(implementation_address) <> ALL($2::text[])",
        [Number(job.contract_id), targets.map(target => target.address)]
      );
    }
    if (info.type !== "diamond") {
      await client.query("DELETE FROM contract_proxy_facets WHERE proxy_contract_id=$1", [Number(job.contract_id)]);
    }
    for (const target of targets) {
      const implementation = await client.query(
        "INSERT INTO contracts(chain_id,address,is_verified) VALUES($1,$2,FALSE) ON CONFLICT(chain_id,address) DO UPDATE SET address=EXCLUDED.address RETURNING id",
        [Number(job.chain_id), target.address]
      );
      const relation = await client.query(
        "INSERT INTO contract_proxy_relations(chain_id,proxy_contract_id,implementation_contract_id,proxy_address,implementation_address,proxy_type,beacon_address) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(chain_id,proxy_address,implementation_address) DO UPDATE SET proxy_type=EXCLUDED.proxy_type,beacon_address=EXCLUDED.beacon_address,detected_at=NOW() RETURNING id",
        [Number(job.chain_id), Number(job.contract_id), implementation.rows[0].id,
          String(job.address).trim().toLowerCase(), target.address, info.type,
          info.type === "diamond" ? null : info.beaconAddress]
      );
      if (info.type === "diamond") {
        await client.query(
          "INSERT INTO contract_proxy_facets(relation_id,chain_id,proxy_contract_id,facet_contract_id,facet_address,function_selectors) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(relation_id) DO UPDATE SET function_selectors=EXCLUDED.function_selectors,detected_at=NOW()",
          [relation.rows[0].id, Number(job.chain_id), Number(job.contract_id),
            implementation.rows[0].id, target.address, target.selectors]
        );
      }
      await client.query(
        "INSERT INTO source_fetch_jobs(contract_id,chain_id,address,status) VALUES($1,$2,$3,'queued') ON CONFLICT(contract_id) DO NOTHING",
        [implementation.rows[0].id, Number(job.chain_id), target.address]
      );
    }
    await client.query("COMMIT");
    console.info("Proxy targets discovered", job.address, info.type, targets.length);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function processJob(job: { id: number; contract_id: number; chain_id: number; address: string; attempts: number }) {
  const contractId = Number(job.contract_id);
  try {
    await detectAndStoreProxy(job);
  } catch (error) {
    console.warn("Proxy detection failed", job.address, error instanceof Error ? error.message : String(error));
  }
  if (!config.ETHERSCAN_API_KEY) {
    await db.query(
      "UPDATE contracts SET source_status='not_configured',source_checked_at=NOW(),source_error=NULL WHERE id=$1",
      [contractId]
    );
    await finishJob(Number(job.id), contractId, "completed");
    return;
  }

  try {
    const source = await fetchVerifiedSource(Number(job.chain_id), String(job.address).trim(), {
      etherscanApiKey: config.ETHERSCAN_API_KEY,
      etherscanBaseUrl: config.ETHERSCAN_API_BASE_URL,
      allowSourcify: false
    });
    if (!source) {
      await db.query(
        "UPDATE contracts SET source_status='not_found',source_checked_at=NOW(),source_error=NULL WHERE id=$1",
        [contractId]
      );
      await finishJob(Number(job.id), contractId, "completed");
      return;
    }

    const bundle = {
      compilerVersion: source.compilerVersion,
      provider: source.provider,
      contractName: source.contractName,
      files: source.files
    };
    const sourceHash = createHash("sha256").update(JSON.stringify(bundle)).digest("hex");
    const taskId = randomUUID();
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE contracts SET is_verified=TRUE,source_status='verified',source_checked_at=NOW(),source_error=NULL WHERE id=$1",
        [contractId]
      );
      const version = await client.query(
        `INSERT INTO contract_versions(contract_id,source_hash,compiler_version,source_bundle,source_provider)
         VALUES($1,$2,$3,$4,$5)
         ON CONFLICT(contract_id,source_hash) WHERE source_hash IS NOT NULL
         DO UPDATE SET source_bundle=EXCLUDED.source_bundle,source_provider=EXCLUDED.source_provider
         RETURNING id`,
        [contractId, sourceHash, source.compilerVersion, JSON.stringify(bundle), source.provider]
      );
      await client.query(
        `INSERT INTO scan_tasks(id,contract_id,contract_version_id,status,reason)
         VALUES($1,$2,$3,'queued','deployment')`,
        [taskId, contractId, version.rows[0].id]
      );
      await client.query(
        "UPDATE source_fetch_jobs SET status='completed',last_error=NULL,finished_at=NOW(),updated_at=NOW() WHERE id=$1",
        [job.id]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    try {
      await scanQueue.add("scan-contract", { taskId }, { jobId: taskId });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await db.query("UPDATE scan_tasks SET status='failed',finished_at=NOW(),error=$2 WHERE id=$1",
        [taskId, `Queue submission failed: ${message}`]);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (job.attempts >= config.SOURCE_FETCH_MAX_ATTEMPTS) {
      await finishJob(Number(job.id), contractId, "failed", message);
    } else {
      await db.query(
        `UPDATE source_fetch_jobs SET status='queued',last_error=$2,
         next_attempt_at=NOW() + ($3 * INTERVAL '1 second'),updated_at=NOW() WHERE id=$1`,
        [job.id, message.slice(0, 2000), config.SOURCE_FETCH_RETRY_DELAY_SECONDS]
      );
      await db.query(
        "UPDATE contracts SET source_status='pending',source_error=$2 WHERE id=$1",
        [contractId, message.slice(0, 2000)]
      );
    }
    console.error("Source retrieval failed", job.address, message);
  }
}

async function shutdown() {
  stopping = true;
  await scanQueue.close();
  await closeDatabase();
  process.exit(0);
}
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());

console.info("Verified-source worker started");
while (!stopping) {
  try {
    const job = await claimJob();
    if (job) {
      await processJob(job);
      if (config.ETHERSCAN_API_KEY && config.SOURCE_FETCH_DELAY_MS > 0) await delay(config.SOURCE_FETCH_DELAY_MS);
    } else {
      await delay(1000);
    }
  } catch (error) {
    console.error("Verified-source worker loop failed", error);
    await delay(3000);
  }
}
