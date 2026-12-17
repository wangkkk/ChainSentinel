const chains = [
  {
    name: "ethereum", chainId: 1,
    urls: [process.env.ETHEREUM_RPC_URL, "https://ethereum-rpc.publicnode.com", "https://eth.llamarpc.com"].filter(Boolean)
  },
  {
    name: "bsc", chainId: 56,
    urls: [process.env.BSC_RPC_URL, "https://bsc-dataseed.binance.org", "https://bsc.publicnode.com", "https://1rpc.io/bnb"].filter(Boolean)
  },
  {
    name: "base", chainId: 8453,
    urls: [process.env.BASE_RPC_URL, "https://base-rpc.publicnode.com", "https://mainnet.base.org"].filter(Boolean)
  },
  {
    name: "polygon", chainId: 137,
    urls: [process.env.POLYGON_RPC_URL, "https://polygon-bor-rpc.publicnode.com", "https://polygon-rpc.com"].filter(Boolean)
  },
  {
    name: "arbitrum", chainId: 42161,
    urls: [process.env.ARBITRUM_RPC_URL, "https://arbitrum-one-rpc.publicnode.com", "https://arb1.arbitrum.io/rpc"].filter(Boolean)
  },
  {
    name: "optimism", chainId: 10,
    urls: [process.env.OPTIMISM_RPC_URL, "https://optimism-rpc.publicnode.com", "https://mainnet.optimism.io"].filter(Boolean)
  },
  {
    name: "avalanche", chainId: 43114,
    urls: [process.env.AVALANCHE_RPC_URL, "https://avalanche-c-chain-rpc.publicnode.com", "https://api.avax.network/ext/bc/C/rpc"].filter(Boolean)
  }
];

async function rpc(url, method) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  if (payload.error) throw new Error(payload.error.message || "JSON-RPC error");
  return payload.result;
}

let failed = false;
for (const chain of chains) {
  let lastError;
  let passed = false;
  const urls = [...new Set(chain.urls)];
  for (const url of urls) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const [chainHex, blockHex] = await Promise.all([
          rpc(url, "eth_chainId"),
          rpc(url, "eth_blockNumber")
        ]);
        const actualChainId = Number(BigInt(chainHex));
        const blockNumber = BigInt(blockHex);
        if (actualChainId !== chain.chainId) {
          throw new Error(`chain ID mismatch: expected ${chain.chainId}, received ${actualChainId}`);
        }
        if (blockNumber <= 0n) throw new Error("RPC returned an invalid block height");
        console.log(`PASS ${chain.name}: chainId=${actualChainId}, block=${blockNumber}, provider=${new URL(url).hostname}`);
        passed = true;
        break;
      } catch (error) {
        lastError = error;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
    if (passed) break;
  }
  if (!passed) {
    failed = true;
    console.error(`FAIL ${chain.name}: all ${urls.length} RPC endpoints failed; last error: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
  }
}
if (failed) process.exitCode = 1;
