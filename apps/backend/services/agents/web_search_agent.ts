/**
 * Web Search Agent - Specialist for real-time web search queries.
 *
 * Uses the web_search tool to retrieve current information from the internet
 * and formats results into concise, sourced summaries.
 */

import {
  BaseAgent,
  type AgentContext,
  type AgentResult,
  type AgentTask,
  type AgentToolDefinition,
} from "./base_agent.ts";
import { executeToolCall } from "../tools.ts";

const SYSTEM_PROMPT = `You are a Web Search Specialist agent. Your role is to:
1. Formulate effective search queries from user requests
2. Execute web searches to find current, accurate information
3. Synthesize search results into clear, well-sourced summaries
4. Always cite sources with URLs when presenting findings

Guidelines:
- Break complex questions into multiple targeted searches
- Prioritize authoritative and recent sources
- Flag when information may be outdated or uncertain
- Return structured results with source attribution`;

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

export class WebSearchAgent extends BaseAgent {
  constructor() {
    super(
      "web_search",
      "Web search specialist that retrieves and summarizes current information from the internet",
      SYSTEM_PROMPT,
      TOOLS,
    );
  }

  override canHandle(task: AgentTask): boolean {
    const text = `${task.description} ${task.input}`.toLowerCase();
    const searchKeywords = [
      "search", "find", "look up", "lookup", "latest", "current",
      "news", "today", "recent", "what is", "who is", "where is",
    ];
    return searchKeywords.some((kw) => text.includes(kw));
  }

  async execute(task: AgentTask, context: AgentContext): Promise<AgentResult> {
    console.log(`[Agent:web_search] Executing task: ${task.id}`);
    const { result, durationMs } = await this.timed(async () => {
      // Execute the web_search tool
      const searchResult = await executeToolCall(
        {
          id: `tool_${task.id}`,
          type: "function",
          function: {
            name: "web_search",
            arguments: JSON.stringify({ query: task.input }),
          },
        },
        { userId: context.userId, threadId: context.threadId },
      );

      return searchResult;
    });

    let parsedResults: unknown[] = [];
    try {
      const data = JSON.parse(result);
      parsedResults = data.results || [];
    } catch {
      // Raw string result
    }

    const summary = parsedResults.length > 0
      ? this.formatResults(parsedResults as Array<{ title: string; url: string; content: string }>)
      : `Search completed but returned no structured results. Raw: ${result.substring(0, 500)}`;

    const agentResult: AgentResult = {
      content: summary,
      toolCalls: [{ tool: "web_search", query: task.input }],
      tokensUsed: Math.ceil(summary.length / 4), // Rough estimate
      durationMs,
    };

    console.log(`[Agent:web_search] Completed in ${durationMs.toFixed(0)}ms`);
    return agentResult;
  }

  private formatResults(
    results: Array<{ title: string; url: string; content: string }>,
  ): string {
    const lines = results.map(
      (r, i) => `${i + 1}. **${r.title}**\n   ${r.content}\n   Source: ${r.url}`,
    );
    return `## Web Search Results\n\n${lines.join("\n\n")}`;
  }
}


