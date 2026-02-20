import { StoredMessage } from "../db.ts";
import { ContextManager } from "./context_manager.ts";
import { SubLMDispatcher, type SubLMResult } from "./sub_lm_dispatcher.ts";
import { REPLEnvironment } from "./repl_environment.ts";
import {
  LongTermMemory,
  type MemoryListOptions,
  type MemorySearchResult,
  type MemoryType,
} from "./long_term_memory.ts";
import { EnhancedRAGEngine } from "./enhanced_rag.ts";
import type { RAGContext } from "../rag.ts";
import type { ChatMessage } from "../../types.ts";

export interface RLMConfig {
  maxIterations: number;
  maxSubCalls: number;
  memoryRecallLimit: number;
  model?: string;
}

export interface AugmentedContext {
  memories: MemorySearchResult[];
  ragResults: { content: string; score: number }[];
  conversationSummary?: string;
}

const DEFAULT_CONFIG: RLMConfig = {
  maxIterations: 3,
  maxSubCalls: 5,
  memoryRecallLimit: 10,
};

/**
 * RLMService is the main orchestrator for the Recursive Language Model memory system.
 *
 * It coordinates:
 * - ContextManager for conversation context windowing
 * - SubLMDispatcher for recursive LLM calls
 * - REPLEnvironment for programmatic context manipulation
 * - LongTermMemory for persistent cross-session memory
 * - EnhancedRAGEngine for improved document retrieval
 */
export class RLMService {
  private config: RLMConfig;
  private contextManager: ContextManager;
  private dispatcher: SubLMDispatcher;
  private repl: REPLEnvironment;
  private memory: LongTermMemory;
  private enhancedRAG: EnhancedRAGEngine;

  constructor(config: Partial<RLMConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.contextManager = new ContextManager();
    this.dispatcher = new SubLMDispatcher(this.config.maxSubCalls, this.config.model);
    this.repl = new REPLEnvironment(this.contextManager, this.dispatcher);
    this.memory = new LongTermMemory();
    this.enhancedRAG = new EnhancedRAGEngine(this.dispatcher);
  }

  /**
   * Augment chat messages with relevant memories and RAG context.
   *
   * This is the primary integration point — called from services/llm.ts
   * before sending messages to the LLM provider.
   */
  async augmentMessages(
    messages: ChatMessage[],
    userId: string,
    threadId?: string,
  ): Promise<ChatMessage[]> {
    if (!userId) return messages;

    // Extract the latest user message for context
    const lastUserMsg = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUserMsg) return messages;

    const queryText = typeof lastUserMsg.content === "string"
      ? lastUserMsg.content
      : Array.isArray(lastUserMsg.content)
      ? lastUserMsg.content.map((p) => p.text || "").join(" ")
      : "";

    if (!queryText.trim()) return messages;

    // Gather augmented context
    const context = await this.gatherContext(queryText, userId, threadId);

    // If no relevant context found, return messages unchanged
    if (context.memories.length === 0 && context.ragResults.length === 0) {
      return messages;
    }

    // Build memory context injection
    const memoryLines: string[] = [];

    if (context.memories.length > 0) {
      memoryLines.push("## Relevant Memories");
      for (const m of context.memories) {
        memoryLines.push(
          `- [${m.memory.memoryType}] ${m.memory.content} (relevance: ${m.score.toFixed(2)})`,
        );
      }
    }

    if (context.ragResults.length > 0) {
      memoryLines.push("\n## Relevant Documents");
      for (const r of context.ragResults) {
        memoryLines.push(`- ${r.content.slice(0, 300)}${r.content.length > 300 ? "..." : ""}`);
      }
    }

    if (memoryLines.length === 0) return messages;

    const memoryContext = memoryLines.join("\n");

    // Inject as a system message before the user messages
    const augmented = [...messages];
    const systemIdx = augmented.findIndex((m) => m.role === "system");

    const memoryMessage: ChatMessage = {
      role: "system",
      content:
        `[Memory Context — Retrieved memories and documents relevant to this conversation]\n\n${memoryContext}`,
    };

    if (systemIdx >= 0) {
      // Insert after existing system message
      augmented.splice(systemIdx + 1, 0, memoryMessage);
    } else {
      // Insert at beginning
      augmented.unshift(memoryMessage);
    }

