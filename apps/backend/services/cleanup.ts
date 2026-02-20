/**
 * Document Cleanup Service
 * 
 * Provides automated TTL-based cleanup of expired RAG documents.
 * Runs as a background job to remove documents past their expiration time.
 */

import { getEnv } from "../utils/security.ts";

const kv = await Deno.openKv();

// Cleanup interval (default: 1 hour)
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

let cleanupIntervalId: number | null = null;

/**
 * Run a single cleanup pass
 * Iterates through all documents and removes expired ones
 */
export async function runCleanup(): Promise<{ deleted: number; scanned: number }> {
    const now = Date.now();
    let deleted = 0;
    let scanned = 0;
    
    try {
        // Iterate all document entries under the "documents" prefix
        const entries = kv.list<unknown>({ prefix: ["documents"] });
        
        for await (const entry of entries) {
            scanned++;
            
            // Extract document data
            const document = entry.value as { expiresAt?: number } | null;
            
            if (!document) {
                // Invalid entry, delete it
                await kv.delete(entry.key);
                deleted++;
                continue;
            }
            
            // Check if document has expired
            if (document.expiresAt && document.expiresAt < now) {
                await kv.delete(entry.key);
                deleted++;
            }
        }
        
        if (deleted > 0) {
            console.log(`[cleanup] Removed ${deleted} expired documents (scanned ${scanned})`);
        }
    } catch (error) {
        console.error("[cleanup] Error during cleanup:", error);
    }
    
    return { deleted, scanned };
}

/**
 * Start the cleanup background job
 * Runs at configured interval (default: hourly)
 */
export function startCleanupJob(): void {
    if (cleanupIntervalId !== null) {
        console.log("[cleanup] Cleanup job already running");
        return;
    }
    
    const ttlHours = parseInt(getEnv("RAG_TTL_HOURS") || "720", 10);
    
    if (ttlHours <= 0) {
        console.log("[cleanup] TTL disabled (RAG_TTL_HOURS <= 0), cleanup job not started");
        return;
    }
    
    console.log(`[cleanup] Starting cleanup job (interval: ${CLEANUP_INTERVAL_MS / 1000 / 60} minutes, TTL: ${ttlHours} hours)`);
    
    // Run initial cleanup after a short delay
    setTimeout(() => {
        runCleanup().catch(err => console.error("[cleanup] Initial cleanup failed:", err));
    }, 10000); // 10 second delay after startup
    
    // Schedule recurring cleanup
    cleanupIntervalId = setInterval(() => {
        runCleanup().catch(err => console.error("[cleanup] Scheduled cleanup failed:", err));
    }, CLEANUP_INTERVAL_MS);
}

/**
 * Stop the cleanup background job
 */
export function stopCleanupJob(): void {
    if (cleanupIntervalId !== null) {
        clearInterval(cleanupIntervalId);
        cleanupIntervalId = null;
        console.log("[cleanup] Cleanup job stopped");
    }
}

/**
 * Manually trigger cleanup (for testing/admin)
 */
export async function triggerCleanup(): Promise<{ deleted: number; scanned: number }> {
    console.log("[cleanup] Manual cleanup triggered");
    return await runCleanup();
}
