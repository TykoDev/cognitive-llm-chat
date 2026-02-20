/**
 * Embedding Service for RAG
 * 
 * Provides a unified interface for generating text embeddings across multiple providers.
 * Supports auto-detection of embedding models with configurable provider priority.
 */

import { getEnv } from "../utils/security.ts";
import { getPool } from "./postgres.ts";

export type EmbeddingProvider = "openai" | "gemini" | "azure" | "local";

export interface EmbeddingConfig {
    model: string;
    dimensions: number;
    provider: EmbeddingProvider;
}

export interface EmbeddingResult {
    embedding: number[];
    model: string;
    provider: EmbeddingProvider;
}

// Known embedding model patterns for auto-detection
const EMBEDDING_MODEL_PATTERNS: Record<EmbeddingProvider, RegExp[]> = {
    openai: [
        /^text-embedding-3-(small|large)$/,
        /^text-embedding-ada-002$/,
        /^text-embedding-/
    ],
    gemini: [
        /^gemini-embedding-/,
        /^embedding-001$/,
        /^text-embedding-004$/,
        /^models\/embedding-/
    ],
    azure: [
        /^text-embedding-3-(small|large)$/,
        /^text-embedding-ada-002$/
    ],
    local: [
        /embed/i,
        /^nomic-embed/,
        /^mxbai-embed/,
        /^all-minilm/,
        /^bge-/
    ]
};

// Default embedding models per provider
const DEFAULT_MODELS: Record<EmbeddingProvider, string> = {
    openai: "text-embedding-3-small",
    gemini: "text-embedding-004",
    azure: "text-embedding-3-small",
    local: "nomic-embed-text"
};

// Default dimensions per model
const MODEL_DIMENSIONS: Record<string, number> = {
    "text-embedding-3-small": 1536,
    "text-embedding-3-large": 3072,
    "text-embedding-ada-002": 1536,
    "text-embedding-004": 768,
    "gemini-embedding-001": 768,
    "embedding-001": 768,
    "nomic-embed-text": 768,
    "mxbai-embed-large": 1024,
    "all-minilm-l6-v2": 384
};

/**
 * Get configured provider priority
 */
function getProviderPriority(): EmbeddingProvider[] {
    const priorityStr = getEnv("EMBEDDING_PROVIDER_PRIORITY") || "openai,gemini,azure,local";
    const providers = priorityStr.split(",").map(p => p.trim().toLowerCase()) as EmbeddingProvider[];
    return providers.filter(p => ["openai", "gemini", "azure", "local"].includes(p));
}

/**
 * Check if a provider is available (has API key configured)
 */
function isProviderAvailable(provider: EmbeddingProvider): boolean {
    switch (provider) {
        case "openai":
            return !!getEnv("OPENAI_API_KEY");
        case "gemini":
            return !!(getEnv("GEMINI_API_KEY") || getEnv("GOOGLE_API_KEY"));
        case "azure":
            return !!(getEnv("AZURE_OPENAI_KEY") && getEnv("AZURE_OPENAI_ENDPOINT"));
        case "local":
            return !!getEnv("OPENAI_COMPATIBLE_BASE_URL");
        default:
            return false;
    }
}

/**
 * Check if a model ID matches embedding patterns for a provider
 */
function isEmbeddingModel(modelId: string, provider: EmbeddingProvider): boolean {
    const patterns = EMBEDDING_MODEL_PATTERNS[provider];
    return patterns.some(pattern => pattern.test(modelId));
}

/**
 * Auto-detect the best available embedding configuration
 */