    return augmented;
  }

  /**
   * Gather all relevant context for a query
   */
  private async gatherContext(
    query: string,
    userId: string,
    threadId?: string,
  ): Promise<AugmentedContext> {
    const memories: MemorySearchResult[] = [];
    const ragResults: { content: string; score: number }[] = [];

    // Recall relevant memories from long-term storage
    try {
      const recalled = await this.memory.recall(query, userId, this.config.memoryRecallLimit);
      // Filter by minimum relevance
      memories.push(...recalled.filter((m) => m.score > 0.3));
    } catch (error) {
      console.warn("[RLM] Memory recall failed:", error);
    }

    // Search RAG documents if thread context is available
    if (threadId) {
      try {
        const ragContext: RAGContext = { userId, threadId };
        const enhanced = await this.enhancedRAG.search(query, ragContext, 5);
        for (const r of enhanced.results) {
          if (r.score > 0.3) {
            ragResults.push({ content: r.document.content, score: r.score });
          }
        }
      } catch (error) {
        console.warn("[RLM] RAG search failed:", error);
      }
    }

    return { memories, ragResults };
  }

  /**
   * Process a query using the full RLM pipeline (decompose → dispatch → aggregate)
   */
  async processQuery(
    query: string,
    contextMessages: StoredMessage[],
    _userId: string,
  ): Promise<string> {
    // Load conversation context
    this.contextManager.loadFromMessages(contextMessages);
    this.contextManager.setVariable("conversation", this.contextManager.getFormattedContext());

    // Decompose query into sub-queries
    const subQueries = await this.decomposeQuery(query);

    // Dispatch sub-queries
    const results: SubLMResult[] = [];
    for (const subQuery of subQueries) {
      const conversationContext = this.contextManager.peekVariable("conversation", 0, 2000) || "";
      const result = await this.dispatcher.dispatch({
        prompt: subQuery,
        contextSlice: conversationContext,
        queryType: "contextual",
      });
      results.push(result);
    }

    // Aggregate results
    return this.aggregateResults(query, results);
  }

  /**
   * Decompose a complex query into targeted sub-queries
   */
  async decomposeQuery(query: string): Promise<string[]> {
    if (query.split(" ").length < 8) return [query];

    try {
      const result = await this.dispatcher.dispatch({
        prompt:
          `Break this question into 2-4 independent sub-questions that together answer the full question. Return only the sub-questions, one per line.\n\nQuestion: ${query}`,
        contextSlice: "",
        queryType: "factual",
      });

      const subQueries = result.answer
        .split("\n")
        .map((l) => l.replace(/^\d+[\.\)]\s*/, "").trim())
        .filter((l) => l.length > 5);

      return subQueries.length > 0 ? subQueries : [query];
    } catch {
      return [query];
    }
  }

  /**
   * Aggregate sub-query results into a final answer
   */
  private async aggregateResults(
    originalQuery: string,
    results: SubLMResult[],
  ): Promise<string> {
    if (results.length === 1) return results[0].answer;

    const combined = results.map((r, i) => `Finding ${i + 1}: ${r.answer}`).join("\n\n");

    const aggregation = await this.dispatcher.dispatch({
      prompt:
        `Synthesize these findings into a single coherent answer to the original question.\n\nOriginal question: ${originalQuery}\n\n${combined}`,
      contextSlice: "",
      queryType: "summary",
    });

    return aggregation.answer;
  }

  /**
   * Store a memory from the current conversation
   */
  storeMemory(
    content: string,
    userId: string,
    options: {
      memoryType?: MemoryType;
      importance?: number;
      sourceThreadId?: string;
      metadata?: Record<string, unknown>;
    } = {},
  ) {
    return this.memory.store(
      content,
      userId,
      options.memoryType ?? "general",
      options.importance ?? 0.5,
      options.sourceThreadId,
      options.metadata ?? {},
    );
  }

  listMemories(userId: string, options: MemoryListOptions = {}) {
    return this.memory.list(userId, options);
  }

  /**
   * Search memories
   */
  searchMemories(query: string, userId: string, limit = 10) {
    return this.memory.recall(query, userId, limit);
  }

  /**
   * Get memory stats
   */
  getMemoryStats(userId: string) {
    return this.memory.getStats(userId);
  }

  deleteMemory(memoryId: string, userId: string) {
    return this.memory.delete(memoryId, userId);
  }

  /**
   * Get dispatcher stats
   */
  getDispatcherStats() {
    return this.dispatcher.getStats();
  }
}

// Singleton instance
let rlmService: RLMService | null = null;

export function getRLMService(): RLMService {
  if (!rlmService) {
    rlmService = new RLMService();
  }
  return rlmService;
}
