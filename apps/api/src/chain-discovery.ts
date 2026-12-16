export type DeploymentMethod = "create" | "create2" | "internal-create" | "internal-create2";

export interface DiscoveredDeployment {
  address: string;
  creator: string | null;
  transactionHash: string;
  blockNumber: bigint;
  transactionIndex: number;
  method: DeploymentMethod;
}

import { setTimeout as delay } from "node:timers/promises";
import { config } from "./config.js";

interface RpcError { code?: number; message?: string }
interface RpcResponse<T> { result?: T; error?: RpcError }

type RpcCall = <T>(method: string, params: unknown[]) => Promise<T>;

const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const HASH = /^0x[a-fA-F0-9]{64}$/;

interface ProviderState {
  nextAllowedAt: number;
  cooldownUntil: number;
  failures: number;
  queue: Promise<void>;
  unsupportedMethods: Set<string>;
}

class RpcTransportError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

export class RpcClient {
  private nextId = 1;
  private nextProvider = 0;
  private readonly urls: string[];
  private readonly providers = new Map<string, ProviderState>();

  constructor(
    urls: string | string[],
    private readonly request: typeof fetch = fetch,
    private readonly expectedChainId?: bigint
  ) {
    this.urls = [...new Set(Array.isArray(urls) ? urls : [urls])];
    if (!this.urls.length) throw new Error("At least one RPC URL is required");
    for (const url of this.urls) {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("RPC URL must use HTTP or HTTPS");
      }
      this.providers.set(url, { nextAllowedAt: 0, cooldownUntil: 0, failures: 0, queue: Promise.resolve(), unsupportedMethods: new Set() });
    }
  }

  private async requestWithLimit(state: ProviderState, url: string, init: RequestInit): Promise<Response> {
    let release!: () => void;
    const previous = state.queue;
    state.queue = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      const wait = state.nextAllowedAt - Date.now();
      if (wait > 0) await delay(wait);
      state.nextAllowedAt = Date.now() + config.RPC_MIN_INTERVAL_MS;
      return await this.request(url, init);
    } finally {
      release();
    }
  }

  private markFailure(state: ProviderState, severe = false): void {
    state.failures++;
    const backoff = Math.min(config.RPC_FAILOVER_COOLDOWN_MS,
      1000 * 2 ** Math.min(state.failures - 1, 5));
    state.cooldownUntil = Date.now() + (severe
      ? Math.min(300_000, config.RPC_FAILOVER_COOLDOWN_MS * 10)
      : backoff);
  }

  async call<T>(method: string, params: unknown[]): Promise<T> {
    let lastError: unknown;
    let attempted = 0;
    let unsupported = 0;
    const now = Date.now();

    for (let offset = 0; offset < this.urls.length; offset++) {
      const index = (this.nextProvider + offset) % this.urls.length;
      const url = this.urls[index];
      const state = this.providers.get(url)!;
      if (state.unsupportedMethods.has(method)) {
        unsupported++;
        continue;
      }
      if (state.cooldownUntil > now) continue;
      attempted++;

      try {
        const response = await this.requestWithLimit(state, url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params }),
          signal: AbortSignal.timeout(20_000)
        });
        if (!response.ok) {
          const error = new RpcTransportError("RPC HTTP " + response.status, response.status);
          if (response.status === 429 || response.status >= 500) {
            this.markFailure(state);
            lastError = error;
            continue;
          }
          throw error;
        }

        let payload: RpcResponse<T>;
        try { payload = await response.json() as RpcResponse<T>; }
        catch { throw new RpcTransportError("RPC returned invalid JSON"); }

        if (payload.error) {
          const error = new Error(payload.error.message ?? "JSON-RPC request failed");
          Object.assign(error, { code: payload.error.code });
          if (payload.error.code === -32601) {
            // Remember method support per endpoint; a missing trace API must not
            // make us retry that endpoint on every block or disable its other methods.
            state.unsupportedMethods.add(method);
            unsupported++;
            lastError = error;
            continue;
          }
          if (payload.error.code === -32005 || /rate.?limit|too many requests|quota exceeded|temporarily unavailable/i.test(error.message)) {
            this.markFailure(state);
            lastError = error;
            continue;
          }
          throw error;
        }
        if (payload.result === undefined) throw new RpcTransportError("RPC " + method + " returned no result");

        if (method === "eth_chainId" && this.expectedChainId !== undefined) {
          let actual: bigint;
          try { actual = BigInt(String(payload.result)); }
          catch { throw new RpcTransportError("RPC returned an invalid chain ID"); }
          if (actual !== this.expectedChainId) {
            const error = new Error("RPC chain ID mismatch: expected " + this.expectedChainId + ", received " + actual);
            this.markFailure(state, true);
            lastError = error;
            continue;
          }
        }

        state.failures = 0;
        state.cooldownUntil = 0;
        this.nextProvider = (index + 1) % this.urls.length;
        return payload.result;
      } catch (error) {
        if (error instanceof RpcTransportError) {
          if (error.status !== undefined && error.status < 500 && error.status !== 429) throw error;
          this.markFailure(state);
          lastError = error;
          continue;
        }
        const message = error instanceof Error ? error.message : String(error);
        if (/fetch failed|timeout|timed out|socket|network|ECONNRESET|EAI_AGAIN|AbortError/i.test(message)) {
          this.markFailure(state);
          lastError = error;
          continue;
        }
        throw error;
      }
    }

    if (attempted === 0) {
      if (unsupported === this.urls.length) throw new Error("None of the configured RPC providers support " + method);
      throw new Error("All RPC providers are cooling down; retry on the next poll");
    }
    const detail = lastError instanceof Error ? lastError.message : String(lastError ?? "no provider returned a result");
    throw new Error("All configured RPC providers failed for " + method + ": " + detail);
  }
}

