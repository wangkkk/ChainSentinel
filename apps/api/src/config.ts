import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development","test","production"]).default("development"),
  SERVICE_ROLE: z.enum(["api","worker"]).default("api"),
  API_HOST: z.string().default("0.0.0.0"),
  API_PORT: z.coerce.number().int().positive().default(3000),
  API_ACCESS_TOKEN: z.string().default(""),
  BOOTSTRAP_ADMIN_EMAIL: z.string().default(""),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().default(""),
  AUTH_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(12),
  AUTH_ENCRYPTION_KEY: z.string().default(""),
  AUTH_LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(100).default(10),
  AUTH_LOGIN_IP_MAX_ATTEMPTS: z.coerce.number().int().min(5).max(500).default(40),
  AUTH_LOGIN_WINDOW_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  DATABASE_URL: z.string().url().default("postgresql://chainsentinel:change-me@127.0.0.1:5432/chainsentinel"),
  REDIS_URL: z.string().default("redis://127.0.0.1:6379"),
  SCANNER_URL: z.string().url().default("http://127.0.0.1:8000"),
  SCAN_QUEUE_NAME: z.string().default("contract-scans"),
  SCAN_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1),
  DISCOVERY_QUEUE_NAME: z.string().default("contract-discovery"),
  EXPORT_QUEUE_NAME: z.string().default("contract-exports"),
  FUZZ_QUEUE_NAME: z.string().default("contract-fuzzing"),
  FUZZ_TASK_TIMEOUT_SECONDS: z.coerce.number().int().min(30).max(600).default(420),
  EXPORTS_DIR: z.string().default("/data/exports"),
  EXPORT_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
  EXPORT_MAX_ROWS_PER_SHEET: z.coerce.number().int().min(10000).max(500000).default(100000),
  RESEND_API_KEY: z.string().default(""),
  EMAIL_FROM: z.string().default(""),
  EMAIL_VERIFICATION_REQUIRED: z.enum(["true","false"]).default("false").transform(value => value === "true"),
  EMAIL_VERIFICATION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  WEB_BASE_URL: z.string().url().default("http://localhost:3001"),
  TELEGRAM_BOT_TOKEN: z.string().default(""),
  TELEGRAM_DEFAULT_CHAT_ID: z.string().default(""),
  ALERTS_ENABLED: z.enum(["true","false"]).default("false").transform(value=>value==="true"),
  ALERT_EMAIL_TO: z.string().default(""),
  ALERT_TELEGRAM_CHAT_ID: z.string().default(""),
  ALERT_MIN_SEVERITY: z.enum(["critical","high","medium","low"]).default("high"),
  DISCOVERY_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
  DISCOVERY_BLOCK_DELAY_MS: z.coerce.number().int().min(0).max(10000).default(100),
  RPC_MIN_INTERVAL_MS: z.coerce.number().int().min(0).max(5000).default(100),
  RPC_FAILOVER_COOLDOWN_MS: z.coerce.number().int().min(1000).max(300000).default(30000),
  LIVE_MONITOR_ENABLED: z.enum(["true","false"]).default("true").transform(value => value === "true"),
  LIVE_MONITOR_POLL_INTERVAL_MS: z.coerce.number().int().min(3000).max(300000).default(15000),
  LIVE_MONITOR_CONFIRMATIONS: z.coerce.number().int().min(0).max(10000).default(12),
  LIVE_MONITOR_MAX_BLOCKS_PER_POLL: z.coerce.number().int().min(1).max(500).default(20),
  SOURCIFY_API_BASE_URL: z.string().url().default("https://sourcify.dev/server"),
  ETHERSCAN_API_BASE_URL: z.string().url().default("https://api.etherscan.io/v2/api"),
  ETHERSCAN_API_KEY: z.string().default(""),
  SOURCE_FETCH_DELAY_MS: z.coerce.number().int().min(0).max(60000).default(1200),
  SOURCE_FETCH_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  SOURCE_FETCH_RETRY_DELAY_SECONDS: z.coerce.number().int().min(1).max(3600).default(30),
  ETHEREUM_RPC_URL: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
  BSC_RPC_URL: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
  BASE_RPC_URL: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
  POLYGON_RPC_URL: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
  ARBITRUM_RPC_URL: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
  OPTIMISM_RPC_URL: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
  AVALANCHE_RPC_URL: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
  ETHEREUM_RPC_URLS: z.string().default("").transform(value=>value.split(",").map(url=>url.trim()).filter(Boolean)).pipe(z.array(z.string().url())),
  BSC_RPC_URLS: z.string().default("").transform(value=>value.split(",").map(url=>url.trim()).filter(Boolean)).pipe(z.array(z.string().url())),
  BASE_RPC_URLS: z.string().default("").transform(value=>value.split(",").map(url=>url.trim()).filter(Boolean)).pipe(z.array(z.string().url())),
  POLYGON_RPC_URLS: z.string().default("").transform(value=>value.split(",").map(url=>url.trim()).filter(Boolean)).pipe(z.array(z.string().url())),
  ARBITRUM_RPC_URLS: z.string().default("").transform(value=>value.split(",").map(url=>url.trim()).filter(Boolean)).pipe(z.array(z.string().url())),
  OPTIMISM_RPC_URLS: z.string().default("").transform(value=>value.split(",").map(url=>url.trim()).filter(Boolean)).pipe(z.array(z.string().url())),
  AVALANCHE_RPC_URLS: z.string().default("").transform(value=>value.split(",").map(url=>url.trim()).filter(Boolean)).pipe(z.array(z.string().url()))
});

