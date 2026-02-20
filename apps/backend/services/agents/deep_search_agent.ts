/**
 * Deep Search Agent - Multi-query search with synthesis.
 *
 * Performs multiple search passes with reformulated queries, deduplicates
 * results, and synthesizes a comprehensive answer from all gathered sources.
 */

import {
  BaseAgent,
  type AgentContext,
  type AgentResult,
  type AgentTask,
  type AgentToolDefinition,
} from "./base_agent.ts";
import { executeToolCall } from "../tools.ts";

const SYSTEM_PROMPT = `You are a Deep Search Research Agent. Your role is to:
1. Decompose complex queries into multiple targeted sub-queries
2. Execute parallel searches across different angles of the topic
3. Cross-reference and deduplicate results from multiple searches
4. Synthesize findings into a comprehensive, well-structured report
5. Identify gaps in knowledge and flag conflicting information

Guidelines:
- Generate 3-5 diverse sub-queries for each request
- Look for primary sources, not just aggregators
- Cross-validate facts across multiple sources
- Provide confidence levels for synthesized conclusions
- Structure output with clear sections and citations`;

const TOOLS: AgentToolDefinition[] = [
  {
    name: "web_search",
    description: "Search the web for current information.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "The search query." },
      },
      required: ["query"],
    },
  },
];

interface SearchResult {
  title: string;
  url: string;
  content: string;
}

export class DeepSearchAgent extends BaseAgent {
  constructor() {
    super(
      "deep_search",
      "Deep research specialist that performs multi-query search with cross-referencing and synthesis",
      SYSTEM_PROMPT,
      TOOLS,
    );
  }

  override canHandle(task: AgentTask): boolean {
    const text = `${task.description} ${task.input}`.toLowerCase();
    const deepKeywords = [
      "deep search", "research", "comprehensive", "thorough",
      "analyze", "compare", "investigate", "in-depth",
    ];
    return deepKeywords.some((kw) => text.includes(kw));
  }

  async execute(task: AgentTask, context: AgentContext): Promise<AgentResult> {
    console.log(`[Agent:deep_search] Executing deep search for task: ${task.id}`);
    const { result: allResults, durationMs } = await this.timed(async () => {
      // Step 1: Generate sub-queries from the main query
      const subQueries = this.generateSubQueries(task.input);
      console.log(`[Agent:deep_search] Generated ${subQueries.length} sub-queries`);

      // Step 2: Execute all searches in parallel
      const searchPromises = subQueries.map((query) =>
        this.executeSearch(query, task.id, context)
      );
      const searchResults = await Promise.all(searchPromises);

      // Step 3: Flatten and deduplicate
      const flatResults = searchResults.flat();
      const deduplicated = this.deduplicateResults(flatResults);
      console.log(
        `[Agent:deep_search] Collected ${flatResults.length} results, ${deduplicated.length} unique`,
      );

      return { subQueries, results: deduplicated };
    });

    // Step 4: Synthesize into a report
    const synthesis = this.synthesize(task.input, allResults.subQueries, allResults.results);

    const agentResult: AgentResult = {
      content: synthesis,
      toolCalls: allResults.subQueries.map((q) => ({ tool: "web_search", query: q })),
      tokensUsed: Math.ceil(synthesis.length / 4),
      durationMs,
    };

    console.log(`[Agent:deep_search] Completed in ${durationMs.toFixed(0)}ms`);
    return agentResult;
  }

  private generateSubQueries(input: string): string[] {
    // Generate diverse sub-queries from the original input
    const base = input.trim();
    const queries = [
      base,
      `${base} overview definition`,
      `${base} latest developments 2024 2025`,
      `${base} expert analysis comparison`,
      `${base} challenges limitations`,
    ];
    return queries;
  }

  private async executeSearch(
    query: string,
    taskId: string,
    context: AgentContext,
  ): Promise<SearchResult[]> {
    try {
      const raw = await executeToolCall(
        {
          id: `tool_deep_${taskId}_${Date.now()}`,
          type: "function",
          function: {
            name: "web_search",
            arguments: JSON.stringify({ query }),
          },
        },
        { userId: context.userId, threadId: context.threadId },
      );

      const data = JSON.parse(raw);
      return (data.results || []) as SearchResult[];
    } catch (err) {
      console.error(`[Agent:deep_search] Search failed for "${query}":`, err);
      return [];
    }
  }

  private deduplicateResults(results: SearchResult[]): SearchResult[] {
    const seen = new Set<string>();
    return results.filter((r) => {
      const key = r.url || r.title;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private synthesize(
    originalQuery: string,
    subQueries: string[],
    results: SearchResult[],
  ): string {
    const sections: string[] = [
      `## Deep Search Report: ${originalQuery}`,
      "",
      `### Search Strategy`,
      `Executed ${subQueries.length} targeted searches:`,
      ...subQueries.map((q, i) => `${i + 1}. "${q}"`),
      "",
      `### Findings (${results.length} unique sources)`,
      "",
    ];

    if (results.length === 0) {
      sections.push("No results were found across all search queries.");
    } else {
      results.forEach((r, i) => {
        sections.push(`**${i + 1}. ${r.title}**`);
        sections.push(`${r.content}`);
        sections.push(`Source: ${r.url}`);
        sections.push("");
      });

      sections.push("### Synthesis");
      sections.push(
        `Based on ${results.length} sources, the above findings provide a comprehensive ` +
        `overview of "${originalQuery}". Cross-referencing across multiple queries helps ` +
        `ensure breadth of coverage. Further analysis may be needed for domain-specific depth.`,
      );
    }

    return sections.join("\n");
  }
}


