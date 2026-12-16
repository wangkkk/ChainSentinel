import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { config } from "./config.js";
import { closeDatabase, db, migrate } from "./database.js";

interface ScanJob {
  taskId: string;
}

const connection = new Redis(config.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true
});

await migrate();

const worker = new Worker<ScanJob>(
  config.SCAN_QUEUE_NAME,
  async (job) => {
    const taskResult = await db.query(
      `SELECT st.id, st.status, c.chain_id, c.address, cv.source_bundle
       FROM scan_tasks st
       JOIN contracts c ON c.id = st.contract_id
       LEFT JOIN contract_versions cv ON cv.id = st.contract_version_id
       WHERE st.id = $1`,
      [job.data.taskId]
    );
    const task = taskResult.rows[0];
    if (!task) throw new Error(`Scan task not found: ${job.data.taskId}`);
    if (["completed", "blocked", "cancelled"].includes(task.status)) return;

    const claimed = await db.query(
      `UPDATE scan_tasks SET status = 'running', started_at = COALESCE(started_at, NOW()), error = NULL
       WHERE id = $1 AND status IN ('queued', 'running', 'failed')`,
      [job.data.taskId]
    );
    if (claimed.rowCount === 0) return;

    try {
      const files = task.source_bundle?.files;
      if (!Array.isArray(files) || files.length === 0) {
        await db.query(
          "UPDATE scan_tasks SET status = 'blocked', finished_at = NOW(), error = $2 WHERE id = $1",
          [job.data.taskId, "No source bundle is attached to this task."]
        );
        return;
      }

      const response = await fetch(`${config.SCANNER_URL}/api/v1/scan`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chain: task.chain_id === "1" || task.chain_id === 1 ? "ethereum"
            : task.chain_id === "56" || task.chain_id === 56 ? "bsc" : "base",
          address: String(task.address).trim(),
          files,
          compiler_version: task.source_bundle.compilerVersion ?? null
        }),
        signal: AbortSignal.timeout(30_000)
      });

      if (!response.ok) throw new Error(`Scanner returned HTTP ${response.status}`);

      const result = await response.json() as {
        status?: string;
        message?: string;
        engines?: Array<{engine:string;version?:string;status:string;duration_ms?:number;findings?:unknown[];error?:string}>
      };

      if (result.status !== "completed") {
        await db.query(
          "UPDATE scan_tasks SET status = 'blocked', finished_at = NOW(), error = $2 WHERE id = $1",
          [job.data.taskId, result.message ?? `Scanner status: ${result.status ?? "unknown"}`]
        );
        return;
      }

      for (const engine of result.engines ?? []) {
        await db.query(
          `INSERT INTO scan_results(task_id, engine, engine_version, status, duration_ms, raw_output)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [job.data.taskId, engine.engine, engine.version ?? null, engine.status,
            engine.duration_ms ?? 0, JSON.stringify(engine)]
        );
      }
      await db.query(
        "UPDATE scan_tasks SET status = 'completed', finished_at = NOW() WHERE id = $1",
        [job.data.taskId]
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await db.query(
        "UPDATE scan_tasks SET status = 'failed', finished_at = NOW(), error = $2 WHERE id = $1",
        [job.data.taskId, message.slice(0, 4000)]
      );
      throw error;
    }
  },
  { connection, concurrency: config.SCAN_WORKER_CONCURRENCY }
);

worker.on("completed", (job) => console.info("Scan job completed", job.id));
worker.on("failed", (job, error) => console.error("Scan job failed", job?.id, error.message));

async function shutdown(): Promise<void> {
  await worker.close();
  await connection.quit();
  await closeDatabase();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
