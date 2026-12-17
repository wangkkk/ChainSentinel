import { createHash } from "node:crypto";
import type { EngineResult, Finding, Severity } from "@chainsentinel/shared";

const severityRank: Record<Severity, number> = {
  informational: 0, low: 1, medium: 2, high: 3, critical: 4
};

const categoryRules: Array<[RegExp, string]> = [
  [/reentr|re-entr/i, "reentrancy"],
  [/access.?control|unprotected|authorization|auth/i, "access-control"],
  [/overflow|underflow|arithmetic/i, "arithmetic"],
  [/unchecked.?call|low.?level.?call/i, "unchecked-call"],
  [/tx.?origin/i, "tx-origin"],
  [/timestamp|block.?timestamp/i, "timestamp-dependence"],
  [/delegate.?call/i, "delegatecall"],
  [/dos|denial.?of.?service/i, "denial-of-service"],
  [/oracle|price.?manipulation/i, "oracle-manipulation"],
  [/front.?run|sandwich/i, "front-running"]
];

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/\b0x[a-f0-9]{40,64}\b/g, "<address>")
    .replace(/\s+/g, " ").replace(/[^a-z0-9_<>./ -]/g, "").trim();
}

export function canonicalCategory(finding: Pick<Finding, "ruleId" | "title" | "description">): string {
  const source = `${finding.ruleId} ${finding.title} ${finding.description}`;
  for (const [pattern, category] of categoryRules) {
    if (pattern.test(source)) return category;
  }
  return `other:${normalizeText(finding.ruleId) || "unknown"}`;
}

export function createFindingFingerprint(input: {
  chainId: number;
  address: string;
  sourceHash: string;
  category: string;
  file?: string;
  line?: number;
  signature: string;
}): string {
  const normalized = [
    input.chainId,
    input.address.toLowerCase(),
    input.sourceHash.toLowerCase(),
    input.category,
    (input.file ?? "").replaceAll("\\", "/").replace(/^\.\//, "").toLowerCase(),
    input.line ?? 0,
    normalizeText(input.signature)
  ].join("|");
  return createHash("sha256").update(normalized).digest("hex");
}

export interface NormalizedFinding {
  engine: string;
  engineVersion: string | null;
  ruleId: string;
  category: string;
  title: string;
  description: string;
  severity: Severity;
  confidence: "high" | "medium" | "low";
  file: string | null;
  line: number | null;
  endLine: number | null;
  column: number | null;
  evidence: string | null;
  fingerprint: string;
  raw: unknown;
}

export function normalizeEngineFinding(
  finding: Finding,
  engine: EngineResult,
  context: { chainId: number; address: string; sourceHash: string }
): NormalizedFinding {
  const category = canonicalCategory(finding);
  const file = finding.file?.replaceAll("\\", "/").replace(/^\.\//, "") ?? null;
  const line = Number.isInteger(finding.line) && finding.line! > 0 ? finding.line! : null;
  const endLine = Number.isInteger(finding.endLine) && finding.endLine! > 0 ? finding.endLine! : null;
  const column = Number.isInteger(finding.column) && finding.column! > 0 ? finding.column! : null;
  const fingerprint = createFindingFingerprint({
    ...context, category, file: file ?? undefined, line: line ?? undefined,
    signature: category
  });
  return {
    engine: engine.engine,
    engineVersion: engine.version ?? null,
    ruleId: finding.ruleId,
    category,
    title: finding.title,
    description: finding.description,
    severity: finding.severity,
    confidence: finding.confidence,
    file, line, endLine, column,
    evidence: finding.evidence ?? null,
    fingerprint,
    raw: finding.raw ?? finding
  };
}

export function higherSeverity(left: Severity, right: Severity): Severity {
  return severityRank[left] >= severityRank[right] ? left : right;
}

 
export type RiskLevel = "critical" | "high" | "medium" | "low" | "informational";

export function calculateRiskScore(severity: Severity, confidence: "high" | "medium" | "low"): {
  score: number;
  level: RiskLevel;
} {
  const severityBase: Record<Severity, number> = {
    critical: 95, high: 80, medium: 60, low: 35, informational: 10
  };
  const confidenceAdjustment = confidence === "high" ? 5 : confidence === "low" ? -10 : 0;
  const score = Math.max(0, Math.min(100, severityBase[severity] + confidenceAdjustment));
  const level: RiskLevel = score >= 90 ? "critical" : score >= 75 ? "high"
    : score >= 50 ? "medium" : score >= 25 ? "low" : "informational";
  return { score, level };
}
