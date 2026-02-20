import { getEnv } from "../utils/security.ts";
import { getEmbeddingInfo } from "./embeddings.ts";
import { healthCheck, getPool } from "./postgres.ts";
import { getLoopLMController } from "./looplm/controller.ts";
import { TOOL_MODEL_COMPATIBILITY, TOOLS } from "./tools.ts";
import { modelCache } from "./model_cache.ts";
import {
  getSystemSetting,
  listSystemSettings,
  setSystemSetting,
  SYSTEM_SETTING_KEYS,
} from "./system_settings.ts";

export type ServiceStatus = "healthy" | "degraded" | "down" | "disabled";

export interface ServiceCard {
  id: string;
  label: string;
  status: ServiceStatus;
  details: string;
  checkedAt: number;
  latencyMs?: number;
}

export interface SystemOverview {
  checkedAt: number;
  services: ServiceCard[];
}

export interface ProviderStatus {
  id: string;
  label: string;
  configured: boolean;
  status: ServiceStatus;
  details: string;
  baseUrl?: string;
  hasApiKey: boolean;
  apiKeyMasked?: string;
  savedConfig?: Record<string, unknown>;
  checkedAt: number;
}

export interface ProviderConnectionResult {
  provider: string;
  ok: boolean;
  status?: number;
  latencyMs: number;
  message: string;
}

export interface ModelDefaults {
  chat: string;
  reasoning: string;
  embedding: string;
  memory: string;
  image: string;
  video: string;
  tts: string;
  audio: string;
  realtime: string;
  looplm_reasoning: string;
  dgm_default: string;
}
export const DISABLED_MODEL_SENTINEL = "__disabled__";


export interface DataStats {
  checkedAt: number;
  refreshedAt: string;
  connectivity: {
    postgres: { ok: boolean; latencyMs: number; error?: string };
  };
  vectorStore: {
    dimensions: number;
    embeddingModel?: string;
    provider?: string;
    vectors: number;
  };
  memory: {
    total: number;
    ragChunks: number;
    ragSources: number;
    byType: Record<string, number>;
    storageBytes: number;
    storageHuman: string;
  };
  database: {
    connected: boolean;
    sizeBytes: number;
    sizeHuman: string;
    tableSizes: Array<{ table: string; sizeBytes: number; sizeHuman: string }>;
  };
  cache: {
    providers: number;
    modelsCached: number;
    estimatedBytes: number;
    estimatedHuman: string;
  };
  runtimeMemory: {
    rssBytes: number;
    rssHuman: string;
    heapUsedBytes: number;
    heapUsedHuman: string;
    heapTotalBytes: number;
    externalBytes: number;
  };
  metricStatus: {
    vectorStore: { ok: boolean; source: "live" | "unavailable"; error?: string };
    database: { ok: boolean; source: "live" | "unavailable"; error?: string };
    memory: { ok: boolean; source: "live" | "unavailable"; error?: string };
    cache: { ok: boolean; source: "live" | "unavailable"; error?: string };
  };
  components: {
    rlm: boolean;
    looplm: boolean;
    dgm: boolean;
    rag: boolean;
    webmcp: boolean;
  };
}

export interface ToolCatalogItem {
  id: string;
  name: string;
  description: string;
  requiresConfirmation: boolean;
  parameters: Record<string, unknown>;
  compatibility?: {
    requiredFeatures?: string[];
    requiredInputModalities?: string[];
    requiredOutputModalities?: string[];
  };
}

const PROVIDER_LABELS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  gemini: "Gemini",
  openrouter: "OpenRouter",
  azure: "Azure OpenAI",
  "openai-compatible": "OpenAI Compatible",
  local: "Local",
};

const DEFAULT_MODEL_DEFAULTS: ModelDefaults = {
  chat: getEnv("MODEL_NAME") || "gpt-5-mini",
  reasoning: "mistralai/ministral-3-14b-reasoning",
  embedding: "text-embedding-3-small",
  memory: "mistralai/ministral-3-14b-reasoning",
  image: "gpt-image-1",
  video: "sora-2",
  tts: "gpt-4o-mini-tts",
  audio: "gpt-4o-audio-preview",
  realtime: "gpt-realtime",
  looplm_reasoning: "mistralai/ministral-3-14b-reasoning",
  dgm_default: "mistralai/ministral-3-14b-reasoning",
};