export function detectEmbeddingConfig(): EmbeddingConfig | null {
    // Check for explicit model override
    const explicitModel = getEnv("EMBEDDING_MODEL");
    const explicitDimensions = parseInt(getEnv("EMBEDDING_DIMENSIONS") || "0", 10);
    
    if (explicitModel) {
        // Determine provider from model name
        for (const provider of getProviderPriority()) {
            if (isEmbeddingModel(explicitModel, provider) && isProviderAvailable(provider)) {
                return {
                    model: explicitModel,
                    dimensions: explicitDimensions || MODEL_DIMENSIONS[explicitModel] || 1536,
                    provider
                };
            }
        }
        
        // If explicit model doesn't match patterns, try first available provider
        for (const provider of getProviderPriority()) {
            if (isProviderAvailable(provider)) {
                return {
                    model: explicitModel,
                    dimensions: explicitDimensions || 1536,
                    provider
                };
            }
        }
    }
    
    // Auto-detect based on provider priority
    for (const provider of getProviderPriority()) {
        if (isProviderAvailable(provider)) {
            const model = DEFAULT_MODELS[provider];
            return {
                model,
                dimensions: MODEL_DIMENSIONS[model] || 1536,
                provider
            };
        }
    }
    
    return null;
}

/**
 * Generate embedding via OpenAI API
 */
async function generateOpenAIEmbedding(text: string, model: string): Promise<number[]> {
    const apiKey = getEnv("OPENAI_API_KEY");
    if (!apiKey) throw new Error("OPENAI_API_KEY not configured");
    
    const response = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            input: text,
            model: model
        })
    });
    
    if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(`OpenAI embedding failed: ${error.error?.message || response.statusText}`);
    }
    
    const data = await response.json();
    return data.data[0].embedding;
}

/**
 * Generate embedding via Gemini API
 */
async function generateGeminiEmbedding(text: string, model: string): Promise<number[]> {
    const apiKey = getEnv("GEMINI_API_KEY") || getEnv("GOOGLE_API_KEY");
    if (!apiKey) throw new Error("GEMINI_API_KEY not configured");
    
    // Gemini uses different endpoint format
    const modelPath = model.startsWith("models/") ? model : `models/${model}`;
    const url = `https://generativelanguage.googleapis.com/v1/${modelPath}:embedContent?key=${apiKey}`;
    
    const response = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            content: {
                parts: [{ text }]
            }
        })
    });
    
    if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(`Gemini embedding failed: ${error.error?.message || response.statusText}`);
    }
    
    const data = await response.json();
    return data.embedding.values;
}

/**
 * Generate embedding via Azure OpenAI API
 */
async function generateAzureEmbedding(text: string, model: string): Promise<number[]> {
    const apiKey = getEnv("AZURE_OPENAI_KEY");
    const endpoint = getEnv("AZURE_OPENAI_ENDPOINT");
    const apiVersion = getEnv("AZURE_OPENAI_API_VERSION") || "2024-02-01";
    
    if (!apiKey || !endpoint) throw new Error("Azure OpenAI not configured");
    
    // For Azure, use deployment name (which might be the model name)
    const deploymentMap = getEnv("AZURE_DEPLOYMENT_MAP") || "";
    let deployment = model;
    
    // Check deployment map for model -> deployment mapping
    for (const mapping of deploymentMap.split(",")) {
        const [modelName, deploymentName] = mapping.split(":").map(s => s.trim());
        if (modelName === model) {
            deployment = deploymentName;
            break;
        }
    }
    
    const baseUrl = endpoint.endsWith("/") ? endpoint.slice(0, -1) : endpoint;
    const url = `${baseUrl}/openai/deployments/${deployment}/embeddings?api-version=${apiVersion}`;
    
    const response = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "api-key": apiKey
        },
        body: JSON.stringify({
            input: text
        })
    });
    
    if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(`Azure embedding failed: ${error.error?.message || response.statusText}`);
    }
    
    const data = await response.json();
    return data.data[0].embedding;
}

/**
 * Generate embedding via OpenAI-compatible local API (Ollama, etc.)
 */
