import { kv } from "./db.ts";
import { getEnv } from "../utils/security.ts";
import { generateEmbedding as generateEmbeddingFromHandler } from "./embeddings.ts";
import { chunkText, type Chunk } from "./chunking.ts";
import { getPool } from "./postgres.ts";

/**
 * RAG Document with user/thread scoping and TTL support
 */
export interface Document {
    id: string;
    content: string;
    embedding: number[];
    userId: string;
    threadId: string;
    sourceId: string;        // Groups chunks from same source file
    chunkIndex: number;      // Index of this chunk (0 for single documents)
    totalChunks: number;     // Total chunks in source
    createdAt: number;
    expiresAt: number;
    metadata?: Record<string, unknown>;
}

/**
 * Context required for scoped RAG operations
 */
export interface RAGContext {
    userId: string;
    threadId: string;
}

/**
 * Result of storing a document (possibly chunked)
 */
export interface StoreResult {
    sourceId: string;
    documentIds: string[];
    chunksIndexed: number;
}

/**
 * Search result with score
 */
export interface SearchResult {
    document: Document;
    score: number;
}

/**
 * Error response when threadId is missing
 */
export interface RAGError {
    error: string;
    message: string;
}

// Get TTL from environment (default 30 days = 720 hours)
function getTTLMs(): number {
    const ttlHours = parseInt(getEnv("RAG_TTL_HOURS") || "720", 10);
    return (isNaN(ttlHours) ? 720 : ttlHours) * 60 * 60 * 1000;
}

/**
 * Cosine similarity between two vectors
 */
function cosineSimilarity(a: number[], b: number[]): number {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
    }
    const denominator = Math.sqrt(normA) * Math.sqrt(normB);
    return denominator === 0 ? 0 : dot / denominator;
}

// Check if PostgreSQL is configured for pgvector search
function isPgEnabled(): boolean {
    return !!getEnv("DATABASE_URL");
}
let memoriesEmbeddingDimensionCache: number | null = null;

async function getMemoriesEmbeddingDimension(): Promise<number | null> {
    if (!isPgEnabled()) return null;
    if (memoriesEmbeddingDimensionCache && memoriesEmbeddingDimensionCache > 0) {
        return memoriesEmbeddingDimensionCache;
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
            memoriesEmbeddingDimensionCache = parsed;
            return parsed;
        }
    }

    const typmod = Number(row.atttypmod || 0);
    if (Number.isFinite(typmod) && typmod > 0) {
        if (typmod <= 32768) {
            memoriesEmbeddingDimensionCache = typmod;
            return typmod;
        }
        const minusFour = typmod - 4;
        if (minusFour > 0 && minusFour <= 32768) {
            memoriesEmbeddingDimensionCache = minusFour;
            return minusFour;
        }
    }

    return null;
}

