import assert from "node:assert/strict";
import test from "node:test";
import { detectProxy, minimalProxyImplementation, type ReadOnlyRpc } from "./proxy-detection.js";

const proxy = "0x1111111111111111111111111111111111111111";
const implementation = "0x2222222222222222222222222222222222222222";
const beacon = "0x3333333333333333333333333333333333333333";
const zeroWord = "0x" + "0".repeat(64);
const word = (address: string) => "0x" + address.slice(2).padStart(64, "0");

function rpc(values: Record<string, unknown>, errors: string[] = []): ReadOnlyRpc {
  return {
    async call<T>(method: string): Promise<T> {
      if (errors.includes(method)) throw new Error("RPC method unavailable");
      return values[method] as T;
    }
  };
}

test("detects an EIP-1967 implementation slot", async () => {
  const result = await detectProxy(rpc({
    eth_getStorageAt: word(implementation)
  }), proxy);
  assert.deepEqual(result, {
    type: "eip1967",
    implementationAddress: implementation,
    beaconAddress: null
  });
});

test("detects a beacon proxy and resolves implementation()", async () => {
  let storageCalls = 0;
  const fake: ReadOnlyRpc = {
    async call<T>(method: string): Promise<T> {
      if (method === "eth_getStorageAt") {
        storageCalls++;
        return (storageCalls === 1 ? zeroWord : word(beacon)) as T;
      }
      if (method === "eth_call") return word(implementation) as T;
      throw new Error("unexpected method");
    }
  };
  const result = await detectProxy(fake, proxy);
  assert.deepEqual(result, { type: "beacon", implementationAddress: implementation, beaconAddress: beacon });
});

test("detects an EIP-1167 minimal proxy runtime", async () => {
  const bytecode = `0x363d3d373d3d3d363d73${implementation.slice(2)}5af43d82803e903d91602b57fd5bf3`;
  assert.equal(minimalProxyImplementation(bytecode), implementation);
  const result = await detectProxy(rpc({
    eth_getStorageAt: zeroWord,
    eth_getCode: bytecode
  }), proxy);
  assert.deepEqual(result, { type: "minimal-proxy", implementationAddress: implementation, beaconAddress: null });
});

test("does not classify a normal contract as a proxy", async () => {
  const result = await detectProxy(rpc({
    eth_getStorageAt: zeroWord,
    eth_getCode: "0x60006000"
  }), proxy);
  assert.equal(result, null);
});

test("continues when a provider disables storage reads", async () => {
  const result = await detectProxy(rpc({
    eth_getCode: "0x60006000"
  }, ["eth_getStorageAt"]), proxy);
  assert.equal(result, null);
});


const facetA = "0x4444444444444444444444444444444444444444";
const facetB = "0x5555555555555555555555555555555555555555";
const abiWordFor = (value: bigint) => value.toString(16).padStart(64, "0");
const abiAddressArray = (addresses: string[]) => "0x" + abiWordFor(32n) + abiWordFor(BigInt(addresses.length))
  + addresses.map(address => address.slice(2).padStart(64, "0")).join("");
const abiBytes4Array = (selectors: string[]) => "0x" + abiWordFor(32n) + abiWordFor(BigInt(selectors.length))
  + selectors.map(selector => selector.slice(2).padEnd(64, "0")).join("");

test("detects EIP-2535 Diamond facets and their function selectors", async () => {
  const fake: ReadOnlyRpc = {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      if (method === "eth_getStorageAt") return zeroWord as T;
      if (method === "eth_getCode") return "0x60006000" as T;
      if (method === "eth_call") {
        const data = (params[0] as { data: string }).data;
        if (data === "0x52ef6b2c") return abiAddressArray([facetA, facetB]) as T;
        if (data.startsWith("0xadfca15e")) {
          const address = "0x" + data.slice(-40);
          return (address === facetA
            ? abiBytes4Array(["0x12345678", "0xabcdef01"])
            : abiBytes4Array(["0xdeadbeef"])) as T;
        }
      }
      throw new Error("unexpected RPC request");
    }
  };
  const result = await detectProxy(fake, proxy);
  assert.deepEqual(result, {
    type: "diamond",
    implementationAddress: null,
    beaconAddress: null,
    complete: true,
    facets: [
      { address: facetA, selectors: ["0x12345678", "0xabcdef01"] },
      { address: facetB, selectors: ["0xdeadbeef"] }
    ]
  });
});


test("keeps partial Diamond results without marking the facet set complete", async () => {
  const fake: ReadOnlyRpc = {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      if (method === "eth_getStorageAt") return zeroWord as T;
      if (method === "eth_getCode") return "0x60006000" as T;
      if (method === "eth_call") {
        const data = (params[0] as { data: string }).data;
        if (data === "0x52ef6b2c") return abiAddressArray([facetA, facetB]) as T;
        if (data.startsWith("0xadfca15e") && data.endsWith(facetA.slice(2))) {
          return abiBytes4Array(["0x12345678"]) as T;
        }
        throw new Error("temporary facet RPC failure");
      }
      throw new Error("unexpected RPC request");
    }
  };
  const result = await detectProxy(fake, proxy);
  assert.deepEqual(result, {
    type: "diamond",
    implementationAddress: null,
    beaconAddress: null,
    complete: false,
    facets: [{ address: facetA, selectors: ["0x12345678"] }]
  });
});


test("rejects malformed ABI address words with non-zero high padding", async () => {
  const malformed = "0x" + "1".repeat(24) + implementation.slice(2);
  const result = await detectProxy(rpc({ eth_getStorageAt: malformed, eth_getCode: "0x60006000" }), proxy);
  assert.equal(result, null);
});

test("recognizes EIP-1167 clones with appended immutable arguments", async () => {
  const bytecode = `0x363d3d373d3d3d363d73${implementation.slice(2)}5af43d82803e903d91602b57fd5bf3aabbccdd`;
  assert.equal(minimalProxyImplementation(bytecode), implementation);
});

test("rejects malformed bytes4 ABI words instead of accepting truncated selectors", async () => {
  const fake: ReadOnlyRpc = {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      if (method === "eth_getStorageAt") return zeroWord as T;
      if (method === "eth_getCode") return "0x60006000" as T;
      if (method === "eth_call") {
        const data = (params[0] as { data: string }).data;
        if (data === "0x52ef6b2c") return abiAddressArray([facetA]) as T;
        if (data.startsWith("0xadfca15e")) return ("0x" + abiWordFor(32n) + abiWordFor(1n) + "12345678" + "f".repeat(56)) as T;
      }
      throw new Error("unexpected RPC request");
    }
  };
  assert.equal(await detectProxy(fake, proxy), null);
});
