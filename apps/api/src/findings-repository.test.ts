import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { EngineResult, Finding } from "@chainsentinel/shared";
import { persistEngineResults } from "./findings-repository.js";

const { Pool } = pg;
const databaseUrl = process.env.TEST_DATABASE_URL;

const finding = (severity: Finding["severity"], ruleId: string): Finding => ({
  engine: "ignored-in-favor-of-run-metadata",
  ruleId,
  title: "Potential reentrancy",
  description: "An external call occurs before state is updated.",
  severity,
  confidence: "high",
  file: "src/Vault.sol",
  line: 42,
  endLine: 45,
  evidence: "withdraw();",
  fingerprint: "legacy-value"
});

test("PostgreSQL persistence deduplicates engines and rolls back atomically", {
  skip: !databaseUrl
}, async () => {
  const admin = new Pool({ connectionString: databaseUrl });
  const schema = `cs_test_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new Pool({
    connectionString: databaseUrl,
    options: `-c search_path=${schema}`
  });

  try {
    await pool.query(`
      CREATE TABLE scan_results (
        id BIGSERIAL PRIMARY KEY, task_id UUID NOT NULL, engine TEXT NOT NULL,
        engine_version TEXT, status TEXT NOT NULL, duration_ms INTEGER NOT NULL,
        raw_output JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE vulnerabilities (
        id BIGSERIAL PRIMARY KEY, contract_id BIGINT NOT NULL,
        contract_version_id BIGINT, fingerprint CHAR(64) NOT NULL,
        title TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL,
        severity TEXT NOT NULL, confidence TEXT NOT NULL,
        risk_score SMALLINT NOT NULL DEFAULT 0, risk_level TEXT NOT NULL DEFAULT 'informational',
        status TEXT NOT NULL DEFAULT 'needs_review',
        first_detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_path TEXT, source_line INTEGER,
        UNIQUE (contract_id, fingerprint)
      );
      CREATE TABLE vulnerability_evidence (
        id BIGSERIAL PRIMARY KEY, vulnerability_id BIGINT NOT NULL
          REFERENCES vulnerabilities(id) ON DELETE CASCADE,
        scan_result_id BIGINT NOT NULL REFERENCES scan_results(id) ON DELETE CASCADE,
        file_path TEXT, line_number INTEGER, evidence TEXT, rule_id TEXT,
        end_line INTEGER, column_number INTEGER, raw_finding JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX evidence_identity_test_uidx ON vulnerability_evidence(
        vulnerability_id, scan_result_id,
        COALESCE(rule_id, ''), COALESCE(file_path, ''), COALESCE(line_number, 0)
      );
    `);

    const taskId = randomUUID();
    const engines: EngineResult[] = [
      { engine: "slither", version: "test", status: "completed", durationMs: 12,
        findings: [finding("high", "reentrancy-eth")] },
      { engine: "legacy-aderyn", version: "test", status: "completed", durationMs: 8,
        findings: [finding("critical", "ADERYN-REENTRANCY")] }
    ];

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await persistEngineResults(client, {
        taskId, contractId: 10, contractVersionId: 20, chainId: 1,
        address: "0x0000000000000000000000000000000000000001",
        sourceHash: "a".repeat(64), engines
      });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    const vulnerabilities = await pool.query(
      "SELECT id, severity, category, risk_score, risk_level FROM vulnerabilities"
    );
    const evidence = await pool.query(
      "SELECT scan_result_id, rule_id FROM vulnerability_evidence ORDER BY id"
    );
    assert.equal(vulnerabilities.rowCount, 1, "same root finding should create one vulnerability");
    assert.equal(vulnerabilities.rows[0].severity, "critical", "highest engine severity should win");
    assert.equal(vulnerabilities.rows[0].category, "reentrancy");
    assert.equal(vulnerabilities.rows[0].risk_score, 100);
    assert.equal(vulnerabilities.rows[0].risk_level, "critical");
    assert.equal(evidence.rowCount, 2, "both engines should retain independent evidence");
    assert.notEqual(evidence.rows[0].scan_result_id, evidence.rows[1].scan_result_id);

    const rollbackClient = await pool.connect();
    try {
      await rollbackClient.query("BEGIN");
      await persistEngineResults(rollbackClient, {
        taskId: randomUUID(), contractId: 10, contractVersionId: 21, chainId: 1,
        address: "0x0000000000000000000000000000000000000001",
        sourceHash: "b".repeat(64),
        engines: [{ engine: "slither", status: "completed", durationMs: 1,
          findings: [ { ...finding("high", "reentrancy-eth"), line: 90 } ] }]
      });
      await rollbackClient.query("ROLLBACK");
    } finally {
      rollbackClient.release();
    }

    const afterRollback = await pool.query(
      "SELECT (SELECT COUNT(*) FROM vulnerabilities)::int AS vulnerabilities, (SELECT COUNT(*) FROM scan_results)::int AS results"
    );
    assert.equal(afterRollback.rows[0].vulnerabilities, 1);
    assert.equal(afterRollback.rows[0].results, 2);
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  }
});
