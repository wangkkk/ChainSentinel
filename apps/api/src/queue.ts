import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { config } from "./config.js";

export const redis = new Redis(config.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true
});

const defaultJobOptions = {
  connection: redis,
  attempts: 3,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: { age: 86400, count: 1000 },
    removeOnFail: { age: 604800, count: 5000 }
};

export const scanQueue = new Queue(config.SCAN_QUEUE_NAME, { connection: redis, defaultJobOptions });
export const discoveryQueue = new Queue(config.DISCOVERY_QUEUE_NAME, { connection: redis, defaultJobOptions });
