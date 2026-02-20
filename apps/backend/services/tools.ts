import { ToolCall } from "../types.ts";
import { getEnv } from "../utils/security.ts";
import { isRAGError, type RAGContext, searchDocuments } from "./rag.ts";
import { executeCode } from "./sandbox.ts";
import { AgentRegistry } from "./agents/agent_registry.ts";
import { WorkflowEngine } from "./workflows/engine.ts";
import { ApprovalQueue } from "./workflows/approval_queue.ts";
import { callClientTool, getClientTools, listConnectedClients } from "./webmcp.ts";
import { getLoopLMController } from "./looplm/controller.ts";

// Tool execution context for scoped operations
export interface ToolContext {
  userId?: string;
  threadId?: string;
}

function sanitizeString(str: string): string {
  // Replace control characters with space
  // deno-lint-ignore no-control-regex
  return str.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, " ");
}

function sanitizeObject(obj: unknown): unknown {
  if (typeof obj === "string") return sanitizeString(obj);
  if (Array.isArray(obj)) return obj.map(sanitizeObject);
  if (typeof obj === "object" && obj !== null) {
    const newObj: Record<string, unknown> = {};
    const record = obj as Record<string, unknown>;
    for (const key in record) {
      newObj[key] = sanitizeObject(record[key]);
    }
    return newObj;
  }
  return obj;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (args: unknown, context?: ToolContext) => Promise<string>;
  validate?: (args: unknown) => { valid: boolean; error?: string };
  requiresConfirmation?: boolean;
}

