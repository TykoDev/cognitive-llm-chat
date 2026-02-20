import { getPool } from "./postgres.ts";

// deno-lint-ignore no-explicit-any
export type JsonValue = any;

function deserializeSettingValue(value: JsonValue): JsonValue {
  if (typeof value !== "string") return value;

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

async function ensureTable() {
  const sql = await getPool();
  await sql`
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
}

export async function getSystemSetting<T = JsonValue>(
  key: string,
  fallback?: T,
): Promise<T | undefined> {
  await ensureTable();
  const sql = await getPool();
  const rows = await sql`
    SELECT value
    FROM system_settings
    WHERE key = ${key}
    LIMIT 1
  `;

  if (!rows || rows.length === 0) {
    return fallback;
  }

  const decoded = deserializeSettingValue(rows[0].value as JsonValue);
  return (decoded as T) ?? fallback;
}

export async function setSystemSetting(
  key: string,
  value: JsonValue,
): Promise<void> {
  await ensureTable();
  const sql = await getPool();

  await sql`
    INSERT INTO system_settings (key, value)
    VALUES (${key}, ${JSON.stringify(value)}::jsonb)
    ON CONFLICT (key)
    DO UPDATE SET
      value = EXCLUDED.value,
      updated_at = NOW()
  `;
}

export async function listSystemSettings(prefix?: string): Promise<Record<string, JsonValue>> {
  await ensureTable();
  const sql = await getPool();

  const rows = prefix
    ? await sql`
      SELECT key, value
      FROM system_settings
      WHERE key LIKE ${prefix + "%"}
      ORDER BY key ASC
    `
    : await sql`
      SELECT key, value
      FROM system_settings
      ORDER BY key ASC
    `;

  const out: Record<string, JsonValue> = {};
  for (const row of rows) {
    out[String(row.key)] = deserializeSettingValue(row.value as JsonValue);
  }
  return out;
}

export const SYSTEM_SETTING_KEYS = {
  modelDefaults: "system.model_defaults",
  toolsPolicy: "system.tools.policy",
  providerPrefix: "system.providers.",
} as const;

