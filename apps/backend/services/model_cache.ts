/**
 * Model Cache Service
 * 
 * In-memory caching for model metadata with per-provider TTL and auto-refresh.
 * Cache is cleared on server restart.
 */

import { ModelInfo } from "../shared/schemas.ts";

export interface CacheEntry {
  models: ModelInfo[];
  fetchedAt: number;
  expiresAt: number;
}

export interface CacheStatus {
  provider: string;
  modelCount: number;
  fetchedAt: Date | null;
  expiresAt: Date | null;
  isStale: boolean;
  ttlSeconds: number;
}

// TTL configuration per provider type (in milliseconds)
const CACHE_TTL: Record<string, number> = {
  // API-fetched providers - shorter TTL (1 hour)
  openai: 60 * 60 * 1000,
  openrouter: 60 * 60 * 1000,
  gemini: 60 * 60 * 1000,
  anthropic: 60 * 60 * 1000,
  compatible: 30 * 60 * 1000, // 30 min for third-party APIs
  
  // Config-based providers - longer TTL (24 hours)
  azure: 24 * 60 * 60 * 1000,
  static: 24 * 60 * 60 * 1000, // Static capability maps
};

const DEFAULT_TTL = 60 * 60 * 1000; // 1 hour default

class ModelCacheService {
  private cache: Map<string, CacheEntry> = new Map();
  private fetchInProgress: Map<string, Promise<ModelInfo[]>> = new Map();

  /**
   * Get TTL for a specific provider
   */
  private getTTL(provider: string): number {
    return CACHE_TTL[provider] ?? DEFAULT_TTL;
  }

  /**
   * Check if cache entry is valid (exists and not expired)
   */
  isValid(provider: string): boolean {
    const entry = this.cache.get(provider);
    if (!entry) return false;
    return Date.now() < entry.expiresAt;
  }

  /**
   * Check if cache entry is stale (expired but exists)
   */
  isStale(provider: string): boolean {
    const entry = this.cache.get(provider);
    if (!entry) return true;
    return Date.now() >= entry.expiresAt;
  }

  /**
   * Get cached models for a provider (returns null if not cached or expired)
   */
  get(provider: string): ModelInfo[] | null {
    if (!this.isValid(provider)) return null;
    return this.cache.get(provider)?.models ?? null;
  }

  /**
   * Set cache entry for a provider
   */
  set(provider: string, models: ModelInfo[]): void {
    const now = Date.now();
    const ttl = this.getTTL(provider);
    this.cache.set(provider, {
      models,
      fetchedAt: now,
      expiresAt: now + ttl,
    });
  }

  /**
   * Invalidate cache for a specific provider or all providers
   */
  invalidate(provider?: string): void {
    if (provider) {
      this.cache.delete(provider);
    } else {
      this.cache.clear();
    }
  }

  /**
   * Get cache status for monitoring
   */
  getStatus(): CacheStatus[] {
    const statuses: CacheStatus[] = [];
    const now = Date.now();

    for (const [provider, entry] of this.cache.entries()) {
      statuses.push({
        provider,
        modelCount: entry.models.length,
        fetchedAt: new Date(entry.fetchedAt),
        expiresAt: new Date(entry.expiresAt),
        isStale: now >= entry.expiresAt,
        ttlSeconds: Math.max(0, Math.round((entry.expiresAt - now) / 1000)),
      });
    }

    return statuses;
  }

  /**
   * Get or fetch models with deduplication of concurrent requests
   * 
   * This prevents multiple simultaneous fetches for the same provider
   * when the cache is cold or expired.
   */
  getOrFetch(
    provider: string,
    fetcher: () => Promise<ModelInfo[]>,
    forceRefresh = false
  ): Promise<ModelInfo[]> {
    // Return cached if valid and not forcing refresh
    if (!forceRefresh && this.isValid(provider)) {
      return Promise.resolve(this.get(provider)!);
    }

    // Check if a fetch is already in progress for this provider
    const inProgress = this.fetchInProgress.get(provider);
    if (inProgress) {
      return inProgress;
    }

    // Start new fetch
    const fetchPromise = fetcher()
      .then((models) => {
        this.set(provider, models);
        return models;
      })
      .finally(() => {
        this.fetchInProgress.delete(provider);
      });

    this.fetchInProgress.set(provider, fetchPromise);
    return fetchPromise;
  }

  /**
   * Get all cached models across all providers
   */
  getAllCached(): ModelInfo[] {
    const allModels: ModelInfo[] = [];
    for (const entry of this.cache.values()) {
      allModels.push(...entry.models);
    }
    return allModels;
  }

  /**
   * Get total count of cached models
   */
  getTotalCount(): number {
    let count = 0;
    for (const entry of this.cache.values()) {
      count += entry.models.length;
    }
    return count;
  }
}

// Export singleton instance
export const modelCache = new ModelCacheService();
