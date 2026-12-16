import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development","test","production"]).default("development"),
  API_HOST: z.string().default("0.0.0.0"),
  API_PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url().default("postgresql://chainsentinel:change-me@127.0.0.1:5432/chainsentinel"),
  REDIS_URL: z.string().default("redis://127.0.0.1:6379"),
  SCANNER_URL: z.string().url().default("http://127.0.0.1:8000"),
  SCAN_QUEUE_NAME: z.string().default("contract-scans"),
  SCAN_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1)
});

export const config = schema.parse(process.env);