export const TOOLS: Record<string, ToolDefinition> = {
  "looplm_reasoning": {
    name: "looplm_reasoning",
    description:
      "Perform deep iterative reasoning using the LoopLM inference engine. Use this for complex logic, math, code generation, general factual questions, problem solving, or any scenario where deep thinking is required. This tool has inherent knowledge and can answer general questions directly without a web_search tool.",
    parameters: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "The prompt or question to reason about.",
        },
      },
      required: ["prompt"],
    },
    execute: async (args: unknown) => {
      const { prompt } = args as { prompt: string };
      try {
        const controller = getLoopLMController();
        if (!await controller.isAvailable()) {
          return JSON.stringify({ error: "LoopLM engine is currently unavailable" });
        }
        const result = await controller.inferWithBlocks(prompt);
        return JSON.stringify({
          output: result.output,
          stats: result.ponder_stats,
        });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return JSON.stringify({ error: "LoopLM reasoning failed: " + message });
      }
    },
  },
  "web_search": {
    name: "web_search",
    description: "Search the web for current information using a search engine.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "The search query.",
        },
      },
      required: ["query"],
    },
    validate: (args: unknown) => {
      const { query } = args as { query?: string };
      if (!query || query.trim().length === 0) {
        return { valid: false, error: "Search query cannot be empty" };
      }
      return { valid: true };
    },
    execute: async (args: unknown) => {
      const { query } = args as { query: string };

      // 1. Try Brave Search
      const braveKey = getEnv("BRAVE_API_KEY");
      if (braveKey) {
        try {
          const response = await fetch(
            "https://api.search.brave.com/res/v1/web/search?q=" + encodeURIComponent(query),
            {
              headers: {
                "Accept": "application/json",
                "Accept-Encoding": "gzip",
                "X-Subscription-Token": braveKey,
              },
            },
          );

          if (!response.ok) {
            throw new Error(`Brave API error: ${response.status} ${response.statusText}`);
          }

          const data = await response.json();
          // Format Brave results to match expected output structure if needed, or return raw
          // Brave returns { web: { results: [...] } }
          const results =
            data.web?.results?.map((r: { title: string; url: string; description: string }) => ({
              title: r.title,
              url: r.url,
              content: r.description,
            })) || [];

          return JSON.stringify(sanitizeObject({ results }));
        } catch (e: unknown) {
          console.error("Brave search failed:", e);
          // Fallthrough to next provider or mock?
          // For now, return error or fallthrough. Let's fallthrough to Tavily if available, or return error.
          // Actually, if Brave is configured but fails, we might want to know.
          // But for robustness, let's try Tavily if Brave fails.
        }
      }

      // 2. Try Tavily Search
      const tavilyKey = getEnv("TAVILY_API_KEY");
      if (tavilyKey) {
        try {
          const response = await fetch("https://api.tavily.com/search", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ api_key: tavilyKey, query: query }),
          });
          const data = await response.json();
          return JSON.stringify(sanitizeObject(data));
        } catch (e: unknown) {
          const message = e instanceof Error ? e.message : String(e);
          return JSON.stringify({ error: "Search failed: " + message });
        }
      }

      // Fallback / Mock
      const q = query.toLowerCase();
      let results = [];

      if (q.includes("deno") || q.includes("typescript")) {
        results = [
          {
            title: "Deno: The Modern JavaScript Runtime",
            url: "https://deno.com",
            content:
              "Deno is a simple, modern and secure runtime for JavaScript, TypeScript, and WebAssembly that uses V8 and is built in Rust.",
          },
          {
            title: "Deno 2.0 Released",
            url: "https://deno.com/blog/v2.0",
            content:
              "Deno 2.0 is now available, featuring backward compatibility with Node.js, improved package management, and faster performance.",
          },
          {
            title: "JSR: The JavaScript Registry",
            url: "https://jsr.io",
            content:
              "JSR is a new package registry for JavaScript and TypeScript, optimized for modern standards and native TypeScript support.",
          },
        ];
      } else if (q.includes("weather")) {
        results = [
          {
            title: "Weather Forecast",
            url: "https://weather.com",
            content:
              "It is currently 72°F and Sunny in the searched location. High of 75°F, Low of 60°F.",
          },
        ];
      } else {
        results = [
          {
            title: "Search Result for " + query,
            url: "https://example.com/search",
            content:
              `This is a simulated search result for "${query}". To get real results, configure the TAVILY_API_KEY in the backend.`,
          },
          {
            title: "Wikipedia: " + query,
            url: "https://en.wikipedia.org/wiki/" + query.replace(/ /g, "_"),
            content: `Encyclopedic entry about ${query}. (Mock data)`,
          },
        ];
      }

      return JSON.stringify(sanitizeObject({ results }));
    },
  },
  "execute_code": {
    name: "execute_code",
    description:
      `Execute JavaScript or TypeScript code in a secure Deno sandbox and return the output.

USAGE:
- Write complete, self-contained code that prints results using console.log()
- Code runs in an isolated Deno subprocess with a 30-second timeout and 512MB memory limit
- By default, network access is DISABLED for security (fetch/HTTP will fail)
- Set allowNetwork: true ONLY when you need to make HTTP requests (e.g., fetch URLs, call APIs)

CAPABILITIES:
- Full TypeScript/JavaScript support with Deno APIs
- Math calculations, data processing, string manipulation
- JSON parsing and generation
- Date/time operations
- When allowNetwork is true: fetch(), HTTP requests, API calls

LIMITATIONS:
- No file system access (cannot read/write files)
- No environment variables access
- No subprocess spawning
- 30-second maximum execution time
- 512MB memory limit

OUTPUT:
- stdout: Everything printed via console.log()
- stderr: Error messages and stack traces
- exitCode: 0 for success, non-zero for errors`,
    requiresConfirmation: true, // Code execution requires user confirmation
    parameters: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description:
            "Complete JavaScript or TypeScript code to execute. Must be self-contained. Use console.log() to output results that will be captured in stdout. Example: console.log(JSON.stringify({ result: 42 }))",
        },
        allowNetwork: {
          type: "boolean",
          description:
            "Enable network access for fetch/HTTP requests. SECURITY: Only set to true when the code needs to make network calls (e.g., fetching URLs, calling external APIs). Default: false (network disabled).",
        },
      },
      required: ["code"],
    },
    validate: (args: unknown) => {
      const { code } = args as { code?: string };
      if (!code || code.trim().length === 0) {
        return { valid: false, error: "Code cannot be empty" };
      }
      // Limit code size to 50KB to prevent abuse
      if (code.length > 50_000) {
        return { valid: false, error: "Code exceeds maximum size of 50KB" };
      }
      return { valid: true };
    },
    execute: async (args: unknown) => {
      const { code, allowNetwork = false } = args as { code: string; allowNetwork?: boolean };
      try {
        const result = await executeCode(code, { allowNetwork });
        return JSON.stringify(sanitizeObject({
          stdout: result.stdout,
          stderr: result.stderr,
          exitCode: result.exitCode,
          executionTimeMs: result.executionTimeMs,
          timedOut: result.timedOut,
          error: result.error,
        }));
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return JSON.stringify({ error: "Code execution failed: " + message });
      }
    },
  },
  "search_knowledge_base": {
    name: "search_knowledge_base",
    description: "Search the internal knowledge base (RAG) for documents relevant to the query.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "The search query to find relevant documents.",
        },
      },
      required: ["query"],
    },
    validate: (args: unknown) => {
      const { query } = args as { query?: string };
      if (!query || query.trim().length === 0) {
        return { valid: false, error: "Query cannot be empty" };
      }
      return { valid: true };
    },
    execute: async (args: unknown, context?: ToolContext) => {
      const { query } = args as { query: string };
      try {
        // Build RAG context from tool context
        const ragContext: RAGContext = {
          userId: context?.userId || "",
          threadId: context?.threadId || "",
        };

        const results = await searchDocuments(query, ragContext);

        // Check if result is an error
        if (isRAGError(results)) {
          return JSON.stringify({
            error: results.error,
            message: results.message,
            results: [],
          });
        }

        // Return documents without embeddings (too large for response)
        const cleanResults = results.map((r) => ({
          content: r.document.content,
          score: r.score,
          metadata: r.document.metadata,
          sourceId: r.document.sourceId,
          chunkIndex: r.document.chunkIndex,
        }));

        return JSON.stringify({ results: cleanResults });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return JSON.stringify({ error: "RAG search failed: " + message });
      }
    },
  },
  "deep_search": {
    name: "deep_search",
    description:
      "Perform a deep, multi-query search with cross-referencing and synthesis. Generates multiple sub-queries, executes them in parallel, deduplicates results, and produces a comprehensive research report.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "The research query to investigate in depth.",
        },
      },
      required: ["query"],
    },
    validate: (args: unknown) => {
      const { query } = args as { query?: string };
      if (!query || query.trim().length === 0) {
        return { valid: false, error: "Query cannot be empty" };
      }
      return { valid: true };
    },
    execute: async (args: unknown, context?: ToolContext) => {
      const { query } = args as { query: string };
      try {
        const registry = AgentRegistry.getInstance();
        const agent = registry.get("deep_search");
        if (!agent) {
          return JSON.stringify({ error: "Deep search agent not available" });
        }
        const result = await agent.execute(
          { id: crypto.randomUUID(), description: "deep_search", input: query },
          { userId: context?.userId, threadId: context?.threadId },
        );
        return JSON.stringify({
          content: result.content,
          tokensUsed: result.tokensUsed,
          durationMs: result.durationMs,
        });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return JSON.stringify({ error: "Deep search failed: " + message });
      }
    },
  },
  "analyze_data": {
    name: "analyze_data",
    description:
      "Analyze data, identify patterns and trends, and generate actionable recommendations. Accepts structured or unstructured data as input.",
    parameters: {
      type: "object",
      properties: {
        data: {
          type: "string",
          description: "The data or observations to analyze.",
        },
        criteria: {
          type: "string",
          description: "Optional analysis criteria or focus areas.",
        },
      },
      required: ["data"],
    },
    validate: (args: unknown) => {
      const { data } = args as { data?: string };
      if (!data || data.trim().length === 0) {
        return { valid: false, error: "Data cannot be empty" };
      }
      return { valid: true };
    },
    execute: async (args: unknown, context?: ToolContext) => {
      const { data, criteria } = args as { data: string; criteria?: string };
      try {
        const registry = AgentRegistry.getInstance();
        const agent = registry.get("analyst");
        if (!agent) {
          return JSON.stringify({ error: "Analyst agent not available" });
        }
        const input = criteria ? `${data}\n\nAnalysis criteria: ${criteria}` : data;
        const result = await agent.execute(
          { id: crypto.randomUUID(), description: "analyze_data", input },
          { userId: context?.userId, threadId: context?.threadId },
        );
        return JSON.stringify({
          content: result.content,
          tokensUsed: result.tokensUsed,
          durationMs: result.durationMs,
        });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return JSON.stringify({ error: "Data analysis failed: " + message });
      }
    },
  },
  "generate_plan": {
    name: "generate_plan",
    description:
      "Generate an architectural plan or design proposal from requirements. Produces component breakdowns, technology recommendations, and implementation phases.",
    parameters: {
      type: "object",
      properties: {
        requirements: {
          type: "string",
          description: "The requirements or problem statement to design a solution for.",
        },
      },
      required: ["requirements"],
    },
    validate: (args: unknown) => {
      const { requirements } = args as { requirements?: string };
      if (!requirements || requirements.trim().length === 0) {
        return { valid: false, error: "Requirements cannot be empty" };
      }
      return { valid: true };
    },
    execute: async (args: unknown, context?: ToolContext) => {
      const { requirements } = args as { requirements: string };
      try {
        const registry = AgentRegistry.getInstance();
        const agent = registry.get("architect");
        if (!agent) {
          return JSON.stringify({ error: "Architect agent not available" });
        }
        const result = await agent.execute(
          { id: crypto.randomUUID(), description: "generate_plan", input: requirements },
          { userId: context?.userId, threadId: context?.threadId },
        );
        return JSON.stringify({
          content: result.content,
          tokensUsed: result.tokensUsed,
          durationMs: result.durationMs,
        });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return JSON.stringify({ error: "Plan generation failed: " + message });
      }
    },
  },
  "execute_workflow": {
    name: "execute_workflow",
    description:
      "Execute a predefined multi-agent workflow. Available workflows: task_creation, task_evaluation, context_aware_task_creation. Each workflow orchestrates multiple agents in a DAG pattern.",
    parameters: {
      type: "object",
      properties: {
        workflowId: {
          type: "string",
          description:
            "The workflow definition ID to execute (e.g., 'task_creation', 'task_evaluation', 'context_aware_task_creation').",
        },
        input: {
          type: "object",
          description: "Input parameters for the workflow (varies by workflow type).",
        },
      },
      required: ["workflowId", "input"],
    },
    requiresConfirmation: true,
    validate: (args: unknown) => {
      const { workflowId, input } = args as { workflowId?: string; input?: unknown };
      if (!workflowId || workflowId.trim().length === 0) {
        return { valid: false, error: "Workflow ID cannot be empty" };
      }
      if (!input || typeof input !== "object") {
        return { valid: false, error: "Workflow input must be an object" };
      }
      return { valid: true };
    },
    execute: async (args: unknown, context?: ToolContext) => {
      const { workflowId, input } = args as { workflowId: string; input: Record<string, unknown> };
      try {
        const engine = new WorkflowEngine();
        const result = await engine.execute(workflowId, {
          workflowId,
          input,
          userId: context?.userId,
          threadId: context?.threadId,
        });
        return JSON.stringify({
          executionId: result.executionId,
          status: result.status,
          finalOutput: result.finalOutput,
          totalTokensUsed: result.totalTokensUsed,
          totalDurationMs: result.totalDurationMs,
        });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return JSON.stringify({ error: "Workflow execution failed: " + message });
      }
    },
  },
  "review_output": {
    name: "review_output",
    description:
      "Review and validate an output for quality, correctness, and completeness. Provides structured feedback with severity-rated findings and an approve/reject/revise recommendation.",
    parameters: {
      type: "object",
      properties: {
        output: {
          type: "string",
          description: "The output content to review.",
        },
        criteria: {
          type: "string",
          description: "Optional review criteria or standards to evaluate against.",
        },
      },
      required: ["output"],
    },
    validate: (args: unknown) => {
      const { output } = args as { output?: string };
      if (!output || output.trim().length === 0) {
        return { valid: false, error: "Output to review cannot be empty" };
      }
      return { valid: true };
    },
    execute: async (args: unknown, context?: ToolContext) => {
      const { output, criteria } = args as { output: string; criteria?: string };
      try {
        const registry = AgentRegistry.getInstance();
        const agent = registry.get("reviewer");
        if (!agent) {
          return JSON.stringify({ error: "Reviewer agent not available" });
        }
        const input = criteria ? `${output}\n\nReview criteria: ${criteria}` : output;
        const result = await agent.execute(
          { id: crypto.randomUUID(), description: "review_output", input },
          { userId: context?.userId, threadId: context?.threadId },
        );
        return JSON.stringify({
          content: result.content,
          tokensUsed: result.tokensUsed,
          durationMs: result.durationMs,
        });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return JSON.stringify({ error: "Output review failed: " + message });
      }
    },
  },
  "request_approval": {
    name: "request_approval",
    description:
      "Request human-in-the-loop (HITL) approval for a workflow step or agent output. Creates an approval request that can be reviewed and decided on by a human operator.",
    parameters: {
      type: "object",
      properties: {
        executionId: {
          type: "string",
          description: "The workflow execution ID this approval relates to.",
        },
        stepId: {
          type: "string",
          description: "The workflow step ID requiring approval.",
        },
        summary: {
          type: "string",
          description: "A summary of what needs to be approved.",
        },
        details: {
          type: "string",
          description: "Detailed information for the approver to review.",
        },
      },
      required: ["executionId", "stepId", "summary"],
    },
    validate: (args: unknown) => {
      const { executionId, stepId, summary } = args as {
        executionId?: string;
        stepId?: string;
        summary?: string;
      };
      if (!executionId) return { valid: false, error: "Execution ID is required" };
      if (!stepId) return { valid: false, error: "Step ID is required" };
      if (!summary) return { valid: false, error: "Summary is required" };
      return { valid: true };
    },
    execute: async (args: unknown, context?: ToolContext) => {
      const { executionId, stepId, summary, details } = args as {
        executionId: string;
        stepId: string;
        summary: string;
        details?: string;
      };
      try {
        const queue = new ApprovalQueue();
        const approvalId = await queue.requestApproval(executionId, stepId, {
          summary,
          details: details || "",
          userId: context?.userId || "",
          workflowId: "",
        });
        return JSON.stringify({
          approvalId,
          status: "pending",
          message: `Approval request created. ID: ${approvalId}`,
        });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return JSON.stringify({ error: "Failed to create approval request: " + message });
      }
    },
  },
  "webmcp_list_clients": {
    name: "webmcp_list_clients",
    description: "List connected WebMCP UI clients and their exposed tools.",
    parameters: { type: "object", properties: {} },
    execute: async () => {
      try {
        const clients = await listConnectedClients();
        return JSON.stringify({ clients });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return JSON.stringify({ error: "Failed to list WebMCP clients: " + message });
      }
    },
  },
  "webmcp_get_client_tools": {
    name: "webmcp_get_client_tools",
    description: "Get available tools for a connected WebMCP client.",
    parameters: {
      type: "object",
      properties: { clientId: { type: "string", description: "WebMCP client ID" } },
      required: ["clientId"],
    },
    execute: async (args: unknown) => {
      const { clientId } = args as { clientId: string };
      try {
        const tools = await getClientTools(clientId);
        return JSON.stringify({ clientId, tools });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return JSON.stringify({ error: "Failed to get WebMCP client tools: " + message });
      }
    },
  },
  "webmcp_call_tool": {
    name: "webmcp_call_tool",
    description: "Invoke a tool on a connected WebMCP client.",
    requiresConfirmation: true,
    parameters: {
      type: "object",
      properties: {
        clientId: { type: "string" },
        toolName: { type: "string" },
        args: { type: "object" },
        timeoutMs: { type: "number" },
      },
      required: ["clientId", "toolName"],
    },
    execute: async (args: unknown) => {
      const payload = args as {
        clientId: string;
        toolName: string;
        args?: Record<string, unknown>;
        timeoutMs?: number;
      };
      try {
        const result = await callClientTool(
          payload.clientId,
          payload.toolName,
          payload.args || {},
          payload.timeoutMs || 10000,
        );
        return JSON.stringify({ clientId: payload.clientId, toolName: payload.toolName, result });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return JSON.stringify({ error: "WebMCP tool call failed: " + message });
      }
    },
  },
  "webmcp_navigate": {
    name: "webmcp_navigate",
    description: "Convenience wrapper for frontend navigate tool.",
    requiresConfirmation: true,
    parameters: {
      type: "object",
      properties: { clientId: { type: "string" }, route: { type: "string" } },
      required: ["clientId", "route"],
    },
    execute: async (args: unknown) => {
      const { clientId, route } = args as { clientId: string; route: string };
      const result = await callClientTool(clientId, "navigate", { route });
      return JSON.stringify({ result });
    },
  },
  "webmcp_click_element": {
    name: "webmcp_click_element",
    description: "Convenience wrapper for click_element.",
    requiresConfirmation: true,
    parameters: {
      type: "object",
      properties: { clientId: { type: "string" }, selector: { type: "string" } },
      required: ["clientId", "selector"],
    },
    execute: async (args: unknown) => {
      const { clientId, selector } = args as { clientId: string; selector: string };
      const result = await callClientTool(clientId, "click_element", { selector });
      return JSON.stringify({ result });
    },
  },
  "webmcp_fill_input": {
    name: "webmcp_fill_input",
    description: "Convenience wrapper for fill_input.",
    requiresConfirmation: true,
    parameters: {
      type: "object",
      properties: {
        clientId: { type: "string" },
        selector: { type: "string" },
        value: { type: "string" },
      },
      required: ["clientId", "selector", "value"],
    },
    execute: async (args: unknown) => {
      const { clientId, selector, value } = args as {
        clientId: string;
        selector: string;
        value: string;
      };
      const result = await callClientTool(clientId, "fill_input", { selector, value });
      return JSON.stringify({ result });
    },
  },
  "webmcp_get_dom_snapshot": {
    name: "webmcp_get_dom_snapshot",
    description: "Fetch detailed DOM snapshot from a WebMCP client.",
    parameters: {
      type: "object",
      properties: {
        clientId: { type: "string" },
        selector: { type: "string" },
        maxDepth: { type: "number" },
      },
      required: ["clientId"],
    },
    execute: async (args: unknown) => {
      const payload = args as { clientId: string; selector?: string; maxDepth?: number };
      const result = await callClientTool(payload.clientId, "get_dom_snapshot", {
        selector: payload.selector,
        maxDepth: payload.maxDepth,
      });
      return JSON.stringify({ result });
    },
  },
  "webmcp_get_app_state": {
    name: "webmcp_get_app_state",
    description: "Fetch app state snapshot from a WebMCP client.",
    parameters: {
      type: "object",
      properties: { clientId: { type: "string" } },
      required: ["clientId"],
    },
    execute: async (args: unknown) => {
      const { clientId } = args as { clientId: string };
      const result = await callClientTool(clientId, "get_app_state", {});
      return JSON.stringify({ result });
    },
  },
  "webmcp_capture_console": {
    name: "webmcp_capture_console",
    description: "Capture console logs from a WebMCP client.",
    parameters: {
      type: "object",
      properties: {
        clientId: { type: "string" },
        level: { type: "string" },
        limit: { type: "number" },
      },
      required: ["clientId"],
    },
    execute: async (args: unknown) => {
      const payload = args as { clientId: string; level?: string; limit?: number };
      const result = await callClientTool(payload.clientId, "capture_console", {
        level: payload.level,
        limit: payload.limit,
      });
      return JSON.stringify({ result });
    },
  },
  "webmcp_inject_css": {
    name: "webmcp_inject_css",
    description: "Inject CSS in a connected WebMCP client.",
    requiresConfirmation: true,
    parameters: {
      type: "object",
      properties: { clientId: { type: "string" }, id: { type: "string" }, css: { type: "string" } },
      required: ["clientId", "id", "css"],
    },
    execute: async (args: unknown) => {
      const { clientId, id, css } = args as { clientId: string; id: string; css: string };
      const result = await callClientTool(clientId, "inject_css", { id, css });
      return JSON.stringify({ result });
    },
  },
};

