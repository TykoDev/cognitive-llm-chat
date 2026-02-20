import { getEnv } from "../utils/security.ts";

// deno-lint-ignore no-explicit-any
type Sql = any;

let sql: Sql | null = null;

export async function getPool(): Promise<Sql> {
  if (sql) return sql;

  const databaseUrl = getEnv("DATABASE_URL");
  if (!databaseUrl) {
    throw new Error("DATABASE_URL environment variable is required for PostgreSQL");
  }

  const poolSize = parseInt(getEnv("PG_POOL_SIZE") || "20", 10);
  const idleTimeout = parseInt(getEnv("PG_IDLE_TIMEOUT") || "30", 10);

  const { default: postgres } = await import("postgres");
  sql = postgres(databaseUrl, {
    max: poolSize,
    idle_timeout: idleTimeout,
    connect_timeout: 10,
  });

  return sql;
}

export async function healthCheck(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const start = performance.now();
  try {
    const pool = await getPool();
    await pool`SELECT 1`;
    return { ok: true, latencyMs: performance.now() - start };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return { ok: false, latencyMs: performance.now() - start, error: msg };
  }
}

export async function runMigrations(): Promise<string[]> {
  const pool = await getPool();

  // Create migrations tracking table if it doesn't exist
  await pool`
    CREATE TABLE IF NOT EXISTS _migrations (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  // Get already-applied migrations
  const applied = await pool`SELECT name FROM _migrations ORDER BY id`;
  const appliedSet = new Set(applied.map((r: { name: string }) => r.name));

  // Read migration files from the migrations directory
  const migrationsDir = new URL("../migrations", import.meta.url).pathname;
  const entries: string[] = [];

  try {
    for await (const entry of Deno.readDir(migrationsDir)) {
      if (entry.isFile && entry.name.endsWith(".sql")) {
        entries.push(entry.name);
      }
    }
  } catch {
    console.warn("[PostgreSQL] No migrations directory found, skipping migrations");
    return [];
  }

  entries.sort(); // Ensure alphabetical (001_, 002_, etc.)

  const newlyApplied: string[] = [];

  for (const filename of entries) {
    if (appliedSet.has(filename)) continue;

    const filePath = `${migrationsDir}/${filename}`;
    const sqlContent = await Deno.readTextFile(filePath);

    console.log(`[PostgreSQL] Applying migration: ${filename}`);
    await pool.begin(async (tx: Sql) => {
      await tx.unsafe(sqlContent);
      await tx`INSERT INTO _migrations (name) VALUES (${filename})`;
    });

    newlyApplied.push(filename);
    console.log(`[PostgreSQL] Applied: ${filename}`);
  }

  if (newlyApplied.length === 0) {
    console.log("[PostgreSQL] All migrations already applied");
  }

  return newlyApplied;
}

export async function closePool(): Promise<void> {
  if (sql) {
    await sql.end();
    sql = null;
  }
}
