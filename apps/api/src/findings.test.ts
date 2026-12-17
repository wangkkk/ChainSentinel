import test from "node:test";
import assert from "node:assert/strict";
import { canonicalCategory, createFindingFingerprint, normalizeEngineFinding } from "./findings.js";
import type { EngineResult, Finding } from "@chainsentinel/shared";

const context = { chainId: 1, address: "0x0000000000000000000000000000000000000001", sourceHash: "a".repeat(64) };
const engine: EngineResult = { engine: "slither", version: "0.10", status: "completed", durationMs: 10, findings: [] };

test("canonical category does not depend on engine rule identifier", () => {
  assert.equal(canonicalCategory({ ruleId: "reentrancy-eth", title: "Potential reentrancy", description: "" }),
    canonicalCategory({ ruleId: "ADERYN-001", title: "Re-entrancy risk", description: "" }));
});

test("fingerprint is deterministic and normalizes path separators and address casing", () => {
  const first = createFindingFingerprint({ ...context, category: "reentrancy", file: "src\\Vault.sol", line: 12, signature: " Reentrancy  Risk " });
  const second = createFindingFingerprint({ ...context, address: context.address.toUpperCase(), category: "reentrancy", file: "src/Vault.sol", line: 12, signature: "reentrancy risk" });
  assert.equal(first, second);
});

test("different source versions and locations produce different fingerprints", () => {
  const base = { ...context, category: "access-control", file: "Vault.sol", line: 10, signature: "missing access control" };
  assert.notEqual(createFindingFingerprint(base), createFindingFingerprint({ ...base, sourceHash: "b".repeat(64) }));
  assert.notEqual(createFindingFingerprint(base), createFindingFingerprint({ ...base, line: 11 }));
});

test("normalization preserves engine provenance and source evidence", () => {
  const finding: Finding = { engine: "slither", ruleId: "reentrancy-eth", title: "Reentrancy risk", description: "External call before state update", severity: "high", confidence: "high", file: "src/Vault.sol", line: 9, evidence: "withdraw()" , fingerprint: "legacy" };
  const normalized = normalizeEngineFinding(finding, engine, context);
  assert.equal(normalized.category, "reentrancy");
  assert.equal(normalized.file, "src/Vault.sol");
  assert.equal(normalized.line, 9);
  assert.equal(normalized.engine, "slither");
  assert.equal(normalized.evidence, "withdraw()");
  const otherEngine = normalizeEngineFinding({ ...finding, ruleId: "ADERYN-001", title: "Re-entrancy issue" }, { ...engine, engine: "aderyn" }, context);
  assert.equal(normalized.fingerprint, otherEngine.fingerprint);
});

 
test("risk score combines severity and confidence without claiming CVSS", () => {
  const { calculateRiskScore } = requireRisk();
  assert.deepEqual(calculateRiskScore("critical", "high"), { score: 100, level: "critical" });
  assert.deepEqual(calculateRiskScore("high", "medium"), { score: 80, level: "high" });
  assert.deepEqual(calculateRiskScore("medium", "low"), { score: 50, level: "medium" });
  assert.deepEqual(calculateRiskScore("informational", "low"), { score: 0, level: "informational" });
});

function requireRisk() {
  return { calculateRiskScore: (require("./findings.js") as typeof import("./findings.js")).calculateRiskScore };
}
