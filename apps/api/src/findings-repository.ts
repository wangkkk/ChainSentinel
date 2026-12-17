import type { PoolClient } from "pg";
import type { EngineResult, Finding } from "@chainsentinel/shared";
import { calculateRiskScore, higherSeverity, normalizeEngineFinding, type NormalizedFinding } from "./findings.js";

export async function persistEngineResults(
  client: PoolClient,
  input: {
    taskId: string;
    contractId: number;
    contractVersionId: number;
    chainId: number;
    address: string;
    sourceHash: string;
    engines: EngineResult[];
  }
): Promise<NormalizedFinding[]> {
  const newFindings: NormalizedFinding[] = [];
  for (const engine of input.engines) {
    const result = await client.query(
      `INSERT INTO scan_results(task_id, engine, engine_version, status, duration_ms, raw_output)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [input.taskId, engine.engine, engine.version ?? null, engine.status,
        engine.durationMs ?? 0, JSON.stringify(engine)]
    );
    const scanResultId = result.rows[0].id as number;
    for (const rawFinding of engine.findings ?? []) {
      const finding = normalizeEngineFinding(rawFinding as Finding, engine, {
        chainId: input.chainId, address: input.address, sourceHash: input.sourceHash
      });
      const existing = await client.query(
        "SELECT id, severity FROM vulnerabilities WHERE contract_id = $1 AND fingerprint = $2 FOR UPDATE",
        [input.contractId, finding.fingerprint]
      );
      let vulnerabilityId: number;
      if (existing.rowCount) {
        vulnerabilityId = existing.rows[0].id as number;
        const effectiveSeverity = higherSeverity(existing.rows[0].severity, finding.severity);
        const risk = calculateRiskScore(effectiveSeverity, finding.confidence);
        await client.query(
          `UPDATE vulnerabilities SET
             severity = $2, confidence = $3, last_detected_at = NOW(),
             title = $4, description = $5, category = $6,
             contract_version_id = $7, source_path = $8, source_line = $9,
             risk_score = GREATEST(risk_score, $10),
             risk_level = CASE WHEN GREATEST(risk_score, $10) >= 90 THEN 'critical'
               WHEN GREATEST(risk_score, $10) >= 75 THEN 'high'
               WHEN GREATEST(risk_score, $10) >= 50 THEN 'medium'
               WHEN GREATEST(risk_score, $10) >= 25 THEN 'low' ELSE 'informational' END
           WHERE id = $1`,
          [vulnerabilityId, effectiveSeverity, finding.confidence, finding.title, finding.description,
            finding.category, input.contractVersionId, finding.file, finding.line, risk.score]
        );
      } else {
        const inserted = await client.query(
          `INSERT INTO vulnerabilities
             (contract_id, contract_version_id, fingerprint, title, description, category,
              severity, confidence, source_path, source_line, risk_score, risk_level)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (contract_id, fingerprint) DO UPDATE SET
             severity = CASE
               WHEN (CASE EXCLUDED.severity WHEN 'critical' THEN 4 WHEN 'high' THEN 3
                     WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END) >
                    (CASE vulnerabilities.severity WHEN 'critical' THEN 4 WHEN 'high' THEN 3
                     WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END)
               THEN EXCLUDED.severity ELSE vulnerabilities.severity END,
             confidence = CASE
               WHEN (CASE EXCLUDED.confidence WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END) >
                    (CASE vulnerabilities.confidence WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END)
               THEN EXCLUDED.confidence ELSE vulnerabilities.confidence END,
             last_detected_at = NOW(),
             title = EXCLUDED.title,
             description = EXCLUDED.description,
             contract_version_id = EXCLUDED.contract_version_id,
             source_path = EXCLUDED.source_path,
             source_line = EXCLUDED.source_line,
             risk_score = GREATEST(vulnerabilities.risk_score, EXCLUDED.risk_score),
             risk_level = CASE WHEN GREATEST(vulnerabilities.risk_score, EXCLUDED.risk_score) >= 90 THEN 'critical'
               WHEN GREATEST(vulnerabilities.risk_score, EXCLUDED.risk_score) >= 75 THEN 'high'
               WHEN GREATEST(vulnerabilities.risk_score, EXCLUDED.risk_score) >= 50 THEN 'medium'
               WHEN GREATEST(vulnerabilities.risk_score, EXCLUDED.risk_score) >= 25 THEN 'low' ELSE 'informational' END
           RETURNING id, (xmax = 0) AS inserted`,
          [input.contractId, input.contractVersionId, finding.fingerprint, finding.title,
            finding.description, finding.category, finding.severity, finding.confidence,
            finding.file, finding.line, calculateRiskScore(finding.severity, finding.confidence).score,
            calculateRiskScore(finding.severity, finding.confidence).level]
        );
        vulnerabilityId = inserted.rows[0].id as number;
        if (inserted.rows[0].inserted) newFindings.push(finding);
      }
      await client.query(
        `INSERT INTO vulnerability_evidence
           (vulnerability_id, scan_result_id, file_path, line_number, evidence,
            rule_id, end_line, column_number, raw_finding)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT DO NOTHING`,
        [vulnerabilityId, scanResultId, finding.file, finding.line, finding.evidence,
          finding.ruleId, finding.endLine, finding.column, JSON.stringify(finding.raw)]
      );
    }
  }
  return newFindings;
}