function now() {
  return Date.now();
}

function maskKey(value: string): string {
  if (!value || value.length < 8) return "********";
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = bytes;
  let i = 0;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i++;
  }
  return `${size.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

function isWebMCPEnabled(): boolean {
  const raw = getEnv("WEBMCP_ENABLED");
  if (!raw) return true;
  const normalized = raw.toLowerCase();
  return normalized === "1" || normalized === "true";
}

function resolveProviderEnvConfig(providerId: string): {
  baseUrl?: string;
  apiKey?: string;
  configured: boolean;
} {
  if (providerId === "openai") {
    const apiKey = getEnv("OPENAI_API_KEY");
    return { apiKey, configured: !!apiKey };
  }

  if (providerId === "anthropic") {
    const apiKey = getEnv("ANTHROPIC_API_KEY");
    return { apiKey, configured: !!apiKey };
  }

  if (providerId === "gemini") {
    const apiKey = getEnv("GEMINI_API_KEY") || getEnv("GOOGLE_API_KEY");
    return { apiKey, configured: !!apiKey };
  }

  if (providerId === "openrouter") {
    const apiKey = getEnv("OPENROUTER_API_KEY");
    return { apiKey, configured: !!apiKey };
  }

  if (providerId === "azure") {
    const baseUrl = getEnv("AZURE_OPENAI_ENDPOINT");
    const apiKey = getEnv("AZURE_OPENAI_KEY");
    return { baseUrl, apiKey, configured: !!baseUrl && !!apiKey };
  }

  if (providerId === "openai-compatible" || providerId === "local") {
    const baseUrl = getEnv("OPENAI_COMPATIBLE_BASE_URL") || "http://localhost:11434";
    const apiKey = getEnv("OPENAI_COMPATIBLE_API_KEY") || "";
    return { baseUrl, apiKey, configured: !!baseUrl };
  }

  return { configured: false };
}

async function resolveProviderSavedConfig(providerId: string): Promise<Record<string, unknown>> {
  const key = `${SYSTEM_SETTING_KEYS.providerPrefix}${providerId}`;
  return (await getSystemSetting<Record<string, unknown>>(key, {})) || {};
}

function normalizeCompatibleModelsUrl(baseUrl: string): string {
  const normalized = baseUrl.replace(/\/+$/, "");
  if (normalized.endsWith("/models")) return normalized;
  if (normalized.endsWith("/v1")) return `${normalized}/models`;
  if (normalized.includes("/v1/")) return `${normalized.split("/v1")[0]}/v1/models`;
  return `${normalized}/v1/models`;
}

async function doProbe(url: string, init: RequestInit): Promise<ProviderConnectionResult> {
  const started = performance.now();
  try {
    const response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(7000),
    });

    const latencyMs = performance.now() - started;
    if (!response.ok) {
      return {
        provider: url,
        ok: false,
        status: response.status,
        latencyMs,
        message: `HTTP ${response.status}`,
      };
    }

    return {
      provider: url,
      ok: true,
      status: response.status,
      latencyMs,
      message: "Connected",
    };
  } catch (error) {
    const latencyMs = performance.now() - started;
    const message = error instanceof Error ? error.message : String(error);
    return { provider: url, ok: false, latencyMs, message };
  }
}

export async function getSystemOverview(): Promise<SystemOverview> {
  const checkedAt = now();

  const db = await healthCheck();
  const looplmController = getLoopLMController();

  const [looplmAvailable, looplmConfig] = await Promise.all([
    looplmController.isAvailable(),
    looplmController.getConfig(),
  ]);

  const embedding = getEmbeddingInfo();

  let dgmStatus: ServiceCard = {
    id: "dgm",
    label: "DGM",
    status: db.ok ? "healthy" : "disabled",
    details: db.ok ? "Ready" : "Requires PostgreSQL",
    checkedAt,
  };

  if (db.ok) {
    try {
      const sql = await getPool();
      const rows = await sql`
        SELECT status, started_at
        FROM dgm_runs
        ORDER BY started_at DESC
        LIMIT 1
      `;
      if (rows.length > 0) {
        dgmStatus = {
          ...dgmStatus,
          status: rows[0].status === "failed" ? "degraded" : "healthy",
          details: `Latest run: ${String(rows[0].status)}`,
        };
      }
    } catch {
      dgmStatus = {
        ...dgmStatus,
        status: "healthy",
        details: "Ready (no runs yet)",
      };
    }
  }

  return {
    checkedAt,
    services: [
      {
        id: "rlm",
        label: "RLM (Memory)",
        status: db.ok && !!embedding ? "healthy" : db.ok ? "degraded" : "disabled",
        details: db.ok
          ? embedding
            ? `Embedding: ${embedding.model} (${embedding.dimensions}d)`
            : "No embedding model configured"
          : "Requires PostgreSQL",
        checkedAt,
      },
      {
        id: "looplm",
        label: "LoopLM (Reasoning)",
        status: looplmAvailable ? "healthy" : "down",
        details: looplmAvailable
          ? `Sidecar reachable${looplmConfig?.max_loops ? ` (max loops: ${String(looplmConfig.max_loops)})` : ""}`
          : "Sidecar unavailable",
        checkedAt,
      },
      dgmStatus,
      {
        id: "postgresql",
        label: "PostgreSQL",
        status: db.ok ? "healthy" : "down",
        details: db.ok ? "Connected" : (db.error || "Unavailable"),
        latencyMs: db.latencyMs,
        checkedAt,
      },
      {
        id: "container-connectivity",
        label: "Container Connectivity",
        status: looplmAvailable || db.ok ? "healthy" : "degraded",
        details: `DB ${db.ok ? "ok" : "down"} | LoopLM ${looplmAvailable ? "ok" : "down"}`,
        checkedAt,
      },
    ],
  };
}

export async function getProvidersStatus(): Promise<{ checkedAt: number; providers: ProviderStatus[] }> {
  const checkedAt = now();
  const ids = [
    "openai",
    "anthropic",
    "gemini",
    "openrouter",
    "azure",
    "openai-compatible",
    "local",
  ];

  const providers: ProviderStatus[] = [];

  for (const id of ids) {
    const envConfig = resolveProviderEnvConfig(id);
    const savedConfig = await resolveProviderSavedConfig(id);
    const savedConfigRecord: Record<string, unknown> = { ...(savedConfig || {}) };

    const savedBaseUrl = typeof savedConfigRecord.baseUrl === "string"
      ? savedConfigRecord.baseUrl
      : undefined;
    const savedHasApiKey = savedConfigRecord.hasApiKey === true ||
      typeof savedConfigRecord.apiKey === "string";
    const savedApiKeyMasked = typeof savedConfigRecord.apiKeyMasked === "string"
      ? savedConfigRecord.apiKeyMasked
      : typeof savedConfigRecord.apiKey === "string"
      ? maskKey(savedConfigRecord.apiKey)
      : undefined;

    const safeSavedConfig: Record<string, unknown> = { ...savedConfigRecord };
    delete safeSavedConfig.apiKey;

    const baseUrl = savedBaseUrl || envConfig.baseUrl;
    const hasApiKey = !!envConfig.apiKey || savedHasApiKey;
    const configured = envConfig.configured || !!savedBaseUrl || savedHasApiKey;

    providers.push({
      id,
      label: PROVIDER_LABELS[id] || id,
      configured,
      status: configured ? "healthy" : "disabled",
      details: configured ? "Configured" : "Missing configuration",
      baseUrl,
      hasApiKey,
      apiKeyMasked: envConfig.apiKey ? maskKey(envConfig.apiKey) : savedApiKeyMasked,
      savedConfig: safeSavedConfig,
      checkedAt,
    });
  }

  return { checkedAt, providers };
}

export async function updateProviderConfig(
  providerId: string,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const key = `${SYSTEM_SETTING_KEYS.providerPrefix}${providerId}`;
  const current = (await getSystemSetting<Record<string, unknown>>(key, {})) || {};

  const next: Record<string, unknown> = { ...current };

  if (typeof patch.baseUrl === "string") {
    next.baseUrl = patch.baseUrl.trim();
  }
  if (typeof patch.enabled === "boolean") {
    next.enabled = patch.enabled;
  }
  if (typeof patch.notes === "string") {
    next.notes = patch.notes;
  }

  if (typeof patch.apiKey === "string" && patch.apiKey.trim().length > 0) {
    const apiKey = patch.apiKey.trim();
    next.apiKey = apiKey;
    next.hasApiKey = true;
    next.apiKeyMasked = maskKey(apiKey);
    next.apiKeyUpdatedAt = new Date().toISOString();
  }

  await setSystemSetting(key, next);
  const safe: Record<string, unknown> = { ...next };
  delete safe.apiKey;
  return safe;
}

export async function testProviderConnection(
  providerId: string,
  overrides?: Record<string, unknown>,
): Promise<ProviderConnectionResult> {
  const envConfig = resolveProviderEnvConfig(providerId);
  const savedConfig = await resolveProviderSavedConfig(providerId);

  const overrideBaseUrl = overrides && typeof overrides.baseUrl === "string"
    ? overrides.baseUrl
    : undefined;
  const overrideApiKey = overrides && typeof overrides.apiKey === "string"
    ? overrides.apiKey
    : undefined;

  const baseUrl = overrideBaseUrl || (typeof savedConfig.baseUrl === "string" ? savedConfig.baseUrl : envConfig.baseUrl);
  const savedApiKey = typeof savedConfig.apiKey === "string" ? savedConfig.apiKey : "";
  const apiKey = overrideApiKey || savedApiKey || envConfig.apiKey || "";

  if (providerId === "openai") {
    if (!apiKey) return { provider: providerId, ok: false, latencyMs: 0, message: "Missing API key" };
    return await doProbe("https://api.openai.com/v1/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
    });
  }

  if (providerId === "anthropic") {
    if (!apiKey) return { provider: providerId, ok: false, latencyMs: 0, message: "Missing API key" };
    return await doProbe("https://api.anthropic.com/v1/models", {
      method: "GET",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
    });
  }

  if (providerId === "gemini") {
    if (!apiKey) return { provider: providerId, ok: false, latencyMs: 0, message: "Missing API key" };
    return await doProbe(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`, {
      method: "GET",
    });
  }

  if (providerId === "openrouter") {
    if (!apiKey) return { provider: providerId, ok: false, latencyMs: 0, message: "Missing API key" };
    return await doProbe("https://openrouter.ai/api/v1/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
    });
  }

  if (providerId === "azure") {
    if (!baseUrl || !apiKey) {
      return { provider: providerId, ok: false, latencyMs: 0, message: "Missing endpoint or API key" };
    }

    const endpoint = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
    const apiVersion = getEnv("AZURE_OPENAI_API_VERSION") || "2024-02-15-preview";
    return await doProbe(`${endpoint}openai/models?api-version=${apiVersion}`, {
      method: "GET",
      headers: { "api-key": apiKey },
    });
  }

  if (providerId === "openai-compatible" || providerId === "local") {
    if (!baseUrl) {
      return { provider: providerId, ok: false, latencyMs: 0, message: "Missing base URL" };
    }
    const modelsUrl = normalizeCompatibleModelsUrl(baseUrl);
    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    return await doProbe(modelsUrl, {
      method: "GET",
      headers,
    });
  }

  return {
    provider: providerId,
    ok: false,
    latencyMs: 0,
    message: `Unsupported provider: ${providerId}`,
  };
}

