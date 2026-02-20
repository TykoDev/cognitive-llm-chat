import { getPool } from "../postgres.ts";
import { generateEmbedding } from "../embeddings.ts";

export type MemoryType =
  | "general"
  | "factual"
  | "preference"
  | "contextual"
  | "code"
  | "summary"
  | "knowledge"
  | "progress";

export interface MemoryEntry {
  id: string;
  userId: string;
  content: string;
  memoryType: MemoryType;
  importance: number;
  accessCount: number;
  sourceThreadId?: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface MemorySearchResult {
  memory: MemoryEntry;
  score: number;
}

export interface MemoryListOptions {
  limit?: number;
  offset?: number;
  query?: string;
}

export interface MemoryStats {
  totalMemories: number;
  byType: Record<string, number>;
  avgImportance: number;
  totalAccessCount: number;
  recent24h: number;
  storageBytes: number;
  storageHuman: string;
  oldestMemory?: string;
  newestMemory?: string;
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
function normalizeMetadata(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
    return {};
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}


function rowToMemory(row: Record<string, unknown>, userId: string): MemoryEntry {
  return {
    id: String(row.id),
    userId,
    content: String(row.content || ""),
    memoryType: String(row.memory_type || "general") as MemoryType,
    importance: Number(row.importance || 0),
    accessCount: Number(row.access_count || 0),
    sourceThreadId: row.source_thread_id ? String(row.source_thread_id) : undefined,
    metadata: normalizeMetadata(row.metadata),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/**
 * LongTermMemory provides persistent cross-session memory storage
 * using PostgreSQL with pgvector for semantic search.
 */
export class LongTermMemory {
  private vectorDimensionCache: number | null = null;

  private async getEmbeddingColumnDimension(): Promise<number | null> {
    if (this.vectorDimensionCache && this.vectorDimensionCache > 0) {
      return this.vectorDimensionCache;
    }

    const sql = await getPool();
    const rows = await sql`
      SELECT a.atttypmod,
             pg_catalog.format_type(a.atttypid, a.atttypmod) AS formatted_type
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = 'memories'
        AND a.attname = 'embedding'
        AND a.attnum > 0
      LIMIT 1
    `;

    if (rows.length === 0) return null;

    const row = rows[0] as Record<string, unknown>;
    const formattedType = String(row.formatted_type || "");
    const formattedMatch = formattedType.match(/vector\((\d+)\)/i);
    if (formattedMatch) {
      const parsed = Number(formattedMatch[1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        this.vectorDimensionCache = parsed;
        return parsed;
      }
    }

    const typmod = Number(row.atttypmod || 0);
    if (Number.isFinite(typmod) && typmod > 0) {
      // pgvector typmod encoding differs across versions; prefer raw typmod when it is sane.
      if (typmod <= 32768) {
        this.vectorDimensionCache = typmod;
        return typmod;
      }
      const minusFour = typmod - 4;
      if (minusFour > 0 && minusFour <= 32768) {
        this.vectorDimensionCache = minusFour;
        return minusFour;
      }
    }

    return null;
  }

  private alignEmbeddingDimension(values: number[], targetDim: number): number[] {
    if (!Number.isFinite(targetDim) || targetDim <= 0 || values.length === targetDim) {
      return values;
    }

    if (values.length > targetDim) {
      return values.slice(0, targetDim);
    }

    const padded = [...values];
    while (padded.length < targetDim) {
      padded.push(0);
    }
    return padded;
  }

  /**
   * Store a new memory
   */
  async store(
    content: string,
    userId: string,
    memoryType: MemoryType = "general",
    importance = 0.5,
    sourceThreadId?: string,
    metadata: Record<string, unknown> = {},
  ): Promise<MemoryEntry> {
    const sql = await getPool();
    const embeddingResult = await generateEmbedding(content);
    const targetDim = await this.getEmbeddingColumnDimension();
    const normalizedEmbedding = targetDim
      ? this.alignEmbeddingDimension(embeddingResult.embedding, targetDim)
      : embeddingResult.embedding;
    const vecStr = `[${normalizedEmbedding.join(",")}]`;

    const rows = await sql`
      INSERT INTO memories (user_id, content, embedding, memory_type, importance, source_thread_id, metadata)
      VALUES (${userId}::uuid, ${content}, ${vecStr}::vector, ${memoryType}, ${importance}, ${sourceThreadId || null}, ${JSON.stringify(metadata)}::jsonb)
      RETURNING id, user_id, content, memory_type, importance, access_count, source_thread_id, metadata, created_at, updated_at
    `;

    return rowToMemory(rows[0], userId);
  }

  /**
   * List memories newest-first with optional text query filter.
   */
  async list(userId: string, options: MemoryListOptions = {}): Promise<MemoryEntry[]> {
    const sql = await getPool();
    const limit = Math.min(Math.max(Number(options.limit || 50), 1), 200);
    const offset = Math.max(Number(options.offset || 0), 0);
    const query = (options.query || "").trim();

    const rows = query
      ? await sql`
        SELECT id, content, memory_type, importance, access_count,
               source_thread_id, metadata, created_at, updated_at
        FROM memories
        WHERE user_id = ${userId}::uuid
          AND memory_type != 'rag_document'
          AND content ILIKE ${`%${query}%`}
          AND (expires_at IS NULL OR expires_at > NOW())
        ORDER BY created_at DESC
        LIMIT ${limit}
        OFFSET ${offset}
      `
      : await sql`
        SELECT id, content, memory_type, importance, access_count,
               source_thread_id, metadata, created_at, updated_at
        FROM memories
        WHERE user_id = ${userId}::uuid
          AND memory_type != 'rag_document'
          AND (expires_at IS NULL OR expires_at > NOW())
        ORDER BY created_at DESC
        LIMIT ${limit}
        OFFSET ${offset}
      `;

    return rows.map((row: Record<string, unknown>) => rowToMemory(row, userId));
  }

  /**
   * Recall memories by semantic similarity
   */
  async recall(
    query: string,
    userId: string,
    limit = 10,
    memoryType?: MemoryType,
  ): Promise<MemorySearchResult[]> {
    const sql = await getPool();
    const embeddingResult = await generateEmbedding(query);
    const targetDim = await this.getEmbeddingColumnDimension();
    const normalizedEmbedding = targetDim
      ? this.alignEmbeddingDimension(embeddingResult.embedding, targetDim)
      : embeddingResult.embedding;
    const vecStr = `[${normalizedEmbedding.join(",")}]`;

    const rows = memoryType
      ? await sql`
        SELECT id, content, memory_type, importance, access_count,
               source_thread_id, metadata, created_at, updated_at,
               1 - (embedding <=> ${vecStr}::vector) as score
        FROM memories
        WHERE user_id = ${userId}::uuid
          AND memory_type = ${memoryType}
          AND memory_type != 'rag_document'
          AND (expires_at IS NULL OR expires_at > NOW())
        ORDER BY embedding <=> ${vecStr}::vector
        LIMIT ${limit}
      `
      : await sql`
        SELECT id, content, memory_type, importance, access_count,
               source_thread_id, metadata, created_at, updated_at,
               1 - (embedding <=> ${vecStr}::vector) as score
        FROM memories
        WHERE user_id = ${userId}::uuid
          AND memory_type != 'rag_document'
          AND (expires_at IS NULL OR expires_at > NOW())
        ORDER BY embedding <=> ${vecStr}::vector
        LIMIT ${limit}
      `;

    const ids = rows.map((r: Record<string, unknown>) => String(r.id));
    if (ids.length > 0) {
      await sql`
        UPDATE memories
        SET access_count = access_count + 1, updated_at = NOW()
        WHERE id = ANY(${ids}::uuid[])
      `;
    }

    return rows.map((r: Record<string, unknown>) => ({
      memory: rowToMemory(r, userId),
      score: Number(r.score || 0),
    }));
  }

  /**
   * Consolidate similar memories (merge duplicates)
   */
  async consolidate(userId: string, similarityThreshold = 0.95): Promise<number> {
    const sql = await getPool();
    let merged = 0;

    const rows = await sql`
      SELECT a.id as id_a, b.id as id_b,
             a.importance as imp_a, b.importance as imp_b,
             1 - (a.embedding <=> b.embedding) as similarity
      FROM memories a
      JOIN memories b ON a.user_id = b.user_id AND a.id < b.id
      WHERE a.user_id = ${userId}::uuid
        AND a.memory_type != 'rag_document'
        AND b.memory_type != 'rag_document'
        AND 1 - (a.embedding <=> b.embedding) > ${similarityThreshold}
      LIMIT 50
    `;

    for (const row of rows) {
      const keepId = Number(row.imp_a) >= Number(row.imp_b) ? row.id_a : row.id_b;
      const deleteId = keepId === row.id_a ? row.id_b : row.id_a;

      await sql`DELETE FROM memories WHERE id = ${deleteId}::uuid`;
      await sql`
        UPDATE memories
        SET importance = LEAST(1.0, importance + 0.1),
            access_count = access_count + 1,
            updated_at = NOW()
        WHERE id = ${keepId}::uuid
      `;
      merged++;
    }

    return merged;
  }

  /**
   * Get memory statistics for a user
   */
  async getStats(userId: string): Promise<MemoryStats> {
    const sql = await getPool();

    const [countRow] = await sql`
      SELECT COUNT(*)::bigint as total FROM memories
      WHERE user_id = ${userId}::uuid AND memory_type != 'rag_document'
    `;

    const typeRows = await sql`
      SELECT memory_type, COUNT(*)::bigint as count FROM memories
      WHERE user_id = ${userId}::uuid AND memory_type != 'rag_document'
      GROUP BY memory_type
    `;

    const [aggRow] = await sql`
      SELECT
        AVG(importance) as avg_imp,
        COALESCE(SUM(access_count), 0)::bigint as total_access,
        COALESCE(SUM(pg_column_size(m.*)), 0)::bigint as storage_bytes,
        COUNT(*) FILTER (
          WHERE created_at >= NOW() - INTERVAL '24 hours'
        )::bigint as recent_24h
      FROM memories m
      WHERE user_id = ${userId}::uuid
        AND memory_type != 'rag_document'
    `;

    const [oldest] = await sql`
      SELECT created_at FROM memories
      WHERE user_id = ${userId}::uuid AND memory_type != 'rag_document'
      ORDER BY created_at ASC LIMIT 1
    `;

    const [newest] = await sql`
      SELECT created_at FROM memories
      WHERE user_id = ${userId}::uuid AND memory_type != 'rag_document'
      ORDER BY created_at DESC LIMIT 1
    `;

    const byType: Record<string, number> = {};
    for (const row of typeRows) {
      byType[String(row.memory_type)] = Number(row.count || 0);
    }

    const storageBytes = Number(aggRow?.storage_bytes || 0);

    return {
      totalMemories: Number(countRow?.total || 0),
      byType,
      avgImportance: Number(aggRow?.avg_imp || 0),
      totalAccessCount: Number(aggRow?.total_access || 0),
      recent24h: Number(aggRow?.recent_24h || 0),
      storageBytes,
      storageHuman: formatBytes(storageBytes),
      oldestMemory: oldest?.created_at ? String(oldest.created_at) : undefined,
      newestMemory: newest?.created_at ? String(newest.created_at) : undefined,
    };
  }

  /**
   * Delete a specific memory
   */
  async delete(memoryId: string, userId: string): Promise<boolean> {
    const sql = await getPool();
    const result = await sql`
      DELETE FROM memories
      WHERE id = ${memoryId}::uuid AND user_id = ${userId}::uuid
      RETURNING id
    `;
    return result.length > 0;
  }
}



