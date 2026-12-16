import assert from "node:assert/strict";
import test from "node:test";
import { discoverBlockDeployments, RpcClient } from "./chain-discovery.js";

const txHash = `0x${"a".repeat(64)}`;
const created = `0x${"b".repeat(40)}`;
const creator = `0x${"c".repeat(40)}`;
const child = `0x${"d".repeat(40)}`;

test("discovers top-level and internal CREATE deployments and filters empty code", async () => {
  const calls: string[] = [];
  const rpc = async <T>(method: string, params: unknown[]): Promise<T> => {
    calls.push(method);
    const values: Record<string, unknown> = {
      eth_getBlockByNumber: {
        number: "0x64",
        transactions: [{ hash: txHash, from: creator, to: null, transactionIndex: "0x2" }]
      },
      eth_getTransactionReceipt: { contractAddress: created },
      trace_block: [{
        type: "create", action: { from: creator }, result: { address: child },
        transactionHash: txHash, transactionPosition: 2, traceAddress: [0]
      }],
      eth_getCode: params[0] === created.toLowerCase() ? "0x60016000" : "0x"
    };
    return values[method] as T;
  };

  const result = await discoverBlockDeployments(rpc, 100n);
  assert.equal(result.traceSupported, true);
  assert.equal(result.deployments.length, 1);
  assert.equal(result.deployments[0].address, created);
  assert.equal(result.deployments[0].method, "create");
  assert.ok(calls.includes("trace_block"));
});

test("falls back to debug callTracer when parity trace API is unavailable", async () => {
  const rpc = async <T>(method: string): Promise<T> => {
    if (method === "eth_getBlockByNumber") return { number: "0x1", transactions: [] } as T;
    if (method === "trace_block") throw Object.assign(new Error("Method not found"), { code: -32601 });
    if (method === "debug_traceBlockByNumber") return [{
      txHash,
      result: { type: "CALL", calls: [{ type: "CREATE2", from: creator, to: child, calls: [] }] }
    }] as T;
    if (method === "eth_getCode") return "0x6000" as T;
    throw new Error(`Unexpected RPC method: ${method}`);
  };

  const result = await discoverBlockDeployments(rpc, 1n);
  assert.equal(result.traceSupported, true);
  assert.equal(result.deployments.length, 1);
  assert.equal(result.deployments[0].method, "internal-create2");
  assert.equal(result.deployments[0].address, child);
});

test("reports trace limitation without failing top-level discovery", async () => {
  const rpc = async <T>(method: string): Promise<T> => {
    if (method === "eth_getBlockByNumber") return { number: "0x2", transactions: [] } as T;
    if (method === "trace_block" || method === "debug_traceBlockByNumber") {
      throw Object.assign(new Error("Method not found"), { code: -32601 });
    }
    throw new Error(`Unexpected RPC method: ${method}`);
  };
  const result = await discoverBlockDeployments(rpc, 2n);
  assert.equal(result.traceSupported, false);
  assert.deepEqual(result.deployments, []);
});

test("rejects invalid block numbers", async () => {
  await assert.rejects(() => discoverBlockDeployments(async <T>() => null as T, -1n), /cannot be negative/);
});

test("RPC client validates URL and parses JSON-RPC errors", async () => {
  assert.throws(() => new RpcClient("file:///tmp/rpc"), /HTTP or HTTPS/);
  const client = new RpcClient("https://rpc.example", async () => new Response(
    JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "Method not found" } }),
    { status: 200, headers: { "content-type": "application/json" } }
  ));
  await assert.rejects(() => client.call("trace_block", ["0x1"]), /Method not found/);
});


test("RPC client fails over after provider throttling and keeps the healthy endpoint active", async () => {
  let primaryCalls=0;
  let fallbackCalls=0;
  const client=new RpcClient(["https://primary.example","https://fallback.example"],async (url)=>{
    if(url==="https://primary.example"){primaryCalls++;return new Response("busy",{status:503});}
    fallbackCalls++;
    return new Response(JSON.stringify({jsonrpc:"2.0",id:1,result:"0x1"}),{status:200,headers:{"content-type":"application/json"}});
  });
  assert.equal(await client.call("eth_chainId",[]),"0x1");
  assert.equal(await client.call("eth_blockNumber",[]),"0x1");
  assert.equal(primaryCalls,1);
  assert.equal(fallbackCalls,2);
});

test("RPC client rejects a wrong-chain provider and falls back to a matching endpoint", async () => {
  const client=new RpcClient(["https://wrong-chain.example","https://ethereum.example"],async (url)=>{
    const result=String(url).includes("wrong-chain") ? "0x38" : "0x1";
    return new Response(JSON.stringify({jsonrpc:"2.0",id:1,result}),{status:200,headers:{"content-type":"application/json"}});
  },1n);
  assert.equal(await client.call("eth_chainId",[]),"0x1");
});

test("RPC client can fall back when one endpoint does not support trace methods", async () => {
  const client=new RpcClient(["https://no-trace.example","https://trace.example"],async (url)=>{
    if(String(url).includes("no-trace")) return new Response(
      JSON.stringify({jsonrpc:"2.0",id:1,error:{code:-32601,message:"Method not found"}}),
      {status:200,headers:{"content-type":"application/json"}}
    );
    return new Response(JSON.stringify({jsonrpc:"2.0",id:1,result:[]}),{status:200,headers:{"content-type":"application/json"}});
  });
  assert.deepEqual(await client.call("trace_block",["0x1"]),[]);
});

test("RPC client remembers method support per provider but still uses it for other methods", async () => {
  let noTraceCalls = 0;
  let traceCalls = 0;
  const client = new RpcClient(["https://no-trace.example", "https://trace.example"], async (url, init) => {
    const body = JSON.parse(String(init?.body)) as { method: string };
    if (String(url).includes("no-trace")) {
      if (body.method === "trace_block") {
        noTraceCalls++;
        return new Response(JSON.stringify({jsonrpc:"2.0",id:1,error:{code:-32601,message:"Method not found"}}),{status:200});
      }
      return new Response(JSON.stringify({jsonrpc:"2.0",id:1,result:"0x1"}),{status:200});
    }
    traceCalls++;
    return new Response(JSON.stringify({jsonrpc:"2.0",id:1,result:[]}),{status:200});
  });
  assert.deepEqual(await client.call("trace_block",["0x1"]),[]);
  assert.deepEqual(await client.call("trace_block",["0x2"]),[]);
  assert.equal(await client.call("eth_blockNumber",[]),"0x1");
  assert.equal(noTraceCalls,1);
  assert.equal(traceCalls,2);
});
