/**
 * Text Chunking Service for RAG
 * 
 * Implements a recursive text splitter that respects semantic boundaries
 * (paragraphs → sentences → words) while maintaining configurable chunk
 * sizes and overlap for context preservation.
 */

import { getEnv } from "../utils/security.ts";

export interface Chunk {
    content: string;
    index: number;
    metadata: {
        start: number;      // Character offset in original text
        end: number;        // Character offset end
        total: number;      // Total number of chunks
    };
}

export interface ChunkingOptions {
    chunkSize?: number;     // Max characters per chunk
    overlap?: number;       // Overlap between chunks
}

// Separator hierarchy for recursive splitting
const SEPARATORS = [
    "\n\n",     // Paragraphs
    "\n",       // Lines
    ". ",       // Sentences
    "? ",       // Questions
    "! ",       // Exclamations
    "; ",       // Semi-colons
    ", ",       // Commas
    " ",        // Words
    ""          // Characters (last resort)
];

/**
 * Get chunking configuration from environment variables
 */
function getChunkingConfig(): Required<ChunkingOptions> {
    const chunkSize = parseInt(getEnv("RAG_CHUNK_SIZE") || "500", 10);
    const overlap = parseInt(getEnv("RAG_CHUNK_OVERLAP") || "50", 10);
    
    return {
        chunkSize: isNaN(chunkSize) ? 500 : chunkSize,
        overlap: isNaN(overlap) ? 50 : overlap
    };
}

/**
 * Split text by a separator while keeping the separator at the end of each piece
 */
function splitBySeparator(text: string, separator: string): string[] {
    if (separator === "") {
        // Split into individual characters
        return text.split("");
    }
    
    const parts = text.split(separator);
    const result: string[] = [];
    
    for (let i = 0; i < parts.length; i++) {
        if (i < parts.length - 1) {
            // Add separator back to maintain readability
            result.push(parts[i] + separator);
        } else if (parts[i]) {
            // Last part doesn't need separator
            result.push(parts[i]);
        }
    }
    
    return result;
}

/**
 * Recursively split text into chunks respecting semantic boundaries
 */
function recursiveSplit(
    text: string, 
    separators: string[], 
    chunkSize: number
): string[] {
    const result: string[] = [];
    
    if (text.length <= chunkSize) {
        if (text.trim()) {
            result.push(text);
        }
        return result;
    }
    
    // Find the best separator that produces chunks
    let separator = separators[0];
    let nextSeparators = separators.slice(1);
    
    // Try each separator until we find one that splits the text
    for (let i = 0; i < separators.length; i++) {
        if (text.includes(separators[i])) {
            separator = separators[i];
            nextSeparators = separators.slice(i + 1);
            break;
        }
    }
    
    const splits = splitBySeparator(text, separator);
    
    let currentChunk = "";
    
    for (const split of splits) {
        const potentialChunk = currentChunk + split;
        
        if (potentialChunk.length <= chunkSize) {
            currentChunk = potentialChunk;
        } else {
            // Current chunk is full, save it
            if (currentChunk.trim()) {
                result.push(currentChunk);
            }
            
            // Check if the split itself is too large
            if (split.length > chunkSize) {
                // Recursively split with finer separators
                if (nextSeparators.length > 0) {
                    const subChunks = recursiveSplit(split, nextSeparators, chunkSize);
                    result.push(...subChunks);
                    currentChunk = "";
                } else {
                    // Last resort: force split at chunkSize
                    let remaining = split;
                    while (remaining.length > chunkSize) {
                        result.push(remaining.slice(0, chunkSize));
                        remaining = remaining.slice(chunkSize);
                    }
                    currentChunk = remaining;
                }
            } else {
                currentChunk = split;
            }
        }
    }
    
    // Don't forget the last chunk
    if (currentChunk.trim()) {
        result.push(currentChunk);
    }
    
    return result;
}

/**
 * Apply overlap between chunks to preserve context
 */
function applyOverlap(chunks: string[], overlap: number): string[] {
    if (overlap <= 0 || chunks.length <= 1) {
        return chunks;
    }
    
    const result: string[] = [];
    
    for (let i = 0; i < chunks.length; i++) {
        let chunk = chunks[i];
        
        // Add overlap from previous chunk
        if (i > 0) {
            const prevChunk = chunks[i - 1];
            const overlapText = prevChunk.slice(-overlap);
            
            // Find a clean break point (word boundary)
            const spaceIndex = overlapText.indexOf(" ");
            const cleanOverlap = spaceIndex > 0 ? overlapText.slice(spaceIndex + 1) : overlapText;
            
            if (cleanOverlap && !chunk.startsWith(cleanOverlap)) {
                chunk = "..." + cleanOverlap + chunk;
            }
        }
        
        result.push(chunk);
    }
    
    return result;
}

/**
 * Main chunking function - splits text into semantically meaningful chunks
 * 
 * @param text - The text to chunk
 * @param options - Optional override for chunk size and overlap
 * @returns Array of Chunk objects with content and metadata
 */
export function chunkText(text: string, options?: ChunkingOptions): Chunk[] {
    const config = getChunkingConfig();
    const chunkSize = options?.chunkSize ?? config.chunkSize;
    const overlap = options?.overlap ?? config.overlap;
    
    // Normalize whitespace
    const normalizedText = text
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n")
        .trim();
    
    if (!normalizedText) {
        return [];
    }
    
    // If text is small enough, return as single chunk
    if (normalizedText.length <= chunkSize) {
        return [{
            content: normalizedText,
            index: 0,
            metadata: {
                start: 0,
                end: normalizedText.length,
                total: 1
            }
        }];
    }
    
    // Recursively split the text
    const rawChunks = recursiveSplit(normalizedText, SEPARATORS, chunkSize);
    
    // Apply overlap for context preservation
    const overlappedChunks = applyOverlap(rawChunks, overlap);
    
    // Build final chunks with metadata
    const chunks: Chunk[] = [];
    let charOffset = 0;
    
    for (let i = 0; i < overlappedChunks.length; i++) {
        const content = overlappedChunks[i].trim();
        if (!content) continue;
        
        // Find actual position in original text (approximate due to overlap)
        const originalContent = rawChunks[i]?.trim() || content;
        const startPos = normalizedText.indexOf(originalContent, charOffset);
        const start = startPos >= 0 ? startPos : charOffset;
        const end = start + originalContent.length;
        
        chunks.push({
            content,
            index: chunks.length,
            metadata: {
                start,
                end,
                total: 0 // Will be updated after all chunks are created
            }
        });
        
        charOffset = end;
    }
    
    // Update total count in all chunks
    const total = chunks.length;
    for (const chunk of chunks) {
        chunk.metadata.total = total;
    }
    
    return chunks;
}

/**
 * Estimate token count for a text (rough approximation)
 * Useful for validating chunk sizes against embedding model limits
 */
export function estimateTokens(text: string): number {
    // Rough estimate: ~4 characters per token for English
    return Math.ceil(text.length / 4);
}