export const config = schema.superRefine((value, context) => {
  if ((value.BOOTSTRAP_ADMIN_EMAIL === "") !== (value.BOOTSTRAP_ADMIN_PASSWORD === "")) {
    context.addIssue({ code: "custom", path: ["BOOTSTRAP_ADMIN_PASSWORD"], message: "Bootstrap admin email and password must be configured together" });
  }
  if (value.BOOTSTRAP_ADMIN_EMAIL && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.BOOTSTRAP_ADMIN_EMAIL)) {
    context.addIssue({ code: "custom", path: ["BOOTSTRAP_ADMIN_EMAIL"], message: "Bootstrap admin email is invalid" });
  }
  if (value.EMAIL_VERIFICATION_REQUIRED && (!value.RESEND_API_KEY || !value.EMAIL_FROM)) {
    context.addIssue({ code:"custom",path:["EMAIL_VERIFICATION_REQUIRED"],message:"Email verification requires RESEND_API_KEY and EMAIL_FROM" });
  }
  const alertRecipients = value.ALERT_EMAIL_TO.split(/[;,]/).map((item) => item.trim()).filter(Boolean);
  if (alertRecipients.length > 10 || alertRecipients.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    context.addIssue({ code:"custom",path:["ALERT_EMAIL_TO"],message:"ALERT_EMAIL_TO must contain at most 10 valid email addresses" });
  }
  if (value.ALERTS_ENABLED && !(
    (alertRecipients.length > 0 && value.RESEND_API_KEY && value.EMAIL_FROM) ||
    (value.ALERT_TELEGRAM_CHAT_ID && value.TELEGRAM_BOT_TOKEN)
  )) {
    context.addIssue({ code:"custom",path:["ALERTS_ENABLED"],message:"Enabled internal alerts require a configured operator email or Telegram destination and its provider credentials" });
  }
  if (value.AUTH_ENCRYPTION_KEY && Buffer.from(value.AUTH_ENCRYPTION_KEY,"base64").length !== 32) {
    context.addIssue({ code:"custom",path:["AUTH_ENCRYPTION_KEY"],message:"AUTH_ENCRYPTION_KEY must be a base64-encoded 32-byte key" });
  }
  if (value.NODE_ENV === "production" && value.BOOTSTRAP_ADMIN_PASSWORD && value.BOOTSTRAP_ADMIN_PASSWORD.length < 16) {
    context.addIssue({ code: "custom", path: ["BOOTSTRAP_ADMIN_PASSWORD"], message: "Bootstrap admin password must contain at least 16 characters" });
  }
  if (value.NODE_ENV === "production" && value.SERVICE_ROLE === "api" && value.API_ACCESS_TOKEN.length < 32) {
    context.addIssue({ code: "custom", path: ["API_ACCESS_TOKEN"], message: "API_ACCESS_TOKEN must contain at least 32 characters in production" });
  }
}).parse(process.env);

export const SUPPORTED_CHAIN_IDS = [
  "ethereum", "bsc", "base", "polygon", "arbitrum", "optimism", "avalanche"
] as const;

export const SUPPORTED_CHAINS = [
  { id: "ethereum", name: "Ethereum", chainId: 1 },
  { id: "bsc", name: "BNB Smart Chain", chainId: 56 },
  { id: "base", name: "Base", chainId: 8453 },
  { id: "polygon", name: "Polygon PoS", chainId: 137 },
  { id: "arbitrum", name: "Arbitrum One", chainId: 42161 },
  { id: "optimism", name: "OP Mainnet", chainId: 10 },
  { id: "avalanche", name: "Avalanche C-Chain", chainId: 43114 }
] as const;

export type SupportedChain = typeof SUPPORTED_CHAIN_IDS[number];

export function getChainId(chain: SupportedChain): number {
  const item = SUPPORTED_CHAINS.find(candidate => candidate.id === chain);
  if (!item) throw new Error("Unsupported chain: " + chain);
  return item.chainId;
}

export function getChainNameById(chainId: number): SupportedChain | undefined {
  return SUPPORTED_CHAINS.find(candidate => candidate.chainId === chainId)?.id;
}

export function getChainRpcUrls(chain: SupportedChain): string[] {
  const configured = {
    ethereum: [...config.ETHEREUM_RPC_URLS, config.ETHEREUM_RPC_URL],
    bsc: [...config.BSC_RPC_URLS, config.BSC_RPC_URL],
    base: [...config.BASE_RPC_URLS, config.BASE_RPC_URL],
    polygon: [...config.POLYGON_RPC_URLS, config.POLYGON_RPC_URL],
    arbitrum: [...config.ARBITRUM_RPC_URLS, config.ARBITRUM_RPC_URL],
    optimism: [...config.OPTIMISM_RPC_URLS, config.OPTIMISM_RPC_URL],
    avalanche: [...config.AVALANCHE_RPC_URLS, config.AVALANCHE_RPC_URL]
  }[chain];
  return [...new Set(configured.filter((url): url is string => Boolean(url)))];
}

export function getChainRpcUrl(chain: SupportedChain): string | undefined {
  return getChainRpcUrls(chain)[0];
}

export const SUPPORTED_SOLIDITY_VERSIONS = [
  "0.4.26", "0.5.17", "0.6.12", "0.7.6", "0.8.0", "0.8.17",
  "0.8.20", "0.8.24", "0.8.26", "0.8.28", "0.8.29", "0.8.30"
] as const;

export function normalizeSolidityVersion(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = value.trim().match(/^v?(\d+\.\d+\.\d+)(?:\+commit\.[0-9a-fA-F]+)?$/);
  return match?.[1] ?? null;
}

export function isSupportedSolidityVersion(value: string | null | undefined): boolean {
  const normalized = normalizeSolidityVersion(value);
  return normalized !== null && (SUPPORTED_SOLIDITY_VERSIONS as readonly string[]).includes(normalized);
}
