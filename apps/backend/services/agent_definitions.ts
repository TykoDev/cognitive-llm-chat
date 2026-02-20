import { getPool } from "./postgres.ts";

export interface AgentDefinitionInput {
  name: string;
  displayName: string;
  description?: string;
  systemPrompt?: string;
  defaultModel?: string;
  tools?: string[];
  orchestrationRoles?: string[];
  capabilities?: string[];
  isActive?: boolean;
}

export interface AgentDefinitionRecord {
  id: string;
  name: string;
  displayName: string;
  description: string;
  systemPrompt: string;
  defaultModel?: string;
  tools: string[];
  orchestrationRoles: string[];
  capabilities: string[];
  isActive: boolean;
  isBuiltin: boolean;
  createdAt: string;
  updatedAt: string;
}

async function ensureAgentDefinitionsTable() {
  const sql = await getPool();
  await sql`
    CREATE TABLE IF NOT EXISTS agent_definitions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      system_prompt TEXT NOT NULL DEFAULT '',
      default_model TEXT,
      tools JSONB NOT NULL DEFAULT '[]',
      orchestration_roles JSONB NOT NULL DEFAULT '[]',
      capabilities JSONB NOT NULL DEFAULT '[]',
      is_active BOOLEAN NOT NULL DEFAULT true,
      is_builtin BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item));
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item));
      }
    } catch {
      // Ignore malformed JSON and fall back to empty.
    }
  }

  return [];
}

function toRecord(row: Record<string, unknown>): AgentDefinitionRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    displayName: String(row.display_name),
    description: String(row.description || ""),
    systemPrompt: String(row.system_prompt || ""),
    defaultModel: row.default_model ? String(row.default_model) : undefined,
    tools: asStringArray(row.tools),
    orchestrationRoles: asStringArray(row.orchestration_roles),
    capabilities: asStringArray(row.capabilities),
    isActive: Boolean(row.is_active),
    isBuiltin: Boolean(row.is_builtin),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function listConfiguredAgents(): Promise<AgentDefinitionRecord[]> {
  await ensureAgentDefinitionsTable();
  const sql = await getPool();
  const rows = await sql`
    SELECT *
    FROM agent_definitions
    ORDER BY is_builtin DESC, name ASC
  `;
  return rows.map((row: Record<string, unknown>) => toRecord(row));
}

export async function createConfiguredAgent(
  input: AgentDefinitionInput,
): Promise<AgentDefinitionRecord> {
  await ensureAgentDefinitionsTable();
  const sql = await getPool();

  const rows = await sql`
    INSERT INTO agent_definitions (
      name,
      display_name,
      description,
      system_prompt,
      default_model,
      tools,
      orchestration_roles,
      capabilities,
      is_active,
      is_builtin
    ) VALUES (
      ${input.name},
      ${input.displayName},
      ${input.description || ""},
      ${input.systemPrompt || ""},
      ${input.defaultModel || null},
      ${JSON.stringify(input.tools || [])}::jsonb,
      ${JSON.stringify(input.orchestrationRoles || [])}::jsonb,
      ${JSON.stringify(input.capabilities || [])}::jsonb,
      ${input.isActive !== false},
      false
    )
    RETURNING *
  `;

  return toRecord(rows[0]);
}

export async function updateConfiguredAgent(
  id: string,
  patch: Partial<AgentDefinitionInput>,
): Promise<AgentDefinitionRecord | null> {
  await ensureAgentDefinitionsTable();
  const sql = await getPool();

  const has = (key: keyof AgentDefinitionInput) =>
    Object.prototype.hasOwnProperty.call(patch, key);

  if (has("name") && typeof patch.name === "string" && patch.name.trim().length > 0) {
    await sql`UPDATE agent_definitions SET name = ${patch.name.trim()}, updated_at = NOW() WHERE id = ${id}::uuid`;
  }

  if (has("displayName") && typeof patch.displayName === "string" && patch.displayName.trim().length > 0) {
    await sql`UPDATE agent_definitions SET display_name = ${patch.displayName.trim()}, updated_at = NOW() WHERE id = ${id}::uuid`;
  }

  if (has("description")) {
    await sql`UPDATE agent_definitions SET description = ${String(patch.description || "")}, updated_at = NOW() WHERE id = ${id}::uuid`;
  }

  if (has("systemPrompt")) {
    await sql`UPDATE agent_definitions SET system_prompt = ${String(patch.systemPrompt || "")}, updated_at = NOW() WHERE id = ${id}::uuid`;
  }

  if (has("defaultModel")) {
    const normalized = typeof patch.defaultModel === "string" ? patch.defaultModel.trim() : "";
    await sql`
      UPDATE agent_definitions
      SET default_model = ${normalized.length > 0 ? normalized : null}, updated_at = NOW()
      WHERE id = ${id}::uuid
    `;
  }

  if (has("tools")) {
    await sql`
      UPDATE agent_definitions
      SET tools = ${JSON.stringify(patch.tools || [])}::jsonb, updated_at = NOW()
      WHERE id = ${id}::uuid
    `;
  }

  if (has("orchestrationRoles")) {
    await sql`
      UPDATE agent_definitions
      SET orchestration_roles = ${JSON.stringify(patch.orchestrationRoles || [])}::jsonb, updated_at = NOW()
      WHERE id = ${id}::uuid
    `;
  }

  if (has("capabilities")) {
    await sql`
      UPDATE agent_definitions
      SET capabilities = ${JSON.stringify(patch.capabilities || [])}::jsonb, updated_at = NOW()
      WHERE id = ${id}::uuid
    `;
  }

  if (has("isActive") && typeof patch.isActive === "boolean") {
    await sql`UPDATE agent_definitions SET is_active = ${patch.isActive}, updated_at = NOW() WHERE id = ${id}::uuid`;
  }

  const rows = await sql`SELECT * FROM agent_definitions WHERE id = ${id}::uuid LIMIT 1`;
  if (!rows || rows.length === 0) return null;
  return toRecord(rows[0]);
}

export async function deleteConfiguredAgent(id: string): Promise<boolean> {
  await ensureAgentDefinitionsTable();
  const sql = await getPool();

  const rows = await sql`
    DELETE FROM agent_definitions
    WHERE id = ${id}::uuid
      AND is_builtin = false
    RETURNING id
  `;

  return rows.length > 0;
}

