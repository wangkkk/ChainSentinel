import { mkdir, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { config } from "./config.js";
import { closeDatabase, db, migrate } from "./database.js";
import { buildContractsWorkbook } from "./export-workbook.js";

interface ExportJob { exportId: string }
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true });
await migrate();
await mkdir(config.EXPORTS_DIR,{recursive:true});

async function cleanupExpired(): Promise<void> {
  const expired = await db.query("SELECT id FROM export_jobs WHERE status='completed' AND expires_at<=NOW()");
  for (const row of expired.rows) await unlink(path.join(config.EXPORTS_DIR,`${row.id}.xlsx`)).catch(() => undefined);
  await db.query("UPDATE export_jobs SET status='expired',file_size=NULL,updated_at=NOW() WHERE status='completed' AND expires_at<=NOW()");
  const files = await readdir(config.EXPORTS_DIR).catch(() => []);
  const known = await db.query("SELECT id FROM export_jobs WHERE status='completed' AND expires_at>NOW()");
  const keep = new Set(known.rows.map((row) => `${row.id}.xlsx`));
  for (const file of files) if (file.endsWith(".xlsx") && !keep.has(file)) {
    await unlink(path.join(config.EXPORTS_DIR,file)).catch(() => undefined);
  }
}

void cleanupExpired().catch((error) => console.error("Export retention cleanup failed", error));
const cleanupTimer = setInterval(() => {
  void cleanupExpired().catch((error) => console.error("Export retention cleanup failed", error));
}, 60 * 60 * 1000);
cleanupTimer.unref();

const worker = new Worker<ExportJob>(config.EXPORT_QUEUE_NAME, async (job) => {
  const { exportId } = job.data;
  const current = await db.query("SELECT chain_id,status,expires_at FROM export_jobs WHERE id=$1",[exportId]);
  if (!current.rowCount || current.rows[0].status === "expired") return;
  if (new Date(current.rows[0].expires_at).getTime() <= Date.now()) {
    await db.query("UPDATE export_jobs SET status='expired',updated_at=NOW() WHERE id=$1",[exportId]);
    return;
  }
  await db.query("UPDATE export_jobs SET status='running',error=NULL,updated_at=NOW() WHERE id=$1",[exportId]);
  try {
    await cleanupExpired();
    const chainId = current.rows[0].chain_id === null ? null : Number(current.rows[0].chain_id);
    const workbook = await buildContractsWorkbook(chainId,config.EXPORT_MAX_ROWS_PER_SHEET);
    const filePath = path.join(config.EXPORTS_DIR,`${exportId}.xlsx`);
    await writeFile(filePath,workbook,{flag:"wx"});
    const file = await stat(filePath);
    await db.query("UPDATE export_jobs SET status='completed',file_size=$2,error=NULL,updated_at=NOW() WHERE id=$1",
      [exportId,file.size]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.query("UPDATE export_jobs SET status='failed',error=$2,updated_at=NOW() WHERE id=$1",
      [exportId,message.slice(0,4000)]);
    throw error;
  }
},{connection,concurrency:1});

worker.on("completed",(job)=>console.info("Export job completed",job.id));
worker.on("failed",(job,error)=>console.error("Export job failed",job?.id,error.message));
async function shutdown(): Promise<void> {
  clearInterval(cleanupTimer);
  await worker.close();
  await connection.quit();
  await closeDatabase();
  process.exit(0);
}
process.once("SIGINT",()=>void shutdown());
process.once("SIGTERM",()=>void shutdown());
