import Fastify from "fastify";
import { z } from "zod";
import { config } from "./config.js";
import { redis, scanQueue } from "./queue.js";

const app = Fastify({ logger: true });

app.get("/health", async (_request, reply) => {
  const redisStatus = redis.status;
  const healthy = redisStatus === "ready";
  return reply.code(healthy ? 200 : 503).send({
    status: healthy ? "ok" : "degraded",
    service: "api",
    dependencies: { redis: redisStatus }
  });
});

app.get("/api/v1/chains", async () => ({
  data: [
    { id: "ethereum", name: "Ethereum", chainId: 1, status: "planned" },
    { id: "bsc", name: "BNB Smart Chain", chainId: 56, status: "planned" },
    { id: "base", name: "Base", chainId: 8453, status: "planned" }
  ]
}));

const scanRequest = z.object({
  chain: z.enum(["ethereum","bsc","base"]),
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/, "Invalid EVM address"),
  reason: z.enum(["manual","deployment","rescan"]).default("manual")
});

app.post("/api/v1/scans", async (request, reply) => {
  const parsed = scanRequest.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: "Invalid request", details: parsed.error.flatten() });
  }
  const payload = { ...parsed.data, address: parsed.data.address.toLowerCase() };
  const job = await scanQueue.add("scan-contract", payload, {
    jobId: `${payload.chain}:${payload.address}:${Date.now()}`
  });
  return reply.code(202).send({
    data: { taskId: String(job.id), state: "queued", ...payload }
  });
});

app.addHook("onClose", async () => {
  await scanQueue.close();
  await redis.quit();
});

try {
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