interface RpcTransaction {
  hash: string;
  from: string;
  to: string | null;
  transactionIndex: string;
}
interface RpcBlock {
  number: string;
  transactions: RpcTransaction[];
}
interface RpcReceipt {
  contractAddress: string | null;
}
interface ParityTrace {
  type?: string;
  action?: { from?: string };
  result?: { address?: string };
  transactionHash?: string;
  transactionPosition?: number;
  traceAddress?: number[];
}
interface CallFrame {
  type?: string;
  from?: string;
  to?: string;
  calls?: CallFrame[];
}
interface DebugTrace {
  txHash?: string;
  result?: CallFrame;
}

function isUnsupportedMethod(error: unknown): boolean {
  const candidate = error as { code?: number; message?: string };
  return candidate?.code === -32601 || /method .*not found|method .*not supported|does not exist|unsupported/i.test(candidate?.message ?? "");
}

function validAddress(value: unknown): value is string {
  return typeof value === "string" && ADDRESS.test(value) && !/^0x0{40}$/i.test(value);
}

function parseBlockNumber(value: string): bigint {
  return BigInt(value);
}

function collectCallFrames(frame: CallFrame, txHash: string, blockNumber: bigint, transactionIndex: number, output: DiscoveredDeployment[]): void {
  const type = frame.type?.toUpperCase();
  if ((type === "CREATE" || type === "CREATE2") && validAddress(frame.to)) {
    output.push({
      address: frame.to.toLowerCase(),
      creator: validAddress(frame.from) ? frame.from.toLowerCase() : null,
      transactionHash: txHash,
      blockNumber,
      transactionIndex,
      method: type === "CREATE2" ? "internal-create2" : "internal-create"
    });
  }
  for (const child of frame.calls ?? []) collectCallFrames(child, txHash, blockNumber, transactionIndex, output);
}

async function readTraces(rpc: RpcCall, blockTag: string, blockNumber: bigint): Promise<{ deployments: DiscoveredDeployment[]; traceSupported: boolean }> {
  try {
    const traces = await rpc<ParityTrace[]>("trace_block", [blockTag]);
    const deployments: DiscoveredDeployment[] = [];
    for (const trace of traces) {
      if (trace.type !== "create" || !validAddress(trace.result?.address) || !HASH.test(trace.transactionHash ?? "")) continue;
      const traceAddress = trace.traceAddress ?? [];
      deployments.push({
        address: trace.result!.address!.toLowerCase(),
        creator: validAddress(trace.action?.from) ? trace.action!.from!.toLowerCase() : null,
        transactionHash: trace.transactionHash!,
        blockNumber,
        transactionIndex: trace.transactionPosition ?? 0,
        method: traceAddress.length === 0 ? "create" : "internal-create"
      });
    }
    return { deployments, traceSupported: true };
  } catch (error) {
    if (!isUnsupportedMethod(error)) throw error;
  }

  try {
    const traces = await rpc<DebugTrace[]>("debug_traceBlockByNumber", [blockTag, { tracer: "callTracer", timeout: "15s" }]);
    const deployments: DiscoveredDeployment[] = [];
    for (const trace of traces) {
      if (!trace.txHash || !HASH.test(trace.txHash) || !trace.result) continue;
      collectCallFrames(trace.result, trace.txHash, blockNumber, 0, deployments);
    }
    return { deployments, traceSupported: true };
  } catch (error) {
    if (isUnsupportedMethod(error)) return { deployments: [], traceSupported: false };
    throw error;
  }
}

/**
 * Discovers contract creations in one block. Top-level CREATE transactions are
 * obtained from receipts; internal CREATE/CREATE2 operations require trace RPC.
 * A deployment is returned only when eth_getCode confirms non-empty runtime code.
 */
export async function discoverBlockDeployments(
  rpc: RpcCall,
  blockNumber: bigint
): Promise<{ deployments: DiscoveredDeployment[]; traceSupported: boolean }> {
  if (blockNumber < 0n) throw new Error("Block number cannot be negative");
  const blockTag = `0x${blockNumber.toString(16)}`;
  const block = await rpc<RpcBlock | null>("eth_getBlockByNumber", [blockTag, true]);
  if (!block) throw new Error(`Block ${blockNumber} was not found`);

  const candidates: DiscoveredDeployment[] = [];
  for (const tx of block.transactions) {
    if (!HASH.test(tx.hash) || !validAddress(tx.from)) continue;
    if (tx.to !== null) continue;
    const receipt = await rpc<RpcReceipt>("eth_getTransactionReceipt", [tx.hash]);
    if (!validAddress(receipt.contractAddress)) continue;
    candidates.push({
      address: receipt.contractAddress.toLowerCase(),
      creator: tx.from.toLowerCase(),
      transactionHash: tx.hash,
      blockNumber,
      transactionIndex: Number.parseInt(tx.transactionIndex, 16),
      method: "create"
    });
  }

  const traced = await readTraces(rpc, blockTag, blockNumber);
  candidates.push(...traced.deployments);

  const unique = new Map<string, DiscoveredDeployment>();
  for (const item of candidates) unique.set(item.address, item);
  const deployments: DiscoveredDeployment[] = [];
  for (const item of unique.values()) {
    const code = await rpc<string>("eth_getCode", [item.address, blockTag]);
    if (typeof code === "string" && /^0x0*$/i.test(code)) continue;
    if (typeof code !== "string" || !/^0x[0-9a-f]+$/i.test(code)) continue;
    deployments.push(item);
  }
  return { deployments, traceSupported: traced.traceSupported };
}
