export interface SourceFile {
  path: string;
  content: string;
}

export interface VerifiedSourceBundle {
  provider: "sourcify" | "etherscan";
  compilerVersion: string | null;
  contractName: string | null;
  files: SourceFile[];
  match: string | null;
  verifiedAt: string | null;
}

type Fetcher = typeof fetch;
const MAX_FILES = 100;
const MAX_BYTES = 2 * 1024 * 1024;
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;

function safeSourceFiles(sources: unknown): SourceFile[] {
  if (!sources || typeof sources !== "object" || Array.isArray(sources)) return [];
  const files: SourceFile[] = [];
  let totalBytes = 0;
  for (const [rawPath, rawValue] of Object.entries(sources)) {
    const content = typeof rawValue === "string"
      ? rawValue
      : rawValue && typeof rawValue === "object" && "content" in rawValue
        ? (rawValue as { content?: unknown }).content
        : undefined;
    if (typeof content !== "string" || !rawPath.toLowerCase().endsWith(".sol")) continue;
    const path = rawPath.replaceAll("\\", "/");
    const parts = path.split("/");
    if (!path || path.length > 240 || path.startsWith("/") ||
        parts.some(part => !part || part === "." || part === "..") || path.includes("\0")) {
      throw new Error("Verified source contains an unsafe file path");
    }
    totalBytes += Buffer.byteLength(content, "utf8");
    if (totalBytes > MAX_BYTES) throw new Error("Verified source exceeds the 2 MiB source limit");
    files.push({ path, content });
    if (files.length > MAX_FILES) throw new Error("Verified source exceeds the 100-file limit");
  }
  return files;
}

function parseEtherscanSource(value: string, contractName: string): SourceFile[] {
  let parsed: unknown;
  const candidate = value.startsWith("{{") && value.endsWith("}}") ? value.slice(1, -1) : value;
  try { parsed = JSON.parse(candidate); } catch { parsed = null; }
  if (parsed && typeof parsed === "object" && "sources" in parsed) {
    return safeSourceFiles((parsed as { sources: unknown }).sources);
  }
  if (!value.trim()) return [];
  const filename = (contractName || "Contract").replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 180) + ".sol";
  if (Buffer.byteLength(value, "utf8") > MAX_BYTES) throw new Error("Verified source exceeds the 2 MiB source limit");
  return [{ path: filename, content: value }];
}

async function requestJson(url: URL, request: Fetcher): Promise<{ status: number; body: unknown }> {
  const response = await request(url, {
    headers: {
      accept: "application/json",
      "user-agent": "ChainSentinel/0.1 (+https://github.com/wangkkk/ChainSentinel)"
    },
    signal: AbortSignal.timeout(15_000)
  });
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > 4 * 1024 * 1024) throw new Error("Source provider response exceeds the 4 MiB response limit");
  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > 4 * 1024 * 1024) {
    throw new Error("Source provider response exceeds the 4 MiB response limit");
  }
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* provider error body is handled as unavailable */ }
  return { status: response.status, body };
}

function fromSourcify(body: unknown): VerifiedSourceBundle | null {
  if (!body || typeof body !== "object") return null;
  const value = body as Record<string, unknown>;
  const compilation = value.compilation && typeof value.compilation === "object"
    ? value.compilation as Record<string, unknown> : {};
  const sources = compilation.sources ?? value.sources;
  const files = safeSourceFiles(sources);
  if (files.length === 0) return null;
  return {
    provider: "sourcify",
    compilerVersion: typeof compilation.compilerVersion === "string" ? compilation.compilerVersion : null,
    contractName: typeof value.name === "string" ? value.name : null,
    files,
    match: typeof value.match === "string" ? value.match : null,
    verifiedAt: typeof value.verifiedAt === "string" ? value.verifiedAt : null
  };
}

function fromEtherscan(body: unknown): VerifiedSourceBundle | null {
  if (!body || typeof body !== "object") return null;
  const response = body as { status?: string; result?: unknown };
  if (response.status !== "1" || !Array.isArray(response.result) || response.result.length === 0) return null;
  const item = response.result[0] as Record<string, unknown>;
  if (typeof item.SourceCode !== "string") return null;
  const contractName = typeof item.ContractName === "string" ? item.ContractName : "Contract";
  const files = parseEtherscanSource(item.SourceCode, contractName);
  if (files.length === 0) return null;
  return {
    provider: "etherscan",
    compilerVersion: typeof item.CompilerVersion === "string" ? item.CompilerVersion : null,
    contractName,
    files,
    match: "verified",
    verifiedAt: null
  };
}

export async function fetchVerifiedSource(
  chainId: number,
  address: string,
  options: {
    etherscanApiKey?: string;
    sourcifyBaseUrl?: string;
    etherscanBaseUrl?: string;
    request?: Fetcher;
    allowSourcify?: boolean;
  } = {}
): Promise<VerifiedSourceBundle | null> {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error("Invalid chain ID");
  if (!ADDRESS.test(address)) throw new Error("Invalid EVM address");
  const request = options.request ?? fetch;
  const sourcifyBase = options.sourcifyBaseUrl ?? "https://sourcify.dev/server";
  const etherscanBase = options.etherscanBaseUrl ?? "https://api.etherscan.io/v2/api";

  const providerErrors: string[] = [];
  if (options.allowSourcify !== false) {
    try {
      const base = new URL(sourcifyBase);
      const prefix = base.pathname.endsWith("/") ? base.pathname.slice(0, -1) : base.pathname;
      const url = new URL(`${prefix}/v2/contract/${chainId}/${address.toLowerCase()}`, base.origin);
      url.searchParams.set("fields", "all");
      const response = await requestJson(url, request);
      if (response.status === 200) {
        const source = fromSourcify(response.body);
        if (source) return source;
      } else if (response.status === 429 || response.status >= 500) {
        providerErrors.push(`Sourcify HTTP ${response.status}`);
      }
    } catch (error) {
      providerErrors.push(error instanceof Error ? error.message : String(error));
    }
  }

  if (!options.etherscanApiKey) {
    if (providerErrors.length) throw new Error(providerErrors.join("; "));
    return null;
  }
  try {
    const url = new URL(etherscanBase);
    url.searchParams.set("chainid", String(chainId));
    url.searchParams.set("module", "contract");
    url.searchParams.set("action", "getsourcecode");
    url.searchParams.set("address", address);
    url.searchParams.set("apikey", options.etherscanApiKey);
    const response = await requestJson(url, request);
    if (response.status === 429 || response.status >= 500) {
      throw new Error(`Etherscan HTTP ${response.status}`);
    }
    if (response.status !== 200) return null;
    const source = fromEtherscan(response.body);
    if (source) return source;
    if (providerErrors.length) throw new Error(providerErrors.join("; "));
    return null;
  } catch (error) {
    providerErrors.push(error instanceof Error ? error.message : String(error));
    throw new Error(providerErrors.join("; "));
  }
}
