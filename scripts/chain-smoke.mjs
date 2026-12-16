const chains = [
  { name: "ethereum", chainId: 1, url: process.env.ETHEREUM_RPC_URL || "https://ethereum-rpc.publicnode.com" },
  { name: "bsc", chainId: 56, url: process.env.BSC_RPC_URL || "https://bsc-rpc.publicnode.com" },
  { name: "base", chainId: 8453, url: process.env.BASE_RPC_URL || "https://base-rpc.publicnode.com" }
];

async function rpc(url, method) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }),
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  if (payload.error) throw new Error(payload.error.message || "JSON-RPC error");
  return payload.result;
}

let failed = false;
for (const chain of chains) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const [chainHex, blockHex] = await Promise.all([
        rpc(chain.url, "eth_chainId"),
        rpc(chain.url, "eth_blockNumber")
      ]);
      const actualChainId = Number(BigInt(chainHex));
      const blockNumber = BigInt(blockHex);
      if (actualChainId !== chain.chainId) {
        throw new Error(`chain ID mismatch: expected ${chain.chainId}, received ${actualChainId}`);
      }
      if (blockNumber <= 0n) throw new Error("RPC returned an invalid block height");
      console.log(`PASS ${chain.name}: chainId=${actualChainId}, block=${blockNumber}`);
      lastError = undefined;
      break;
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
  if (lastError) {
    failed = true;
    console.error(`FAIL ${chain.name}: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
  }
}
if (failed) process.exitCode = 1;
