import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development","test","production"]).default("development"),
  API_HOST: z.string().default("0.0.0.0"),
  API_PORT: z.coerce.number().int().positive().default(3000),
  REDIS_URL: z.string().default("redis://127.0.0.1:6379"),
  SCAN_QUEUE_NAME: z.string().default("contract-scans")
});

export const config = schema.parse(process.env);
