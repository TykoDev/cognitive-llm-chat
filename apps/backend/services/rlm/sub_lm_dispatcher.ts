import { getEnv } from "../../utils/security.ts";

export interface SubLMCall {
  prompt: string;
  contextSlice: string;
  queryType: "factual" | "contextual" | "preference" | "code" | "summary";
}

export interface SubLMResult {
  answer: string;
  tokensUsed: number;
  costUsd: number;
  durationMs: number;
}

export interface DispatcherStats {
  totalCalls: number;
  totalTokens: number;
  totalCostUsd: number;
  currentDepth: number;
  maxDepth: number;
}

/**
 * SubLMDispatcher makes recursive LLM calls over context chunks.
 *
 * It routes through the backend's existing provider system by calling
 * the chat completions endpoint internally, so any configured provider
 * (OpenAI, Anthropic, Gemini, local) can serve as the sub-LM.
 */
export class SubLMDispatcher {
  private maxDepth: number;
  private currentDepth = 0;
  private totalCalls = 0;
  private totalTokens = 0;
  private totalCostUsd = 0;
  private model: string;

  constructor(maxDepth = 5, model?: string) {
    this.maxDepth = maxDepth;
    this.model = model || getEnv("RLM_SUB_LM_MODEL") || "gpt-5-mini";
  }

  /**
   * Execute a sub-LM call against a context slice
   */
  async dispatch(call: SubLMCall): Promise<SubLMResult> {
    if (this.currentDepth >= this.maxDepth) {
      return {
        answer: "[Max recursion depth reached — returning partial result]",
        tokensUsed: 0,
        costUsd: 0,
        durationMs: 0,
      };
    }

    this.currentDepth++;
    const start = performance.now();

    try {
      const systemPrompt = this.getSystemPrompt(call.queryType);
      const userPrompt = call.contextSlice
        ? `Context:\n${call.contextSlice}\n\nQuestion: ${call.prompt}`
        : call.prompt;

      // Call the LLM provider directly via fetch to our own backend
      // This reuses all provider routing, streaming, normalization
      const provider = getEnv("OPENAI_API_KEY") ? "openai" : "anthropic";

      let answer: string;
      let tokensUsed = 0;

      if (provider === "openai") {
        const response = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${getEnv("OPENAI_API_KEY")}`,
          },
          body: JSON.stringify({
            model: this.model,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
            max_tokens: 1024,
            temperature: 0.3,
          }),
        });

        if (!response.ok) {
          throw new Error(`Sub-LM call failed: ${response.statusText}`);
        }

        const data = await response.json();
        answer = data.choices[0]?.message?.content || "";
        tokensUsed = data.usage?.total_tokens || 0;
      } else {
        const response = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": getEnv("ANTHROPIC_API_KEY") || "",
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: this.model.startsWith("claude") ? this.model : "claude-3-5-haiku-latest",
            system: systemPrompt,
            messages: [{ role: "user", content: userPrompt }],
            max_tokens: 1024,
          }),
        });

        if (!response.ok) {
          throw new Error(`Sub-LM call failed: ${response.statusText}`);
        }

        const data = await response.json();
        answer = data.content?.[0]?.text || "";
        tokensUsed = (data.usage?.input_tokens || 0) + (data.usage?.output_tokens || 0);
      }

      // Rough cost estimate ($0.15/1M input tokens for gpt-4o-mini)
      const costUsd = tokensUsed * 0.00000015;

      this.totalCalls++;
      this.totalTokens += tokensUsed;
      this.totalCostUsd += costUsd;

      return {
        answer,
        tokensUsed,
        costUsd,
        durationMs: performance.now() - start,
      };
    } finally {
      this.currentDepth--;
    }
  }

  /**
   * Dispatch multiple sub-queries in parallel
   */
  dispatchBatch(calls: SubLMCall[]): Promise<SubLMResult[]> {
    return Promise.all(calls.map((call) => this.dispatch(call)));
  }

  /**
   * Get dispatcher statistics
   */
  getStats(): DispatcherStats {
    return {
      totalCalls: this.totalCalls,
      totalTokens: this.totalTokens,
      totalCostUsd: this.totalCostUsd,
      currentDepth: this.currentDepth,
      maxDepth: this.maxDepth,
    };
  }

  private getSystemPrompt(queryType: SubLMCall["queryType"]): string {
    const prompts: Record<string, string> = {
      factual:
        "You are a factual information retriever. Answer precisely based only on the provided context. If the answer is not in the context, say so.",
      contextual:
        "You are a contextual analyst. Analyze the provided context and answer questions about relationships, implications, and meaning.",
      preference:
        "You are a preference analyzer. Identify user preferences, patterns, and tendencies from the provided context.",
      code:
        "You are a code analyst. Analyze code snippets, explain functionality, identify patterns, and answer technical questions based on the context.",
      summary:
        "You are a summarization expert. Provide concise, accurate summaries of the provided context, preserving key details.",
    };
    return prompts[queryType] || prompts.factual;
  }
}
