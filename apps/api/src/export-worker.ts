import { mkdir, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { config } from "./config.js";
import { closeDatabase, db, migrate } from "./database.js";
import { buildContractsWorkbook } from "./export-workbook.js";
import { shouldRemoveOrphanExport } from "./export-retention.js";

interface ExportJob { exportId: string }
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true });
await migrate();
await mkdir(config.EXPORTS_DIR,{recursive:true});

async function cleanupExpired(): Promise<void> {
  const expired = await db.query("SELECT id FROM export_jobs WHERE status='completed' AND expires_at<=NOW()");
  for (const row of expired.rows) await unlink(path.join(config.EXPORTS_DIR,`${row.id}.xlsx`)).catch(() => undefined);
  await db.query("UPDATE export_jobs SET status='expired',file_size=NULL,updated_at=NOW() WHERE status='completed' AND expires_at<=NOW()");
  const files = await readdir(config.EXPORTS_DIR).catch(() => []);
  // Keep queued/running files even when a long export crosses its expiry
  // boundary. Completed files are retained only until their download expiry.
  const known = await db.query(
    "SELECT id FROM export_jobs WHERE status IN ('queued','running') OR (status='completed' AND expires_at>NOW())"
  );
  const keep = new Set(known.rows.map((row) => `${row.id}.xlsx`));
  const now = Date.now();
  for (const file of files) {
    const filePath = path.join(config.EXPORTS_DIR,file);
    const metadata = await stat(filePath).catch(() => null);
    if (!metadata?.isFile() || !shouldRemoveOrphanExport(file,metadata.mtimeMs,now,keep)) continue;
    await unlink(filePath).catch(() => undefined);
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
  if (!current.rowCount || ["completed","expired"].includes(current.rows[0].status)) return;
  if (new Date(current.rows[0].expires_at).getTime() <= Date.now()) {
    await db.query("UPDATE export_jobs SET status='expired',file_size=NULL,updated_at=NOW() WHERE id=$1",[exportId]);
    return;
  }
  const started = await db.query(
    "UPDATE export_jobs SET status='running',error=NULL,updated_at=NOW() WHERE id=$1 AND status IN ('queued','running','failed') AND expires_at>NOW() RETURNING id",
    [exportId]
  );
  if (!started.rowCount) return;
  try {
    await cleanupExpired();
    const chainId = current.rows[0].chain_id === null ? null : Number(current.rows[0].chain_id);
    const workbook = await buildContractsWorkbook(chainId,config.EXPORT_MAX_ROWS_PER_SHEET);
    const filePath = path.join(config.EXPORTS_DIR,`${exportId}.xlsx`);
    // A retry may inherit a partial file from a previous failed attempt.
    // The row is already marked running, so it cannot be downloaded now.
    await unlink(filePath).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
    await writeFile(filePath,workbook,{flag:"wx"});
    const file = await stat(filePath);
    const completed = await db.query(
      "UPDATE export_jobs SET status='completed',file_size=$2,error=NULL,updated_at=NOW() WHERE id=$1 AND status='running' AND expires_at>NOW() RETURNING id",
      [exportId,file.size]
    );
    if (!completed.rowCount) {
      await unlink(filePath).catch(() => undefined);
      await db.query(
        "UPDATE export_jobs SET status='expired',file_size=NULL,updated_at=NOW() WHERE id=$1 AND status='running' AND expires_at<=NOW()",
        [exportId]
      );
    }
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
