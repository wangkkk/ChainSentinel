export type ProxyType = "eip1967" | "beacon" | "minimal-proxy";

export interface ProxyInfo {
  type: ProxyType;
  implementationAddress: string;
  beaconAddress: string | null;
}

export interface ReadOnlyRpc {
  call<T>(method: string, params: unknown[]): Promise<T>;
}

const IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const BEACON_SLOT = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function addressFromWord(value: unknown): string | null {
  if (typeof value !== "string" || !/^0x[0-9a-f]{64}$/i.test(value)) return null;
  const address = `0x${value.slice(-40)}`.toLowerCase();
  return address === ZERO_ADDRESS ? null : address;
}

export function minimalProxyImplementation(bytecode: string): string | null {
  if (typeof bytecode !== "string") return null;
  const code = bytecode.toLowerCase();
  const patterns = [
    /^0x363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3$/,
    /^0x3d3d3d3d363d3d37363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3$/
  ];
  for (const pattern of patterns) {
    const match = code.match(pattern);
    if (match && match[1] !== "0000000000000000000000000000000000000000") {
      return `0x${match[1]}`;
    }
  }
  return null;
}

export async function detectProxy(rpc: ReadOnlyRpc, proxyAddress: string): Promise<ProxyInfo | null> {
  if (!/^0x[a-fA-F0-9]{40}$/.test(proxyAddress)) throw new Error("Invalid proxy address");
  const proxy = proxyAddress.toLowerCase();

  try {
    const word = await rpc.call<string>("eth_getStorageAt", [proxy, IMPLEMENTATION_SLOT, "latest"]);
    const implementation = addressFromWord(word);
    if (implementation && implementation !== proxy) {
      return { type: "eip1967", implementationAddress: implementation, beaconAddress: null };
    }
  } catch {
    // Some RPC providers disable storage reads; continue with other patterns.
  }

  try {
    const word = await rpc.call<string>("eth_getStorageAt", [proxy, BEACON_SLOT, "latest"]);
    const beacon = addressFromWord(word);
    if (beacon && beacon !== proxy) {
      const result = await rpc.call<string>("eth_call", [{ to: beacon, data: "0x5c60da1b" }, "latest"]);
      const implementation = addressFromWord(result);
      if (implementation && implementation !== proxy && implementation !== beacon) {
        return { type: "beacon", implementationAddress: implementation, beaconAddress: beacon };
      }
    }
  } catch {
    // A missing beacon implementation() response is not enough to claim a proxy.
  }

  try {
    const code = await rpc.call<string>("eth_getCode", [proxy, "latest"]);
    const implementation = minimalProxyImplementation(code);
    if (implementation && implementation !== proxy) {
      return { type: "minimal-proxy", implementationAddress: implementation, beaconAddress: null };
    }
  } catch {
    // Code retrieval can be unavailable on restricted RPC endpoints.
  }
  return null;
}
