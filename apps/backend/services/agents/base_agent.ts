/**
 * Base Agent - Abstract class for all multi-agent participants.
 *
 * Every agent in the orchestration framework extends BaseAgent to provide
 * a consistent interface for execution, capability detection, and tool use.
 */

export interface AgentResult {
  content: string;
  toolCalls?: unknown[];
  tokensUsed: number;
  durationMs: number;
}

export interface AgentTask {
  id: string;
  description: string;
  input: string;
  metadata?: Record<string, unknown>;
}

export interface AgentContext {
  threadId?: string;
  userId?: string;
  parentAgentName?: string;
  sharedMemory?: Map<string, unknown>;
  messageHistory?: AgentMessage[];
  maxIterations?: number;
}

export interface AgentMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  agentName?: string;
  timestamp: number;
}

export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export abstract class BaseAgent {
  readonly name: string;
  readonly description: string;
  readonly systemPrompt: string;
  readonly tools: AgentToolDefinition[];

  constructor(
    name: string,
    description: string,
    systemPrompt: string,
    tools: AgentToolDefinition[] = [],
  ) {
    this.name = name;
    this.description = description;
    this.systemPrompt = systemPrompt;
    this.tools = tools;
  }

  /**
   * Execute a task with the given context.
   * Each agent subclass implements its own execution logic.
   */
  abstract execute(task: AgentTask, context: AgentContext): Promise<AgentResult>;

  /**
   * Determine whether this agent can handle a given task.
   * Default implementation checks task description against agent description keywords.
   */
  canHandle(task: AgentTask): boolean {
    const taskText = `${task.description} ${task.input}`.toLowerCase();
    const keywords = this.description.toLowerCase().split(/\s+/);
    const matchCount = keywords.filter((kw) => kw.length > 3 && taskText.includes(kw)).length;
    return matchCount >= 2;
  }

  /**
   * Utility: create a timestamped agent message.
   */
  protected createMessage(
    role: AgentMessage["role"],
    content: string,
  ): AgentMessage {
    return {
      role,
      content,
      agentName: this.name,
      timestamp: Date.now(),
    };
  }

  /**
   * Utility: measure execution duration of an async operation.
   */
  protected async timed<T>(fn: () => Promise<T>): Promise<{ result: T; durationMs: number }> {
    const start = performance.now();
    const result = await fn();
    return { result, durationMs: performance.now() - start };
  }
}
