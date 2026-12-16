import assert from "node:assert/strict";
import test from "node:test";
import { fetchVerifiedSource } from "./source-providers.js";

const address = "0x1111111111111111111111111111111111111111";

test("loads a Sourcify verified multi-file source bundle", async () => {
  const urls: string[] = [];
  const result = await fetchVerifiedSource(1, address, {
    request: async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify({
        match: "exact_match",
        name: "Vault",
        verifiedAt: "2026-01-01T00:00:00Z",
        compilation: {
          compilerVersion: "0.8.30+commit.73712a01",
          sources: {
            "src/Vault.sol": { content: "pragma solidity 0.8.30; contract Vault {}" },
            "src/Other.sol": { content: "pragma solidity 0.8.30; library Other {}" }
          }
        }
      }), { status: 200 });
    }
  });
  assert.equal(result?.provider, "sourcify");
  assert.equal(result?.files.length, 2);
  assert.equal(result?.compilerVersion, "0.8.30+commit.73712a01");
  assert.match(urls[0], /\/server\/v2\/contract\/1\//);
});

test("falls back to Etherscan V2 when Sourcify has no verified source", async () => {
  const urls: URL[] = [];
  const result = await fetchVerifiedSource(8453, address, {
    etherscanApiKey: "test-key",
    request: async (input) => {
      const url = new URL(String(input));
      urls.push(url);
      if (url.hostname === "sourcify.dev") return new Response("{}", { status: 404 });
      return new Response(JSON.stringify({
        status: "1",
        result: [{
          SourceCode: "{{\"language\":\"Solidity\",\"sources\":{\"src/Token.sol\":{\"content\":\"pragma solidity 0.8.30; contract Token {}\"}}}}",
          ContractName: "Token",
          CompilerVersion: "v0.8.30+commit.73712a01"
        }]
      }), { status: 200 });
    }
  });
  assert.equal(result?.provider, "etherscan");
  assert.equal(result?.files[0].path, "src/Token.sol");
  assert.equal(urls[1].searchParams.get("chainid"), "8453");
  assert.equal(urls[1].searchParams.get("action"), "getsourcecode");
});

test("rejects unsafe source paths and unsupported addresses", async () => {
  await assert.rejects(() => fetchVerifiedSource(1, "not-an-address"), /Invalid EVM address/);
  const result = await fetchVerifiedSource(1, address, {
    request: async () => new Response(JSON.stringify({
      compilation: { sources: { "../escape.sol": { content: "contract Bad {}" } } }
    }), { status: 200 })
  });
  assert.equal(result, null);
});

test("returns no source when both public providers have no result", async () => {
  const result = await fetchVerifiedSource(56, address, {
    etherscanApiKey: "test-key",
    request: async () => new Response(JSON.stringify({ status: "0", result: "NOTOK" }), { status: 200 })
  });
  assert.equal(result, null);
});

test("automatic discovery mode can disable Sourcify bulk lookups", async () => {
  const requested: string[] = [];
  const result = await fetchVerifiedSource(1, address, {
    allowSourcify: false,
    etherscanApiKey: "test-key",
    request: async (input) => {
      requested.push(String(input));
      return new Response(JSON.stringify({ status: "0", result: "NOTOK" }), { status: 200 });
    }
  });
  assert.equal(result, null);
  assert.equal(requested.length, 1);
  assert.match(requested[0], /api\.etherscan\.io\/v2\/api/);
});
