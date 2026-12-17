export type ProxyFacet = { address: string; selectors: string[] };

export type ProxyInfo =
  | { type: "eip1967" | "beacon" | "minimal-proxy"; implementationAddress: string; beaconAddress: string | null }
  | { type: "diamond"; implementationAddress: null; beaconAddress: null; facets: ProxyFacet[]; complete: boolean };

export interface ReadOnlyRpc {
  call<T>(method: string, params: unknown[]): Promise<T>;
}

const IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const BEACON_SLOT = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const DIAMOND_FACET_ADDRESSES = "0x52ef6b2c";
const DIAMOND_FACET_SELECTORS = "0xadfca15e";

function addressFromWord(value: unknown): string | null {
  if (typeof value !== "string" || !/^0x[0-9a-f]{64}$/i.test(value)) return null;
  // ABI/storage addresses must be left-padded with twelve zero bytes.
  if (!/^0x0{24}[0-9a-f]{40}$/i.test(value)) return null;
  const address = `0x${value.slice(-40)}`.toLowerCase();
  return address === ZERO_ADDRESS ? null : address;
}


function abiWord(data: string, index: number): string | null {
  if (!/^0x(?:[0-9a-f]{64})+$/i.test(data)) return null;
  const word = data.slice(2 + index * 64, 2 + (index + 1) * 64);
  return word.length === 64 ? word : null;
}

function dynamicArrayOffset(data: string): { start: number; length: number } | null {
  const offsetWord = abiWord(data, 0);
  if (!offsetWord) return null;
  const offset = Number(BigInt("0x" + offsetWord));
  if (!Number.isSafeInteger(offset) || offset < 32 || offset % 32 !== 0) return null;
  const lengthWord = abiWord(data, offset / 32);
  if (!lengthWord) return null;
  const length = Number(BigInt("0x" + lengthWord));
  if (!Number.isSafeInteger(length) || length < 0 || length > 256) return null;
  return { start: offset / 32 + 1, length };
}

function decodeAddressArray(data: string): string[] | null {
  const array = dynamicArrayOffset(data);
  if (!array) return null;
  const addresses: string[] = [];
  for (let i = 0; i < array.length; i++) {
    const word = abiWord(data, array.start + i);
    const address = word ? addressFromWord("0x" + word) : null;
    if (!address) return null;
    addresses.push(address);
  }
  return addresses;
}

function decodeBytes4Array(data: string): string[] | null {
  const array = dynamicArrayOffset(data);
  if (!array) return null;
  const selectors: string[] = [];
  for (let i = 0; i < array.length; i++) {
    const word = abiWord(data, array.start + i);
    if (!word || !/^[0-9a-f]{8}0{56}$/i.test(word)) return null;
    const selector = "0x" + word.slice(0, 8).toLowerCase();
    if (selector !== "0x00000000") selectors.push(selector);
  }
  return [...new Set(selectors)];
}

async function detectDiamond(rpc: ReadOnlyRpc, proxy: string): Promise<ProxyInfo | null> {
  try {
    const encoded = await rpc.call<string>("eth_call", [
      { to: proxy, data: DIAMOND_FACET_ADDRESSES }, "latest"
    ]);
    const addresses = decodeAddressArray(encoded);
    if (!addresses || addresses.length === 0) return null;
    const facets: ProxyFacet[] = [];
    const uniqueAddresses = [...new Set(addresses)];
    let complete = uniqueAddresses.length <= 128;
    for (const address of uniqueAddresses.slice(0, 128)) {
      try {
        const data = DIAMOND_FACET_SELECTORS + address.slice(2).padStart(64, "0");
        const result = await rpc.call<string>("eth_call", [{ to: proxy, data: data }, "latest"]);
        const selectors = decodeBytes4Array(result);
        if (selectors === null) complete = false;
        else if (selectors.length) facets.push({ address: address, selectors: selectors });
      } catch {
        complete = false;
        // Keep other readable facets when one facet call fails.
      }
    }
    if (facets.length === 0) return null;
    return { type: "diamond", implementationAddress: null, beaconAddress: null, facets: facets, complete: complete };
  } catch {
    return null;
  }
}

export function minimalProxyImplementation(bytecode: string): string | null {
  if (typeof bytecode !== "string") return null;
  const code = bytecode.toLowerCase();
  const patterns = [
    /^0x363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3(?:[0-9a-f]*)$/,
    /^0x3d3d3d3d363d3d37363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3(?:[0-9a-f]*)$/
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
  return detectDiamond(rpc, proxy);
}
