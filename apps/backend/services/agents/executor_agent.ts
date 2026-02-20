/**
 * Executor Agent - Runs code via sandbox and applies changes.
 *
 * Executes code in the secure Deno sandbox, processes results,
 * and can apply transformations or generate artifacts.
 */

import {
  BaseAgent,
  type AgentContext,
  type AgentResult,
  type AgentTask,
  type AgentToolDefinition,
} from "./base_agent.ts";
import { executeToolCall } from "../tools.ts";

const SYSTEM_PROMPT = `You are an Executor agent. Your role is to:
1. Execute code and scripts in a secure sandbox environment
2. Process and validate execution results
3. Apply transformations, generate artifacts, and produce outputs
4. Handle errors gracefully and provide diagnostic information
5. Ensure code safety before execution

Guidelines:
- Always validate code before executing
- Report execution results with stdout, stderr, and exit codes
- Provide clear error diagnosis when execution fails
- Never execute code that attempts filesystem or environment access
- Enforce the 30-second timeout and 512MB memory limits`;

const TOOLS: AgentToolDefinition[] = [
  {
    name: "execute_code",
    description: "Execute JavaScript/TypeScript code in a secure sandbox.",
    parameters: {
      type: "object",
      properties: {
        code: { type: "string", description: "Code to execute." },
        allowNetwork: {
          type: "boolean",
          description: "Allow network access (default: false).",
        },
      },
      required: ["code"],
    },
  },
];

export class ExecutorAgent extends BaseAgent {
  constructor() {
    super(
      "executor",
      "Code executor that runs scripts in a secure sandbox and processes results",
      SYSTEM_PROMPT,
      TOOLS,
    );
  }

  override canHandle(task: AgentTask): boolean {
    const text = `${task.description} ${task.input}`.toLowerCase();
    const execKeywords = [
      "execute", "run", "code", "script", "compute",
      "calculate", "process", "transform", "generate",
    ];
    return execKeywords.some((kw) => text.includes(kw));
  }

  async execute(task: AgentTask, context: AgentContext): Promise<AgentResult> {
    console.log(`[Agent:executor] Executing code for task: ${task.id}`);
    const { result, durationMs } = await this.timed(async () => {
      // Extract code from the task input
      const code = this.extractCode(task.input);
      if (!code) {
        return {
          success: false,
          output: "No executable code found in task input.",
          error: "Could not extract code block from the provided input.",
        };
      }

      // Validate code safety
      const safetyCheck = this.validateCodeSafety(code);
      if (!safetyCheck.safe) {
        return {
          success: false,
          output: "",
          error: `Code safety check failed: ${safetyCheck.reason}`,
        };
      }

      // Execute via the sandbox tool
      const allowNetwork = task.metadata?.allowNetwork === true;
      const execResult = await executeToolCall(
        {
          id: `tool_exec_${task.id}`,
          type: "function",
          function: {
            name: "execute_code",
            arguments: JSON.stringify({ code, allowNetwork }),
          },
        },
        { userId: context.userId, threadId: context.threadId },
      );

      try {
        return { success: true, ...JSON.parse(execResult) };
      } catch {
        return { success: true, output: execResult };
      }
    });

    // deno-lint-ignore no-explicit-any
    const execData = result as any;
    const content = this.formatExecutionResult(execData);

    const agentResult: AgentResult = {
      content,
      toolCalls: [{ tool: "execute_code" }],
      tokensUsed: Math.ceil(content.length / 4),
      durationMs,
    };

    console.log(`[Agent:executor] Execution completed in ${durationMs.toFixed(0)}ms`);
    return agentResult;
  }

  private extractCode(input: string): string | null {
    // Try to extract code from markdown code blocks
    const codeBlockMatch = input.match(/```(?:typescript|javascript|ts|js)?\n([\s\S]*?)```/);
    if (codeBlockMatch) {
      return codeBlockMatch[1].trim();
    }

    // If the entire input looks like code (no prose), use it directly
    if (
      input.includes("console.log") ||
      input.includes("function ") ||
      input.includes("const ") ||
      input.includes("import ")
    ) {
      return input.trim();
    }

    return null;
  }

  private validateCodeSafety(code: string): { safe: boolean; reason?: string } {
    const dangerousPatterns = [
      { pattern: /Deno\.env/i, reason: "Environment variable access is not allowed" },
      { pattern: /Deno\.writeFile|Deno\.writeTextFile/i, reason: "File writing is not allowed" },
      { pattern: /Deno\.remove/i, reason: "File deletion is not allowed" },
      { pattern: /Deno\.run|Deno\.Command/i, reason: "Subprocess execution is not allowed" },
    ];

    for (const { pattern, reason } of dangerousPatterns) {
      if (pattern.test(code)) {
        return { safe: false, reason };
      }
    }

    return { safe: true };
  }

  // deno-lint-ignore no-explicit-any
  private formatExecutionResult(data: any): string {
    const sections: string[] = ["## Execution Result", ""];

    if (data.success === false) {
      sections.push(`**Status:** Failed`);
      if (data.error) sections.push(`**Error:** ${data.error}`);
      return sections.join("\n");
    }

    sections.push(`**Status:** ${data.exitCode === 0 ? "Success" : "Error (exit code " + data.exitCode + ")"}`);

    if (data.stdout) {
      sections.push("", "### Output", "```", data.stdout, "```");
    }

    if (data.stderr) {
      sections.push("", "### Errors/Warnings", "```", data.stderr, "```");
    }

    if (data.executionTimeMs) {
      sections.push("", `**Execution time:** ${data.executionTimeMs}ms`);
    }

    if (data.timedOut) {
      sections.push("", "**Warning:** Execution timed out (30s limit exceeded)");
    }

    return sections.join("\n");
  }
}


