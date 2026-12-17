import { Worker } from "bullmq";
import { Redis } from "ioredis";
import type { EngineResult } from "@chainsentinel/shared";
import type { NormalizedFinding } from "./findings.js";
import { config, getChainNameById } from "./config.js";
import { closeDatabase, db, migrate } from "./database.js";
import { persistEngineResults } from "./findings-repository.js";
import { sendFindingAlerts } from "./alerts.js";

interface ScanJob { taskId: string }

const connection = new Redis(config.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true
});

await migrate();

const worker = new Worker<ScanJob>(
  config.SCAN_QUEUE_NAME,
  async (job) => {
    const taskResult = await db.query(
      `SELECT st.id, st.status, st.analysis_profile, st.contract_id, st.contract_version_id,
              c.chain_id, c.address, cv.source_hash, cv.source_bundle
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

      const customRulesResult = await db.query(
        "SELECT definition FROM custom_rules WHERE enabled = TRUE ORDER BY rule_key"
      );
      const customRules = customRulesResult.rows.map((row) => row.definition);

      const chain = getChainNameById(Number(task.chain_id));
      if (!chain) throw new Error("Unsupported chain ID in scan task: " + task.chain_id);

      const response = await fetch(`${config.SCANNER_URL}/api/v1/scan`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chain,
          address: String(task.address).trim(),
          files,
          compiler_version: task.source_bundle.compilerVersion ?? null,
          contract_name: task.source_bundle.contractName ?? null,
          analysis_profile: task.analysis_profile ?? "standard",
          custom_rules: customRules
        }),
        signal: AbortSignal.timeout(600_000)
      });
      if (!response.ok) throw new Error(`Scanner returned HTTP ${response.status}`);

      const result = await response.json() as {
        status?: "completed" | "blocked" | "failed";
        message?: string;
        engines?: Array<{
          engine: string; version?: string; status: "completed" | "skipped" | "failed";
          duration_ms?: number; findings?: EngineResult["findings"]; error?: string
        }>
      };

      const engines: EngineResult[] = (result.engines ?? []).map((engine) => ({
        engine: engine.engine,
        version: engine.version,
        status: engine.status,
        durationMs: engine.duration_ms ?? 0,
        findings: engine.findings ?? [],
        error: engine.error
      }));

      const client = await db.connect();
      let newFindings: NormalizedFinding[] = [];
      try {
        await client.query("BEGIN");
        newFindings = await persistEngineResults(client, {
          taskId: job.data.taskId,
          contractId: Number(task.contract_id),
          contractVersionId: Number(task.contract_version_id),
          chainId: Number(task.chain_id),
          address: String(task.address).trim(),
          sourceHash: String(task.source_hash),
          engines
        });
        await client.query(
          `UPDATE scan_tasks
           SET status = $2, finished_at = NOW(), error = $3
           WHERE id = $1`,
          [job.data.taskId,
            result.status === "blocked" ? "blocked" : result.status === "failed" ? "failed" : "completed",
            result.status !== "completed" ? (result.message ?? "Scanner did not complete all requested engines.") : null]
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      if (newFindings.length) {
        await sendFindingAlerts({chain: String(task.chain_id), address: String(task.address).trim(), findings: newFindings, settings: config});
      }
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
