/**
 * Agent Host Service - Entry point for agent execution.
 *
 * Delegates to the AgentRegistry for agent lookup and supports
 * orchestrated multi-agent execution via GroupChat and MagneticOne patterns.
 */

import { AgentRegistry } from "./agents/agent_registry.ts";
import { GroupChatOrchestrator } from "./agents/orchestration/group_chat.ts";
import { MagneticOneOrchestrator } from "./agents/orchestration/magnetic_one.ts";
import type { AgentTask, AgentContext } from "./agents/base_agent.ts";

// Import all agents for registration
import { WebSearchAgent } from "./agents/web_search_agent.ts";
import { DeepSearchAgent } from "./agents/deep_search_agent.ts";
import { ResearchAgent } from "./agents/research_agent.ts";
import { ArchitectAgent } from "./agents/architect_agent.ts";
import { AnalystAgent } from "./agents/analyst_agent.ts";
import { ExecutorAgent } from "./agents/executor_agent.ts";
import { ReviewerAgent } from "./agents/reviewer_agent.ts";

export interface AgentRequest {
  agentType: string;
  prompt: string;
  context?: Record<string, unknown>;
  /** Orchestration mode: "single", "group_chat", or "magnetic_one" */
  orchestration?: "single" | "group_chat" | "magnetic_one";
  /** Agent names to include in orchestration (defaults to all) */
  agents?: string[];
  /** Orchestration-specific configuration */
  orchestrationConfig?: Record<string, unknown>;
}

export interface AgentResponse {
  success: boolean;
  result?: unknown;
  error?: string;
  executionTimeMs: number;
}

/**
 * Register all built-in agents with the registry.
 */
function registerBuiltinAgents(): void {
  const registry = AgentRegistry.getInstance();

  // Only register if not already registered
  if (registry.has("web_search")) return;

  registry.register(new WebSearchAgent());
  registry.register(new DeepSearchAgent());
  registry.register(new ResearchAgent());
  registry.register(new ArchitectAgent());
  registry.register(new AnalystAgent());
  registry.register(new ExecutorAgent());
  registry.register(new ReviewerAgent());

  console.log("[AgentHost] All built-in agents registered");
}

export class AgentHostService {
  private groupChatOrchestrator: GroupChatOrchestrator;
  private magneticOneOrchestrator: MagneticOneOrchestrator;

  constructor() {
    registerBuiltinAgents();
    this.groupChatOrchestrator = new GroupChatOrchestrator();
    this.magneticOneOrchestrator = new MagneticOneOrchestrator();
    console.log("[AgentHost] Initialized with orchestration support");
  }

  async executeAgent(request: AgentRequest): Promise<AgentResponse> {
    const start = performance.now();
    const mode = request.orchestration || "single";

    console.log(
      `[AgentHost] Executing: type=${request.agentType}, mode=${mode}`,
    );

    try {
      if (mode === "group_chat") {
        return await this.executeGroupChat(request, start);
      }

      if (mode === "magnetic_one") {
        return await this.executeMagneticOne(request, start);
      }

      // Single agent execution (default)
      return await this.executeSingle(request, start);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[AgentHost] Execution failed:", message);
      return {
        success: false,
        error: message,
        executionTimeMs: performance.now() - start,
      };
    }
  }

  /**
   * Execute a single agent by looking it up in the registry.
   */
  private async executeSingle(
    request: AgentRequest,
    startTime: number,
  ): Promise<AgentResponse> {
    const registry = AgentRegistry.getInstance();
    const agent = registry.get(request.agentType);

    if (!agent) {
      // Attempt capability-based lookup
      const task: AgentTask = {
        id: crypto.randomUUID(),
        description: request.agentType,
        input: request.prompt,
      };

      const capable = registry.findCapable(task);
      if (capable.length === 0) {
        return {
          success: false,
          error: `Agent "${request.agentType}" not found and no capable agent available. ` +
            `Registered agents: ${registry.list().map((a) => a.name).join(", ")}`,
          executionTimeMs: performance.now() - startTime,
        };
      }

      console.log(
        `[AgentHost] Agent "${request.agentType}" not found, using capable agent: ${capable[0].name}`,
      );
      return this.executeAgentInstance(capable[0], request, startTime);
    }

    return this.executeAgentInstance(agent, request, startTime);
  }

  /**
   * Execute a specific agent instance.
   */
  private async executeAgentInstance(
    agent: import("./agents/base_agent.ts").BaseAgent,
    request: AgentRequest,
    startTime: number,
  ): Promise<AgentResponse> {
    const task: AgentTask = {
      id: crypto.randomUUID(),
      description: request.agentType,
      input: request.prompt,
      metadata: request.context,
    };

    const context: AgentContext = {
      threadId: request.context?.threadId as string,
      userId: request.context?.userId as string,
    };

    const result = await agent.execute(task, context);

    return {
      success: true,
      result: {
        content: result.content,
        toolCalls: result.toolCalls,
        tokensUsed: result.tokensUsed,
        durationMs: result.durationMs,
        agentName: agent.name,
      },
      executionTimeMs: performance.now() - startTime,
    };
  }

  /**
   * Execute a group chat orchestration with multiple agents.
   */
  private async executeGroupChat(
    request: AgentRequest,
    startTime: number,
  ): Promise<AgentResponse> {
    const registry = AgentRegistry.getInstance();
    const agentNames = request.agents || registry.list().map((a) => a.name);

    const agents = agentNames
      .map((name) => registry.get(name))
      .filter((a): a is import("./agents/base_agent.ts").BaseAgent => a !== undefined);

    if (agents.length === 0) {
      return {
        success: false,
        error: "No agents available for group chat orchestration",
        executionTimeMs: performance.now() - startTime,
      };
    }

    const task: AgentTask = {
      id: crypto.randomUUID(),
      description: request.agentType,
      input: request.prompt,
      metadata: request.context,
    };

    const result = await this.groupChatOrchestrator.run(
      agents,
      task,
      request.orchestrationConfig,
    );

    return {
      success: true,
      result: {
        content: result.finalContent,
        contributions: result.agentContributions,
        totalTokensUsed: result.totalTokensUsed,
        totalDurationMs: result.totalDurationMs,
        approvalRequired: result.approvalRequired,
      },
      executionTimeMs: performance.now() - startTime,
    };
  }

  /**
   * Execute a MagneticOne orchestration with dynamic agent delegation.
   */
  private async executeMagneticOne(
    request: AgentRequest,
    startTime: number,
  ): Promise<AgentResponse> {
    const registry = AgentRegistry.getInstance();
    const agentNames = request.agents || registry.list().map((a) => a.name);

    const agents = agentNames
      .map((name) => registry.get(name))
      .filter((a): a is import("./agents/base_agent.ts").BaseAgent => a !== undefined);

    if (agents.length === 0) {
      return {
        success: false,
        error: "No agents available for MagneticOne orchestration",
        executionTimeMs: performance.now() - startTime,
      };
    }

    const task: AgentTask = {
      id: crypto.randomUUID(),
      description: request.agentType,
      input: request.prompt,
      metadata: request.context,
    };

    const result = await this.magneticOneOrchestrator.run(
      agents,
      task,
      request.orchestrationConfig,
    );

    return {
      success: true,
      result: {
        content: result.finalContent,
        contributions: result.agentContributions,
        totalTokensUsed: result.totalTokensUsed,
        totalDurationMs: result.totalDurationMs,
      },
      executionTimeMs: performance.now() - startTime,
    };
  }
}

export const agentHost = new AgentHostService();