const MODEL_DEFAULT_KEYS: (keyof ModelDefaults)[] = [
  "chat",
  "reasoning",
  "embedding",
  "memory",
  "image",
  "video",
  "tts",
  "audio",
  "realtime",
  "looplm_reasoning",
  "dgm_default",
];

function normalizeModelDefaults(raw: unknown): Partial<ModelDefaults> {
  let candidate = raw;

  if (typeof candidate === "string") {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      return {};
    }
  }

  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return {};
  }

  const record = candidate as Record<string, unknown>;
  const normalized: Partial<ModelDefaults> = {};

  for (const key of MODEL_DEFAULT_KEYS) {
    const value = record[key];
    if (typeof value === "string") {
      normalized[key] = value.trim();
    }
  }

  return normalized;
}

export async function getModelDefaults(): Promise<ModelDefaults> {
  const rawSaved = await getSystemSetting<unknown>(SYSTEM_SETTING_KEYS.modelDefaults, {});
  const saved = normalizeModelDefaults(rawSaved);
  const embedding = getEmbeddingInfo();

  return {
    ...DEFAULT_MODEL_DEFAULTS,
    embedding: embedding?.model || DEFAULT_MODEL_DEFAULTS.embedding,
    ...saved,
  };
}

export async function setModelDefaults(next: Partial<ModelDefaults>): Promise<ModelDefaults> {
  const rawSaved = await getSystemSetting<unknown>(SYSTEM_SETTING_KEYS.modelDefaults, {});
  const current = normalizeModelDefaults(rawSaved);
  const patch = normalizeModelDefaults(next);

  const merged: ModelDefaults = {
    ...DEFAULT_MODEL_DEFAULTS,
    ...current,
    ...patch,
  };

  await setSystemSetting(SYSTEM_SETTING_KEYS.modelDefaults, merged);
  return await getModelDefaults();
}