export function getToolDefinitions(names?: string[]) {
  const tools = Object.values(TOOLS);
  const filtered = names && names.length > 0 ? tools.filter((t) => names.includes(t.name)) : tools;

  return filtered.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export async function executeToolCall(toolCall: ToolCall, context?: ToolContext): Promise<string> {
  const tool = TOOLS[toolCall.function.name];
  if (!tool) {
    return JSON.stringify({ error: `Tool ${toolCall.function.name} not found` });
  }

  try {
    let args: unknown;
    try {
      args = JSON.parse(toolCall.function.arguments);
    } catch {
      return JSON.stringify({ error: "Failed to parse tool arguments JSON" });
    }

    // Validation Step
    if (tool.validate) {
      const validation = tool.validate(args);
      if (!validation.valid) {
        return JSON.stringify({ error: `Argument validation failed: ${validation.error}` });
      }
    }

    return await tool.execute(args, context);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return JSON.stringify({ error: `Tool execution error: ${message}` });
  }
}

export interface ToolModelCompatibility {
  requiredFeatures?: string[];
  requiredInputModalities?: string[];
  requiredOutputModalities?: string[];
}

export const TOOL_MODEL_COMPATIBILITY: Record<string, ToolModelCompatibility> = {
  looplm_reasoning: { requiredFeatures: ["tool_use"] },
  execute_code: { requiredFeatures: ["tool_use"] },
  execute_workflow: { requiredFeatures: ["tool_use"] },
  request_approval: { requiredFeatures: ["tool_use"] },
  webmcp_call_tool: { requiredFeatures: ["tool_use"] },
  webmcp_navigate: { requiredFeatures: ["tool_use"] },
  webmcp_click_element: { requiredFeatures: ["tool_use"] },
  webmcp_fill_input: { requiredFeatures: ["tool_use"] },
  webmcp_inject_css: { requiredFeatures: ["tool_use"] },
};

export function isToolSupportedForModel(
  toolId: string,
  caps: {
    features?: string[];
    inputModalities?: string[];
    outputModalities?: string[];
  } | null,
): boolean {
  const rule = TOOL_MODEL_COMPATIBILITY[toolId];
  if (!rule || !caps) return true;

  const modelFeatures = new Set(caps.features || []);
  const modelInput = new Set(caps.inputModalities || []);
  const modelOutput = new Set(caps.outputModalities || []);

  if (rule.requiredFeatures && rule.requiredFeatures.some((f) => !modelFeatures.has(f))) {
    return false;
  }
  if (
    rule.requiredInputModalities && rule.requiredInputModalities.some((m) => !modelInput.has(m))
  ) {
    return false;
  }
  if (
    rule.requiredOutputModalities && rule.requiredOutputModalities.some((m) => !modelOutput.has(m))
  ) {
    return false;
  }

  return true;
}