async function generateLocalEmbedding(text: string, model: string): Promise<number[]> {
    const baseUrl = getEnv("OPENAI_COMPATIBLE_BASE_URL");
    const apiKey = getEnv("OPENAI_COMPATIBLE_API_KEY") || "dummy";
    
    if (!baseUrl) throw new Error("OPENAI_COMPATIBLE_BASE_URL not configured");
    
    // Normalize base URL to OpenAI-compatible embeddings endpoint.
    const normalizedBase = baseUrl.replace(/\/$/, "");
    let embeddingsUrl = `${normalizedBase}/v1/embeddings`;

    if (normalizedBase.endsWith("/v1")) {
        embeddingsUrl = `${normalizedBase}/embeddings`;
    } else if (normalizedBase.endsWith("/chat/completions")) {
        embeddingsUrl = normalizedBase.replace(/\/chat\/completions$/, "/embeddings");
    } else if (normalizedBase.endsWith("/v1/chat/completions")) {
        embeddingsUrl = normalizedBase.replace(/\/chat\/completions$/, "/embeddings");
    } else if (normalizedBase.endsWith("/embeddings") || normalizedBase.endsWith("/v1/embeddings")) {
        embeddingsUrl = normalizedBase;
    }
    
    const response = await fetch(embeddingsUrl, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            input: text,
            model: model
        })
    });
    
    if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(`Local embedding failed: ${error.error?.message || response.statusText}`);
    }
    
    const data = await response.json();
    return data.data[0].embedding;
}

/**
 * Generate a content hash for embedding cache lookup
 */
async function contentHash(text: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(text);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Check PostgreSQL embedding cache for a cached embedding
 */
async function getCachedEmbedding(hash: string): Promise<number[] | null> {
    if (!getEnv("DATABASE_URL")) return null;
    try {
        const sql = await getPool();
        const [row] = await sql`
            SELECT embedding::text FROM embedding_cache WHERE content_hash = ${hash}
        `;
        if (row?.embedding) {
            // pgvector returns as string like "[0.1,0.2,...]"
            return JSON.parse(row.embedding);
        }
    } catch {
        // Cache miss or DB unavailable
    }
    return null;
}

/**
 * Store embedding in PostgreSQL cache
 */
async function cacheEmbedding(hash: string, embedding: number[], model: string): Promise<void> {
    if (!getEnv("DATABASE_URL")) return;
    try {
        const sql = await getPool();
        const vecStr = `[${embedding.join(",")}]`;
        await sql`
            INSERT INTO embedding_cache (content_hash, embedding, model, dimension)
            VALUES (${hash}, ${vecStr}::vector, ${model}, ${embedding.length})
            ON CONFLICT (content_hash) DO NOTHING
        `;
    } catch {
        // Cache write failure is non-critical
    }
}

/**
 * Main function to generate embeddings
 *
 * Uses content-hash caching to avoid redundant API calls when the same
 * text is embedded multiple times.
 *
 * @param text - Text to embed
 * @param config - Optional config override (uses auto-detection if not provided)
 * @returns Embedding result with vector, model, and provider info
 * @throws Error if no embedding model is available
 */
export async function generateEmbedding(
    text: string,
    config?: EmbeddingConfig
): Promise<EmbeddingResult> {
    const embeddingConfig = config || detectEmbeddingConfig();

    if (!embeddingConfig) {
        throw new Error(
            "No embedding model available. Configure EMBEDDING_MODEL in .env or enable a " +
            "provider with embedding support (OpenAI, Gemini, Azure, or local Ollama)."
        );
    }

    const { model, provider } = embeddingConfig;

    // Check content-hash cache first
    const hash = await contentHash(text);
    const cached = await getCachedEmbedding(hash);
    if (cached) {
        return { embedding: cached, model, provider };
    }

    let embedding: number[];

    switch (provider) {
        case "openai":
            embedding = await generateOpenAIEmbedding(text, model);
            break;
        case "gemini":
            embedding = await generateGeminiEmbedding(text, model);
            break;
        case "azure":
            embedding = await generateAzureEmbedding(text, model);
            break;
        case "local":
            embedding = await generateLocalEmbedding(text, model);
            break;
        default:
            throw new Error(`Unknown embedding provider: ${provider}`);
    }

    // Cache the new embedding
    await cacheEmbedding(hash, embedding, model);

    return {
        embedding,
        model,
        provider
    };
}

/**
 * Get the current embedding configuration (for debugging/info)
 */
export function getEmbeddingInfo(): EmbeddingConfig | null {
    return detectEmbeddingConfig();
}

