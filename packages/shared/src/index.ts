export type ChainKey = "ethereum" | "bsc" | "base";
export type Severity = "critical" | "high" | "medium" | "low" | "informational";
export type Confidence = "high" | "medium" | "low";

export interface ScanRequest {
  chain: ChainKey;
  address: string;
  reason: "manual" | "deployment" | "rescan";
}

export interface Finding {
  engine: string;
  ruleId: string;
  title: string;
  description: string;
  severity: Severity;
  confidence: Confidence;
  file?: string;
  line?: number;
  endLine?: number;
  column?: number;
  fingerprint: string;
  evidence?: string;
  raw?: unknown;
}

export interface EngineResult {
  engine: string;
  version?: string;
  status: "completed" | "skipped" | "failed";
  findings: Finding[];
  durationMs: number;
  error?: string;
}
