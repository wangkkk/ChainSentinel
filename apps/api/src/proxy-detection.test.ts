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
