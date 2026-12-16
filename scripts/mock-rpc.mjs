import { createServer } from "node:http";

const contract = "0x1111111111111111111111111111111111111111";
const creator = "0x2222222222222222222222222222222222222222";
const transaction = "0x" + "a".repeat(64);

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
    case "eth_chainId": result = "0x1"; break;
    case "eth_blockNumber": result = "0x64"; break;
    case "eth_getBlockByNumber":
      result = {
        number: "0x64",
        transactions: [{ hash: transaction, from: creator, to: null, transactionIndex: "0x0" }]
      };
      break;
    case "eth_getTransactionReceipt": result = { contractAddress: contract }; break;
    case "trace_block": result = []; break;
    case "eth_getCode": result = "0x60006000"; break;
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
