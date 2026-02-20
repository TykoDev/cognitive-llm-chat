import { getPool } from "./postgres.ts";

export const ANONYMOUS_EXTERNAL_ID = "anonymous";

function normalizeExternalUserId(sessionUserId?: string | null): string {
  const raw = (sessionUserId || "").trim();
  return raw.length > 0 ? raw : ANONYMOUS_EXTERNAL_ID;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function ensureIdentityTables(): Promise<void> {
  const sql = await getPool();

  await sql`
    CREATE TABLE IF NOT EXISTS memory_user_identities (
      external_user_id TEXT PRIMARY KEY,
      user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
}

export async function resolveMemoryUserId(sessionUserId?: string | null): Promise<string> {
  const externalUserId = normalizeExternalUserId(sessionUserId);
  const sql = await getPool();

  await ensureIdentityTables();

  const existing = await sql`
    SELECT user_id
    FROM memory_user_identities
    WHERE external_user_id = ${externalUserId}
    LIMIT 1
  `;

  if (existing.length > 0) {
    return String(existing[0].user_id);
  }

  const hash = await sha256Hex(externalUserId);
  const syntheticEmail = `memory+${hash.slice(0, 20)}@localhost`;
  
  // For synthetic memory users, we just use generic names since 'name' is generated
  // from first_name + last_name in the new schema
  
  const rows = await sql.begin(async (tx: typeof sql) => {
    const userRows = await tx`
      INSERT INTO users (email, first_name, last_name, avatar_url, role)
      VALUES (${syntheticEmail}, 'Memory', 'User', '', 'user')
      ON CONFLICT (email)
      DO UPDATE SET
        updated_at = NOW()
      RETURNING id
    `;

    const userId = String(userRows[0].id);

    const mappingRows = await tx`
      INSERT INTO memory_user_identities (external_user_id, user_id)
      VALUES (${externalUserId}, ${userId}::uuid)
      ON CONFLICT (external_user_id)
      DO UPDATE SET user_id = EXCLUDED.user_id
      RETURNING user_id
    `;

    return mappingRows;
  });

  return String(rows[0].user_id);
}
