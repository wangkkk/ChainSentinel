import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { config } from "./config.js";

const { Pool } = pg;
export const db = new Pool({ connectionString: config.DATABASE_URL, max: 10 });

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

async function applyMigration(client: pg.PoolClient, version: string, sql: string): Promise<void> {
  await client.query("BEGIN");
  try {
    await client.query(sql);
    await client.query("INSERT INTO schema_migrations(version) VALUES ($1)", [version]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

export async function migrate(): Promise<void> {
  const client = await db.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);

    const baseline = "001_initial";
    const baselineApplied = await client.query(
      "SELECT 1 FROM schema_migrations WHERE version = $1",
      [baseline]
    );
    if (baselineApplied.rowCount === 0) {
      const sql = await readFile(path.join(repositoryRoot, "database", "001_initial.sql"), "utf8");
      await applyMigration(client, baseline, sql);
    }

    const migrationDirectory = path.join(repositoryRoot, "database", "migrations");
    const migrations = (await readdir(migrationDirectory))
      .filter((name) => name.endsWith(".sql"))
      .sort();

    for (const filename of migrations) {
      const version = filename.replace(/\.sql$/, "");
      const applied = await client.query(
        "SELECT 1 FROM schema_migrations WHERE version = $1",
        [version]
      );
      if (applied.rowCount !== 0) continue;

      const sql = await readFile(path.join(migrationDirectory, filename), "utf8");
      await applyMigration(client, version, sql);
    }
  } finally {
    client.release();
  }
}

export async function closeDatabase(): Promise<void> {
  await db.end();
}
