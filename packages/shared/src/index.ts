export type ChainKey = "ethereum" | "bsc" | "base";
export type Severity = "critical" | "high" | "medium" | "low" | "informational";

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
  confidence: "high" | "medium" | "low";
  file?: string;
  line?: number;
  fingerprint: string;
  evidence?: string;
}

export interface EngineResult {
  engine: string;
  version?: string;
  status: "completed" | "skipped" | "failed";
  findings: Finding[];
  durationMs: number;
  error?: string;
}
