import { searchDocuments, type RAGContext, type SearchResult, isRAGError } from "../rag.ts";
import { SubLMDispatcher, type SubLMResult } from "./sub_lm_dispatcher.ts";

export interface EnhancedSearchResult {
  results: SearchResult[];
  subQueries: string[];
  reranked: boolean;
  totalCandidates: number;
}

/**
 * EnhancedRAGEngine extends the existing RAG with query decomposition,
 * sub-query dispatching, and result re-ranking for improved retrieval.
 */
export class EnhancedRAGEngine {
  private dispatcher: SubLMDispatcher;

  constructor(dispatcher: SubLMDispatcher) {
    this.dispatcher = dispatcher;
  }

  /**
   * Search with query decomposition and re-ranking.
   *
   * Complex queries are decomposed into targeted sub-queries, each searched
   * independently, then results are merged and re-ranked by relevance.
   */
  async search(
    query: string,
    context: RAGContext,
    limit = 5,
  ): Promise<EnhancedSearchResult> {
    // Decompose query into sub-queries
    const subQueries = await this.decomposeQuery(query);

    // Search for each sub-query
    const allResults: SearchResult[] = [];
    const seen = new Set<string>();

    for (const subQuery of subQueries) {
      const results = await searchDocuments(subQuery, context, limit);
      if (!isRAGError(results)) {
        for (const r of results) {
          if (!seen.has(r.document.id)) {
            seen.add(r.document.id);
            allResults.push(r);
          }
        }
      }
    }

    // Re-rank if we have enough results
    let reranked = false;
    if (allResults.length > limit) {
      await this.rerank(query, allResults);
      reranked = true;
    }

    return {
      results: allResults.slice(0, limit),
      subQueries,
      reranked,
      totalCandidates: allResults.length,
    };
  }

  /**
   * Decompose a complex query into 2-5 targeted sub-queries
   */
  private async decomposeQuery(query: string): Promise<string[]> {
    // For short/simple queries, don't decompose
    if (query.split(" ").length < 6) {
      return [query];
    }

    try {
      const result: SubLMResult = await this.dispatcher.dispatch({
        prompt:
          `Decompose this search query into 2-4 simpler, targeted sub-queries that together cover the full intent. Return only the sub-queries, one per line, with no numbering or bullets.\n\nQuery: ${query}`,
        contextSlice: "",
        queryType: "factual",
      });

      const subQueries = result.answer
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 3 && l.length < 200);

      // Always include the original query
      if (subQueries.length > 0) {
        return [query, ...subQueries.slice(0, 4)];
      }
    } catch {
      // Fallback to original query on failure
    }

    return [query];
  }

  /**
   * Re-rank results by asking the LLM to score relevance
   */
  private async rerank(query: string, results: SearchResult[]): Promise<void> {
    try {
      const snippets = results
        .slice(0, 20)
        .map((r, i) => `[${i}] ${r.document.content.slice(0, 200)}`)
        .join("\n\n");

      const result: SubLMResult = await this.dispatcher.dispatch({
        prompt:
          `Given this search query, rank these document snippets by relevance. Return only the indices in order of most to least relevant, comma-separated.\n\nQuery: ${query}\n\nDocuments:\n${snippets}`,
        contextSlice: "",
        queryType: "factual",
      });

      // Parse ranking indices
      const indices = result.answer
        .match(/\d+/g)
        ?.map(Number)
        .filter((n) => n >= 0 && n < results.length);

      if (indices && indices.length > 0) {
        // Apply ranking boost to scores
        for (let rank = 0; rank < indices.length; rank++) {
          const idx = indices[rank];
          results[idx].score += (indices.length - rank) * 0.01;
        }
        results.sort((a, b) => b.score - a.score);
      }
    } catch {
      // Keep original ranking on failure
    }
  }
}