export async function getDataStats(): Promise<DataStats> {
  const checkedAt = now();
  const dbHealth = await healthCheck();
  const embedding = getEmbeddingInfo();
  const runtimeUsage = Deno.memoryUsage();
  const cacheStatus = modelCache.getStatus();
  const cacheSnapshot = {
    providers: cacheStatus.map((entry) => ({
      provider: entry.provider,
      modelCount: entry.modelCount,
      isStale: entry.isStale,
      ttlSeconds: entry.ttlSeconds,
    })),
    models: modelCache.getAllCached().map((model) => model.id),
  };
  const cacheBytes = new TextEncoder().encode(JSON.stringify(cacheSnapshot)).length;

  const out: DataStats = {
    checkedAt,
    refreshedAt: new Date(checkedAt).toISOString(),
    connectivity: {
      postgres: {
        ok: dbHealth.ok,
        latencyMs: dbHealth.latencyMs,
        error: dbHealth.error,
      },
    },
    vectorStore: {
      dimensions: embedding?.dimensions || 0,
      embeddingModel: embedding?.model,
      provider: embedding?.provider,
      vectors: 0,
    },
    memory: {
      total: 0,
      ragChunks: 0,
      ragSources: 0,
      byType: {},
      storageBytes: 0,
      storageHuman: "0 B",
    },
    database: {
      connected: dbHealth.ok,
      sizeBytes: 0,
      sizeHuman: "0 B",
      tableSizes: [],
    },
    cache: {
      providers: cacheStatus.length,
      modelsCached: modelCache.getTotalCount(),
      estimatedBytes: cacheBytes,
      estimatedHuman: formatBytes(cacheBytes),
    },
    runtimeMemory: {
      rssBytes: runtimeUsage.rss,
      rssHuman: formatBytes(runtimeUsage.rss),
      heapUsedBytes: runtimeUsage.heapUsed,
      heapUsedHuman: formatBytes(runtimeUsage.heapUsed),
      heapTotalBytes: runtimeUsage.heapTotal,
      externalBytes: runtimeUsage.external,
    },
    metricStatus: {
      vectorStore: { ok: !!embedding, source: embedding ? "live" : "unavailable" },
      database: { ok: dbHealth.ok, source: dbHealth.ok ? "live" : "unavailable", error: dbHealth.error },
      memory: { ok: dbHealth.ok, source: dbHealth.ok ? "live" : "unavailable", error: dbHealth.error },
      cache: { ok: true, source: "live" },
    },
    components: {
      rlm: !!getEnv("DATABASE_URL"),
      looplm: await getLoopLMController().isAvailable(),
      dgm: !!getEnv("DATABASE_URL"),
      rag: !!embedding,
      webmcp: isWebMCPEnabled(),
    },
  };

  if (!dbHealth.ok) {
    return out;
  }

  const sql = await getPool();

  // Database metrics should remain available even if memory/vector tables are missing.
  try {
    const dbSizeRows = await sql`
      SELECT pg_database_size(current_database())::bigint AS size_bytes
    `;
    const dbSizeBytes = Number(dbSizeRows[0]?.size_bytes || 0);
    out.database.sizeBytes = dbSizeBytes;
    out.database.sizeHuman = formatBytes(dbSizeBytes);

    const tableSizeRows = await sql`
      SELECT
        relname AS table_name,
        pg_total_relation_size(relid)::bigint AS size_bytes
      FROM pg_catalog.pg_statio_user_tables
      ORDER BY size_bytes DESC
      LIMIT 12
    `;

    out.database.tableSizes = tableSizeRows.map((row: Record<string, unknown>) => {
      const sizeBytes = Number(row.size_bytes || 0);
      return {
        table: String(row.table_name || "unknown"),
        sizeBytes,
        sizeHuman: formatBytes(sizeBytes),
      };
    });

    out.metricStatus.database = { ok: true, source: "live" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    out.metricStatus.database = { ok: false, source: "unavailable", error: message };
  }

  try {
    const [tableExists] = await sql`
      SELECT to_regclass('public.memories') AS memories_table
    `;

    if (!tableExists?.memories_table) {
      const msg = "memories table is not initialized";
      out.metricStatus.memory = { ok: false, source: "unavailable", error: msg };
      out.metricStatus.vectorStore = { ok: false, source: "unavailable", error: msg };
      return out;
    }

    const memoryCountRows = await sql`
      SELECT COUNT(*)::bigint AS count
      FROM memories
      WHERE memory_type != 'rag_document'
    `;
    out.memory.total = Number(memoryCountRows[0]?.count || 0);

    const ragChunkRows = await sql`
      SELECT COUNT(*)::bigint AS count
      FROM memories
      WHERE memory_type = 'rag_document'
    `;
    out.memory.ragChunks = Number(ragChunkRows[0]?.count || 0);
    out.vectorStore.vectors = out.memory.ragChunks;

    const ragSourcesRows = await sql`
      SELECT COUNT(DISTINCT (metadata->>'sourceId'))::bigint AS count
      FROM memories
      WHERE memory_type = 'rag_document'
        AND metadata ? 'sourceId'
    `;
    out.memory.ragSources = Number(ragSourcesRows[0]?.count || 0);

    const byTypeRows = await sql`
      SELECT memory_type, COUNT(*)::bigint AS count
      FROM memories
      WHERE memory_type != 'rag_document'
      GROUP BY memory_type
      ORDER BY count DESC
    `;

    const byType: Record<string, number> = {};
    for (const row of byTypeRows) {
      byType[String(row.memory_type)] = Number(row.count || 0);
    }
    out.memory.byType = byType;

    const memoryBytesRows = await sql`
      SELECT COALESCE(SUM(pg_column_size(m.*)), 0)::bigint AS size_bytes
      FROM memories m
    `;
    const memoryBytes = Number(memoryBytesRows[0]?.size_bytes || 0);
    out.memory.storageBytes = memoryBytes;
    out.memory.storageHuman = formatBytes(memoryBytes);

    out.metricStatus.memory = { ok: true, source: "live" };
    out.metricStatus.vectorStore = { ok: true, source: "live" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    out.metricStatus.memory = { ok: false, source: "unavailable", error: message };
    out.metricStatus.vectorStore = { ok: false, source: "unavailable", error: message };
  }

  return out;
}
export function getToolsCatalog(): ToolCatalogItem[] {
  return Object.values(TOOLS).map((tool) => ({
    id: tool.name,
    name: tool.name,
    description: tool.description,
    requiresConfirmation: tool.requiresConfirmation === true,
    parameters: tool.parameters,
    compatibility: TOOL_MODEL_COMPATIBILITY[tool.name],
  }));
}

export async function getToolsPolicy(): Promise<Record<string, boolean>> {
  const catalog = getToolsCatalog();
  const defaults = Object.fromEntries(catalog.map((t) => [t.id, true]));
  const saved = await getSystemSetting<Record<string, boolean>>(SYSTEM_SETTING_KEYS.toolsPolicy, defaults);

  return {
    ...defaults,
    ...(saved || {}),
  };
}

export async function setToolsPolicy(
  patch: Record<string, boolean>,
): Promise<Record<string, boolean>> {
  const current = await getToolsPolicy();
  const next = {
    ...current,
    ...patch,
  };
  await setSystemSetting(SYSTEM_SETTING_KEYS.toolsPolicy, next);
  return next;
}

export async function getToolsUsage(): Promise<Array<{ name: string; calls: number }>> {
  const db = await healthCheck();
  if (!db.ok) return [];

  const sql = await getPool();
  const rows = await sql`
    SELECT
      tc->'function'->>'name' AS name,
      COUNT(*)::bigint AS calls
    FROM messages m
    CROSS JOIN LATERAL jsonb_array_elements(m.tool_calls) tc
    WHERE m.tool_calls IS NOT NULL
    GROUP BY tc->'function'->>'name'
    ORDER BY calls DESC
  `;

  return rows.map((row: Record<string, unknown>) => ({
    name: String(row.name || "unknown"),
    calls: Number(row.calls || 0),
  }));
}

export async function listProviderSavedSettings(): Promise<Record<string, unknown>> {
  return await listSystemSettings(SYSTEM_SETTING_KEYS.providerPrefix);
}