function alignVectorDimension(values: number[], targetDim: number): number[] {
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

async function normalizeForMemoriesVector(values: number[]): Promise<number[]> {
    const targetDim = await getMemoriesEmbeddingDimension();
    return targetDim ? alignVectorDimension(values, targetDim) : values;
}

/**
 * Store a document in the RAG knowledge base
 *
 * Large documents are automatically chunked. Each chunk is stored with:
 * - User/thread scoping for access control
 * - Source ID to group related chunks
 * - TTL for automatic cleanup
 *
 * Dual-writes to both Deno KV (hot cache) and PostgreSQL (pgvector) when PG is configured.
 *
 * @param content - Text content to store
 * @param context - User and thread context for scoping
 * @param metadata - Optional metadata (filename, source URL, etc.)
 * @returns StoreResult with source ID and chunk count
 */
export async function storeDocument(
    content: string,
    context: RAGContext,
    metadata?: Record<string, unknown>
): Promise<StoreResult> {
    const { userId, threadId } = context;

    if (!userId || !threadId) {
        throw new Error("userId and threadId are required for storing documents");
    }

    const sourceId = crypto.randomUUID();
    const now = Date.now();
    const expiresAt = now + getTTLMs();

    // Chunk the content
    const chunks: Chunk[] = chunkText(content);
    const documentIds: string[] = [];

    for (const chunk of chunks) {
        const id = crypto.randomUUID();

        // Generate embedding for this chunk
        const embeddingResult = await generateEmbeddingFromHandler(chunk.content);

        const doc: Document = {
            id,
            content: chunk.content,
            embedding: embeddingResult.embedding,
            userId,
            threadId,
            sourceId,
            chunkIndex: chunk.index,
            totalChunks: chunk.metadata.total,
            createdAt: now,
            expiresAt,
            metadata: {
                ...metadata,
                chunkStart: chunk.metadata.start,
                chunkEnd: chunk.metadata.end,
                embeddingModel: embeddingResult.model,
                embeddingProvider: embeddingResult.provider
            }
        };

        // Store in KV (hot cache)
        await kv.set(["documents", userId, threadId, id], doc);

        // Dual-write to PostgreSQL with pgvector if configured
        if (isPgEnabled()) {
            try {
                const sql = await getPool();
                const pgEmbedding = await normalizeForMemoriesVector(embeddingResult.embedding);
                const vecStr = `[${pgEmbedding.join(",")}]`;
                await sql`
                    INSERT INTO memories (id, user_id, content, embedding, memory_type, importance, source_thread_id, metadata, expires_at)
                    VALUES (
                        ${id}, ${userId}, ${chunk.content}, ${vecStr}::vector, 'rag_document',
                        0.5, ${threadId}, ${JSON.stringify({ ...doc.metadata, sourceId, chunkIndex: chunk.index, totalChunks: chunk.metadata.total })},
                        ${new Date(expiresAt).toISOString()}
                    )
                `;
            } catch (error) {
                console.warn("[RAG] pgvector write failed, KV still updated:", error);
            }
        }

        documentIds.push(id);
    }

    return {
        sourceId,
        documentIds,
        chunksIndexed: documentIds.length
    };
}

/**
 * Search documents in the RAG knowledge base
 *
 * Uses pgvector cosine similarity when PostgreSQL is available, falls back to
 * in-memory cosine similarity over Deno KV.
 *
 * @param query - Search query text
 * @param context - User and thread context for scoping
 * @param limit - Maximum results to return (default 5)
 * @returns Array of search results or error
 */
export async function searchDocuments(
    query: string,
    context: RAGContext,
    limit = 5
): Promise<SearchResult[] | RAGError> {
    const { userId, threadId } = context;

    if (!threadId) {
        return {
            error: "threadId_required",
            message: "RAG Search requires an active conversation thread. Please start or select a thread first."
        };
    }

    if (!userId) {
        return {
            error: "userId_required",
            message: "User authentication required for RAG Search."
        };
    }

    // Generate embedding for query
    let queryEmbedding: number[];
    try {
        const embeddingResult = await generateEmbeddingFromHandler(query);
        queryEmbedding = embeddingResult.embedding;
    } catch (error) {
        return {
            error: "embedding_failed",
            message: error instanceof Error ? error.message : "Failed to generate query embedding"
        };
    }

    // Try pgvector search first (much faster for large datasets)
    if (isPgEnabled()) {
        try {
            const sql = await getPool();
            const pgEmbedding = await normalizeForMemoriesVector(queryEmbedding);
            const vecStr = `[${pgEmbedding.join(",")}]`;
            const rows = await sql`
                SELECT id, content, embedding::text,
                       1 - (embedding <=> ${vecStr}::vector) as score,
                       metadata, source_thread_id,
                       EXTRACT(EPOCH FROM created_at) * 1000 as created_at_ms,
                       EXTRACT(EPOCH FROM expires_at) * 1000 as expires_at_ms
                FROM memories
                WHERE user_id = ${userId}
                  AND (source_thread_id = ${threadId} OR source_thread_id IS NULL)
                  AND memory_type = 'rag_document'
                  AND (expires_at IS NULL OR expires_at > NOW())
                ORDER BY embedding <=> ${vecStr}::vector
                LIMIT ${limit}
            `;

            return rows.map((r: Record<string, unknown>) => {
                const meta = (r.metadata || {}) as Record<string, unknown>;
                return {
                    document: {
                        id: r.id as string,
                        content: r.content as string,
                        embedding: JSON.parse(r.embedding as string),
                        userId,
                        threadId,
                        sourceId: (meta.sourceId as string) || "",
                        chunkIndex: (meta.chunkIndex as number) || 0,
                        totalChunks: (meta.totalChunks as number) || 1,
                        createdAt: Number(r.created_at_ms),
                        expiresAt: Number(r.expires_at_ms),
                        metadata: meta,
                    },
                    score: Number(r.score),
                };
            });
        } catch (error) {
            console.warn("[RAG] pgvector search failed, falling back to KV:", error);
        }
    }

    // Fallback: in-memory cosine similarity over Deno KV
    const prefix = ["documents", userId, threadId];
    const iter = kv.list<Document>({ prefix });
    const scoredDocs: SearchResult[] = [];
    const now = Date.now();

    for await (const entry of iter) {
        const doc = entry.value;

        // Skip expired documents
        if (doc.expiresAt && doc.expiresAt < now) {
            kv.delete(entry.key).catch(() => {});
            continue;
        }

        const score = cosineSimilarity(queryEmbedding, doc.embedding);
        scoredDocs.push({ document: doc, score });
    }

    scoredDocs.sort((a, b) => b.score - a.score);
    return scoredDocs.slice(0, limit);
}

/**
 * Delete all documents for a specific source
 */
export async function deleteSource(
    sourceId: string,
    context: RAGContext
): Promise<number> {
    const { userId, threadId } = context;
    
    if (!userId || !threadId) {
        throw new Error("userId and threadId are required");
    }
    
    const prefix = ["documents", userId, threadId];
    const iter = kv.list<Document>({ prefix });
    let deleted = 0;
    
    for await (const entry of iter) {
        if (entry.value.sourceId === sourceId) {
            await kv.delete(entry.key);
            deleted++;
        }
    }
    
    return deleted;
}

/**
 * Get document count for a thread
 */
export async function getDocumentCount(context: RAGContext): Promise<number> {
    const { userId, threadId } = context;
    
    if (!userId || !threadId) return 0;
    
    const prefix = ["documents", userId, threadId];
    const iter = kv.list<Document>({ prefix });
    let count = 0;
    
    for await (const _entry of iter) {
        count++;
    }
    
    return count;
}

/**
 * Check if a result is an error
 */
export function isRAGError(result: SearchResult[] | RAGError): result is RAGError {
    return 'error' in result;
}


