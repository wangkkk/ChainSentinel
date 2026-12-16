import { randomUUID, createHash } from "node:crypto";
import Fastify from "fastify";
import { z } from "zod";
import { config } from "./config.js";
import { closeDatabase, db, migrate } from "./database.js";
import { redis, scanQueue } from "./queue.js";

const app = Fastify({ logger: true, bodyLimit: 3 * 1024 * 1024 });

app.get("/health", async (_request, reply) => {
  const redisStatus = redis.status;
  let databaseReady = false;
  try {
    await db.query("SELECT 1");
    databaseReady = true;
  } catch { /* reported as degraded below */ }
  const healthy = redisStatus === "ready" && databaseReady;
  return reply.code(healthy ? 200 : 503).send({
    status: healthy ? "ok" : "degraded",
    service: "api",
    dependencies: { redis: redisStatus, postgres: databaseReady ? "ready" : "unavailable" }
  });
});

app.get("/api/v1/chains", async () => ({
  data: [
    { id: "ethereum", name: "Ethereum", chainId: 1, status: "planned" },
    { id: "bsc", name: "BNB Smart Chain", chainId: 56, status: "planned" },
    { id: "base", name: "Base", chainId: 8453, status: "planned" }
  ]
}));

const sourceFile = z.object({
  path: z.string().min(1).max(240),
  content: z.string().max(512_000)
}).strict();

const scanRequest = z.object({
  chain: z.enum(["ethereum", "bsc", "base"]),
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/, "Invalid EVM address"),
  reason: z.enum(["manual", "deployment", "rescan"]).default("manual"),
  compilerVersion: z.string().max(80).optional(),
  files: z.array(sourceFile).min(1).max(100)
}).strict().superRefine((value, context) => {
  const totalBytes = value.files.reduce((sum, file) => sum + Buffer.byteLength(file.content, "utf8"), 0);
  if (totalBytes > 2 * 1024 * 1024) {
    context.addIssue({ code: "custom", message: "Source bundle exceeds 2 MiB", path: ["files"] });
  }
  const paths = new Set<string>();
  for (const file of value.files) {
    const normalized = file.path.replaceAll("\\", "/");
    if (normalized.startsWith("/") || normalized.split("/").some((part) => part === ".." || part === ".")) {
      context.addIssue({ code: "custom", message: "Source file path must be relative and cannot traverse directories", path: ["files"] });
    }
    if (paths.has(normalized)) {
      context.addIssue({ code: "custom", message: "Duplicate source file path", path: ["files"] });
    }
    paths.add(normalized);
  }
});

app.post("/api/v1/scans", async (request, reply) => {
  const parsed = scanRequest.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: "Invalid request", details: parsed.error.flatten() });
  }

  const input = parsed.data;
  const address = input.address.toLowerCase();
  const chainId = { ethereum: 1, bsc: 56, base: 8453 }[input.chain];
  const sourceBundle = { compilerVersion: input.compilerVersion ?? null, files: input.files };
  const sourceHash = createHash("sha256").update(JSON.stringify(sourceBundle)).digest("hex");
  const taskId = randomUUID();

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const contract = await client.query(
      `INSERT INTO contracts(chain_id, address, is_verified)
       VALUES ($1, $2, FALSE)
       ON CONFLICT(chain_id, address) DO UPDATE SET address = EXCLUDED.address
       RETURNING id`,
      [chainId, address]
    );
    const contractId = contract.rows[0].id as number;
    const version = await client.query(
      `INSERT INTO contract_versions(contract_id, source_hash, compiler_version, source_bundle)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (contract_id, source_hash) WHERE source_hash IS NOT NULL
       DO UPDATE SET source_bundle = EXCLUDED.source_bundle
       RETURNING id`,
      [contractId, sourceHash, input.compilerVersion ?? null, JSON.stringify(sourceBundle)]
    );
    await client.query(
      `INSERT INTO scan_tasks(id, contract_id, contract_version_id, status, reason)
       VALUES ($1, $2, $3, 'queued', $4)`,
      [taskId, contractId, version.rows[0].id, input.reason]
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
    await db.query(
      "UPDATE scan_tasks SET status = 'failed', finished_at = NOW(), error = $2 WHERE id = $1",
      [taskId, `Queue submission failed: ${message}`]
    );
    throw error;
  }

  return reply.code(202).send({ data: { taskId, state: "queued", chain: input.chain, address } });
});

app.get("/api/v1/scans/:taskId", async (request, reply) => {
  const params = z.object({ taskId: z.string().uuid() }).safeParse(request.params);
  if (!params.success) return reply.code(400).send({ error: "Invalid task ID" });

  const result = await db.query(
    `SELECT id, status, reason, created_at, started_at, finished_at, error
     FROM scan_tasks WHERE id = $1`,
    [params.data.taskId]
  );
  if (result.rowCount === 0) return reply.code(404).send({ error: "Scan task not found" });
  return { data: result.rows[0] };
});

app.addHook("onClose", async () => {
  await scanQueue.close();
  await redis.quit();
  await closeDatabase();
});

await migrate();
try {
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
} catch (error) {
  app.log.error(error);
  await closeDatabase();
  process.exit(1);
}
