import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { config } from "./config.js";

const { Pool } = pg;
export const db = new Pool({ connectionString: config.DATABASE_URL, max: 10 });

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export async function migrate(): Promise<void> {
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  const baseline = "001_initial";
  const baselineApplied = await db.query(
    "SELECT 1 FROM schema_migrations WHERE version = $1",
    [baseline]
  );
  if (baselineApplied.rowCount === 0) {
    const sql = await readFile(path.join(repositoryRoot, "database", "001_initial.sql"), "utf8");
    await db.query("BEGIN");
    try {
      await db.query(sql);
      await db.query("INSERT INTO schema_migrations(version) VALUES ($1)", [baseline]);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  }

  const migrationDirectory = path.join(repositoryRoot, "database", "migrations");
  const migrations = (await readdir(migrationDirectory))
    .filter((name) => name.endsWith(".sql"))
    .sort();

  for (const filename of migrations) {
    const version = filename.replace(/\.sql$/, "");
    const applied = await db.query(
      "SELECT 1 FROM schema_migrations WHERE version = $1",
      [version]
    );
    if (applied.rowCount !== 0) continue;

    const sql = await readFile(path.join(migrationDirectory, filename), "utf8");
    await db.query("BEGIN");
    try {
      await db.query(sql);
      await db.query("INSERT INTO schema_migrations(version) VALUES ($1)", [version]);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  }
}

export async function closeDatabase(): Promise<void> {
  await db.end();
}
