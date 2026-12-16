export type DeploymentMethod = "create" | "create2" | "internal-create" | "internal-create2";

export interface DiscoveredDeployment {
  address: string;
  creator: string | null;
  transactionHash: string;
  blockNumber: bigint;
  transactionIndex: number;
  method: DeploymentMethod;
}

interface RpcError { code?: number; message?: string }
interface RpcResponse<T> { result?: T; error?: RpcError }

type RpcCall = <T>(method: string, params: unknown[]) => Promise<T>;

const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const HASH = /^0x[a-fA-F0-9]{64}$/;

export class RpcClient {
  private nextId = 1;
  constructor(private readonly url: string, private readonly request: typeof fetch = fetch) {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("RPC URL must use HTTP or HTTPS");
    }
  }

  async call<T>(method: string, params: unknown[]): Promise<T> {
    const response = await this.request(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params }),
      signal: AbortSignal.timeout(20_000)
    });
    if (!response.ok) throw new Error(`RPC HTTP ${response.status}`);
    const payload = await response.json() as RpcResponse<T>;
    if (payload.error) {
      const error = new Error(payload.error.message ?? "JSON-RPC request failed");
      Object.assign(error, { code: payload.error.code });
      throw error;
    }
    if (payload.result === undefined) throw new Error(`RPC ${method} returned no result`);
    return payload.result;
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
  return candidate?.code === -32601 || /method .*not found|does not exist|unsupported/i.test(candidate?.message ?? "");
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
