import { ContextManager } from "./context_manager.ts";
import { SubLMDispatcher } from "./sub_lm_dispatcher.ts";

export interface REPLExecution {
  code: string;
  output: string;
  error?: string;
  durationMs: number;
}

/**
 * REPLEnvironment wraps the existing sandbox for RLM code execution.
 *
 * It exposes context variables and an llm_query() function to the sandbox,
 * allowing the LLM to programmatically examine, decompose, and recursively
 * call itself over context data.
 */
export class REPLEnvironment {
  private contextManager: ContextManager;
  private dispatcher: SubLMDispatcher;
  private history: REPLExecution[] = [];

  constructor(contextManager: ContextManager, dispatcher: SubLMDispatcher) {
    this.contextManager = contextManager;
    this.dispatcher = dispatcher;
  }

  /**
   * Execute code in the REPL environment.
   *
   * The code has access to:
   * - `context`: object with get(name), set(name, value), peek(name, offset, len), list()
   * - `llm_query(prompt, contextSlice?, queryType?)`: make a sub-LM call
   * - `chunk(text)`: split text into processable chunks
   *
   * Since we can't run arbitrary Python in Deno, we simulate the REPL
   * by interpreting high-level operations and delegating to the dispatcher.
   */
  async execute(code: string): Promise<REPLExecution> {
    const start = performance.now();

    try {
      // Parse the code for known operations
      const output = await this.interpretCode(code);
      const execution: REPLExecution = {
        code,
        output,
        durationMs: performance.now() - start,
      };
      this.history.push(execution);
      return execution;
    } catch (error) {
      const execution: REPLExecution = {
        code,
        output: "",
        error: error instanceof Error ? error.message : String(error),
        durationMs: performance.now() - start,
      };
      this.history.push(execution);
      return execution;
    }
  }

  /**
   * Interpret pseudo-code operations for context manipulation and LLM queries
   */
  private async interpretCode(code: string): Promise<string> {
    const lines = code.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    const outputs: string[] = [];

    for (const line of lines) {
      // context.set(name, value)
      const setMatch = line.match(/context\.set\(["'](.+?)["'],\s*["'](.+?)["']\)/);
      if (setMatch) {
        this.contextManager.setVariable(setMatch[1], setMatch[2]);
        outputs.push(`Set variable '${setMatch[1]}'`);
        continue;
      }

      // context.get(name)
      const getMatch = line.match(/context\.get\(["'](.+?)["']\)/);
      if (getMatch) {
        const v = this.contextManager.getVariable(getMatch[1]);
        outputs.push(v ? v.value : `Variable '${getMatch[1]}' not found`);
        continue;
      }

      // context.peek(name, offset, length)
      const peekMatch = line.match(/context\.peek\(["'](.+?)["'](?:,\s*(\d+))?(?:,\s*(\d+))?\)/);
      if (peekMatch) {
        const result = this.contextManager.peekVariable(
          peekMatch[1],
          parseInt(peekMatch[2] || "0"),
          parseInt(peekMatch[3] || "500"),
        );
        outputs.push(result || `Variable '${peekMatch[1]}' not found`);
        continue;
      }

      // context.list()
      if (line.includes("context.list()")) {
        const vars = this.contextManager.listVariables();
        outputs.push(JSON.stringify(vars, null, 2));
        continue;
      }

      // llm_query(prompt, context_slice, query_type)
      const queryMatch = line.match(
        /llm_query\(["'](.+?)["'](?:,\s*["'](.+?)["'])?(?:,\s*["'](.+?)["'])?\)/,
      );
      if (queryMatch) {
        const result = await this.dispatcher.dispatch({
          prompt: queryMatch[1],
          contextSlice: queryMatch[2] || "",
          queryType: (queryMatch[3] || "factual") as "factual" | "contextual" | "preference" | "code" | "summary",
        });
        outputs.push(result.answer);
        continue;
      }

      // chunk(variable_name)
      const chunkMatch = line.match(/chunk\(["'](.+?)["']\)/);
      if (chunkMatch) {
        const v = this.contextManager.getVariable(chunkMatch[1]);
        if (v) {
          const chunks = this.contextManager.chunkForProcessing(v.value);
          outputs.push(`Chunked into ${chunks.length} parts`);
        } else {
          outputs.push(`Variable '${chunkMatch[1]}' not found`);
        }
        continue;
      }

      outputs.push(`Unknown operation: ${line}`);
    }

    return outputs.join("\n");
  }

  /**
   * Get execution history
   */
  getHistory(): REPLExecution[] {
    return [...this.history];
  }

  /**
   * Get the REPL state for session persistence
   */
  getState(): Record<string, unknown> {
    return {
      variables: this.contextManager.listVariables(),
      historyLength: this.history.length,
      dispatcherStats: this.dispatcher.getStats(),
    };
  }

  /**
   * Clear the REPL environment
   */
  clear(): void {
    this.contextManager.clear();
    this.history = [];
  }
}
