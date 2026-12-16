import { setTimeout as delay } from "node:timers/promises";
import { config, getChainRpcUrls } from "./config.js";
import { closeDatabase, db, migrate } from "./database.js";
import { discoverBlockDeployments, RpcClient } from "./chain-discovery.js";
import { getReorgAncestor, getSafeHead } from "./live-monitor-utils.js";

type Chain = "ethereum" | "bsc" | "base";
interface RpcBlock { number: string; hash: string }

const rpcClients = new Map<Chain, RpcClient>();

const chains: Array<{ name: Chain; chainId: number }> = [
  { name: "ethereum", chainId: 1 },
  { name: "bsc", chainId: 56 },
  { name: "base", chainId: 8453 }
];

function blockTag(block: bigint): string {
  return `0x${block.toString(16)}`;
}

async function readBlock(rpc: RpcClient, number: bigint): Promise<RpcBlock> {
  const block = await rpc.call<RpcBlock | null>("eth_getBlockByNumber", [blockTag(number), false]);
  if (!block || !/^0x[0-9a-f]{64}$/i.test(block.hash)) {
    throw new Error(`Could not read canonical block hash at ${number}`);
  }
  return block;
}

async function persistBlock(
  chainId: number,
  blockNumber: bigint,
  blockHash: string,
  traceSupported: boolean,
  deployments: Awaited<ReturnType<typeof discoverBlockDeployments>>["deployments"]
): Promise<void> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    for (const deployment of deployments) {
      const contract = await client.query(
        `INSERT INTO contracts(chain_id,address,is_verified) VALUES($1,$2,FALSE)
         ON CONFLICT(chain_id,address) DO UPDATE SET address=EXCLUDED.address RETURNING id`,
        [chainId, deployment.address]
      );
      await client.query(
        `INSERT INTO contract_deployments(
           contract_id,chain_id,address,creator_address,transaction_hash,block_number,
           transaction_index,creation_method,discovered_by,block_hash,is_canonical
         ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'live-monitor',$9,TRUE)
         ON CONFLICT(chain_id,address,transaction_hash) DO UPDATE SET
           block_hash=EXCLUDED.block_hash,is_canonical=TRUE,
           creation_method=EXCLUDED.creation_method,creator_address=EXCLUDED.creator_address`,
        [contract.rows[0].id, chainId, deployment.address, deployment.creator,
          deployment.transactionHash, deployment.blockNumber.toString(),
          deployment.transactionIndex, deployment.method, blockHash]
      );
      await client.query(
        `INSERT INTO source_fetch_jobs(contract_id,chain_id,address,status)
         VALUES($1,$2,$3,'queued') ON CONFLICT(contract_id) DO NOTHING`,
        [contract.rows[0].id,chainId,deployment.address]
      );
    }
    await client.query(
      `INSERT INTO chain_cursors(chain_id,last_scanned_block,last_scanned_hash,trace_status,updated_at)
       VALUES($1,$2,$3,$4,NOW())
       ON CONFLICT(chain_id) DO UPDATE SET
         last_scanned_block=EXCLUDED.last_scanned_block,
         last_scanned_hash=EXCLUDED.last_scanned_hash,
         trace_status=CASE
           WHEN chain_cursors.trace_status='partial' OR EXCLUDED.trace_status='partial' THEN 'partial'
           WHEN chain_cursors.trace_status='unknown' THEN EXCLUDED.trace_status
           WHEN chain_cursors.trace_status<>EXCLUDED.trace_status THEN 'partial'
           ELSE chain_cursors.trace_status END,
         updated_at=NOW()`,
      [chainId, blockNumber.toString(), blockHash,
        traceSupported ? "supported" : "unsupported"]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function processChain(chain: { name: Chain; chainId: number }): Promise<void> {
  const urls = getChainRpcUrls(chain.name);
  if (!urls.length) return;
  let rpc = rpcClients.get(chain.name);
  if (!rpc) {
    rpc = new RpcClient(urls, fetch, BigInt(chain.chainId));
    rpcClients.set(chain.name, rpc);
  }
  const actualChainId = BigInt(await rpc.call<string>("eth_chainId", []));
  if (actualChainId !== BigInt(chain.chainId)) {
    throw new Error(`RPC chain ID mismatch for ${chain.name}: expected ${chain.chainId}, received ${actualChainId}`);
  }

  const head = BigInt(await rpc.call<string>("eth_blockNumber", []));
  const safeHead = getSafeHead(head, config.LIVE_MONITOR_CONFIRMATIONS);
  const current = await db.query(
    "SELECT last_scanned_block,last_scanned_hash FROM chain_cursors WHERE chain_id=$1",
    [chain.chainId]
  );

  // First activation starts at the current confirmed head. Historical backfill
  // remains an explicit discovery job to avoid an unexpected full-chain scan.
  if (!current.rowCount) {
    const initial = await readBlock(rpc, safeHead);
    await db.query(
      `INSERT INTO chain_cursors(chain_id,last_scanned_block,last_scanned_hash,trace_status)
       VALUES($1,$2,$3,'unknown') ON CONFLICT(chain_id) DO NOTHING`,
      [chain.chainId, safeHead.toString(), initial.hash]
    );
    return;
  }

  let cursor = BigInt(current.rows[0].last_scanned_block);
  const storedHash = current.rows[0].last_scanned_hash as string | null;
  const canonicalCursor = await readBlock(rpc, cursor);
  if (storedHash && canonicalCursor.hash.toLowerCase() !== storedHash.trim().toLowerCase()) {
    const ancestor = getReorgAncestor(cursor, config.LIVE_MONITOR_CONFIRMATIONS);
    const ancestorBlock = await readBlock(rpc, ancestor);
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE contract_deployments SET is_canonical=FALSE WHERE chain_id=$1 AND block_number>$2",
        [chain.chainId, ancestor.toString()]
      );
      await client.query(
        "UPDATE chain_cursors SET last_scanned_block=$2,last_scanned_hash=$3,trace_status='partial',updated_at=NOW() WHERE chain_id=$1",
        [chain.chainId, ancestor.toString(), ancestorBlock.hash]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    console.warn(`Reorg detected on ${chain.name}; rewound cursor from ${cursor} to ${ancestor}`);
    return;
  }

  let processed = 0;
  while (cursor < safeHead && processed < config.LIVE_MONITOR_MAX_BLOCKS_PER_POLL) {
    const next = cursor + 1n;
    const block = await readBlock(rpc, next);
    const discovered = await discoverBlockDeployments((method, params) => rpc.call(method, params), next);
    await persistBlock(chain.chainId, next, block.hash, discovered.traceSupported, discovered.deployments);
    cursor = next;
    processed++;
  }
  if (processed > 0) {
    console.info(`Live monitor ${chain.name}: processed ${processed} blocks through ${cursor}`);
  }
}

await migrate();
let stopping = false;

async function shutdown(): Promise<void> {
  stopping = true;
  await closeDatabase();
  process.exit(0);
}
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());

if (config.LIVE_MONITOR_ENABLED) {
  console.info("Live contract monitor started");
  while (!stopping) {
    for (const chain of chains) {
      if (stopping) break;
      try {
        await processChain(chain);
      } catch (error) {
        console.error(`Live monitor failed for ${chain.name}:`, error);
      }
    }
    if (!stopping) await delay(config.LIVE_MONITOR_POLL_INTERVAL_MS);
  }
} else {
  console.info("Live contract monitor is disabled");
  await closeDatabase();
  process.exit(0);
}
