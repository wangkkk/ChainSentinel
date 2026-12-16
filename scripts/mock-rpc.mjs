import { createServer } from "node:http";

const historicalContract = "0x1111111111111111111111111111111111111111";
const liveContract = "0x3333333333333333333333333333333333333333";
const creator = "0x2222222222222222222222222222222222222222";
const historicalTx = "0x" + "a".repeat(64);
const liveTx = "0x" + "b".repeat(64);
const implementation = "0x4444444444444444444444444444444444444444";
const zeroWord = "0x" + "0".repeat(64);
const minimalProxy = "0x363d3d373d3d3d363d73" + implementation.slice(2) + "5af43d82803e903d91602b57fd5bf3";
let head = 100;
let headReads = 0;

const server = createServer(async (request, response) => {
  if (request.method !== "POST") {
    response.writeHead(405).end();
    return;
  }
  let body = "";
  for await (const chunk of request) body += chunk;
  let payload;
  try { payload = JSON.parse(body); }
  catch { response.writeHead(400).end(); return; }

  let result;
  switch (payload.method) {
    case "eth_chainId":
      result = "0x1";
      break;
    case "eth_blockNumber":
      if (headReads++ > 0) head = Math.min(head + 1, 102);
      result = `0x${head.toString(16)}`;
      break;
    case "eth_getBlockByNumber": {
      const tag = payload.params[0];
      const blockNumber = Number.parseInt(tag, 16);
      const transactions = blockNumber === 100 ? [{
        hash: historicalTx, from: creator, to: null, transactionIndex: "0x0"
      }] : blockNumber === 102 ? [{
        hash: liveTx, from: creator, to: null, transactionIndex: "0x0"
      }] : [];
      result = {
        number: tag,
        hash: "0x" + blockNumber.toString(16).padStart(64, "0"),
        transactions: payload.params[1] === true ? transactions : undefined
      };
      break;
    }
    case "eth_getTransactionReceipt":
      result = {
        contractAddress: payload.params[0] === historicalTx ? historicalContract : liveContract
      };
      break;
    case "trace_block":
      result = [];
      break;
    case "eth_getStorageAt":
      result = zeroWord;
      break;
    case "eth_getCode":
      result = [historicalContract, liveContract].includes(String(payload.params[0]).toLowerCase())
        ? minimalProxy : "0x60006000";
      break;
    default:
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        jsonrpc: "2.0", id: payload.id, error: { code: -32601, message: "Method not found" }
      }));
      return;
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result }));
});

server.listen(8545, "0.0.0.0", () => console.log("Mock JSON-RPC listening on :8545"));
