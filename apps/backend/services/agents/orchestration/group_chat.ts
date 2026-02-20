/**
 * GroupChat Orchestrator - Centralized multi-agent coordination.
 *
 * Implements a group chat pattern where agents take turns contributing
 * to a shared conversation. Supports round-robin and manager-directed
 * turn selection, shared message history, and HITL approval checkpoints.
 */

import {
  BaseAgent,
  type AgentContext,
  type AgentMessage,
  type AgentResult,
  type AgentTask,
} from "../base_agent.ts";

export interface OrchestrationResult {
  finalContent: string;
  agentContributions: AgentContribution[];
  totalTokensUsed: number;
  totalDurationMs: number;
  approvalRequired: boolean;
  conversationHistory: AgentMessage[];
}

export interface AgentContribution {
  agentName: string;
  content: string;
  tokensUsed: number;
  durationMs: number;
  round: number;
}

export interface GroupChatConfig {
  /** Maximum number of conversation rounds */
  maxRounds: number;
  /** Turn selection strategy */
  turnStrategy: "round_robin" | "manager_directed";
  /** Name of the manager agent (required for manager_directed strategy) */
  managerAgentName?: string;
  /** Rounds at which HITL approval is required (e.g., [3, 6]) */
  approvalCheckpoints?: number[];
  /** Maximum total execution time in milliseconds */
  timeoutMs?: number;
  /** Optional termination phrase that ends the conversation early */
  terminationPhrase?: string;
}

const DEFAULT_CONFIG: GroupChatConfig = {
  maxRounds: 5,
  turnStrategy: "round_robin",
  approvalCheckpoints: [],
  timeoutMs: 120_000,
  terminationPhrase: "TASK_COMPLETE",
};

export class GroupChatOrchestrator {
  /**
   * Run a group chat orchestration with the given agents and task.
   */
  async run(
    agents: BaseAgent[],
    task: AgentTask,
    config: Partial<GroupChatConfig> = {},
  ): Promise<OrchestrationResult> {
    const cfg = { ...DEFAULT_CONFIG, ...config };
    console.log(
      `[GroupChat] Starting orchestration with ${agents.length} agents, ` +
      `strategy: ${cfg.turnStrategy}, maxRounds: ${cfg.maxRounds}`,
    );

    const startTime = performance.now();
    const conversationHistory: AgentMessage[] = [];
    const contributions: AgentContribution[] = [];
    let totalTokensUsed = 0;
    let approvalRequired = false;

    // Initial system message
    conversationHistory.push({
      role: "system",
      content: `Group chat initiated. Task: ${task.description}\n\nInput: ${task.input}\n\n` +
        `Participants: ${agents.map((a) => a.name).join(", ")}`,
      timestamp: Date.now(),
    });

    for (let round = 1; round <= cfg.maxRounds; round++) {
      // Check timeout
      if (performance.now() - startTime > (cfg.timeoutMs || 120_000)) {
        console.log(`[GroupChat] Timeout reached after round ${round - 1}`);
        break;
      }

      // HITL approval checkpoint
      if (cfg.approvalCheckpoints?.includes(round)) {
        console.log(`[GroupChat] HITL approval checkpoint at round ${round}`);
        approvalRequired = true;
        conversationHistory.push({
          role: "system",
          content: `[HITL Checkpoint] Human approval required at round ${round}. ` +
            `Pausing for review.`,
          timestamp: Date.now(),
        });
        // In a real implementation, this would pause and wait for approval
        // For now, we continue but flag it
      }

      // Select the next agent
      const agent = this.selectAgent(agents, round, cfg, conversationHistory);
      console.log(`[GroupChat] Round ${round}: ${agent.name}'s turn`);

      // Build context with shared history
      const context: AgentContext = {
        threadId: task.metadata?.threadId as string,
        userId: task.metadata?.userId as string,
        messageHistory: [...conversationHistory],
        maxIterations: 1,
      };

      // Create a task that includes conversation context
      const agentTask: AgentTask = {
        id: `${task.id}_round_${round}`,
        description: `Round ${round} of group discussion: ${task.description}`,
        input: this.buildAgentInput(task, conversationHistory, agent),
        metadata: { ...task.metadata, round },
      };

      try {
        const result = await agent.execute(agentTask, context);

        // Add to conversation history
        conversationHistory.push({
          role: "assistant",
          content: result.content,
          agentName: agent.name,
          timestamp: Date.now(),
        });

        contributions.push({
          agentName: agent.name,
          content: result.content,
          tokensUsed: result.tokensUsed,
          durationMs: result.durationMs,
          round,
        });

        totalTokensUsed += result.tokensUsed;

        // Check for termination
        if (cfg.terminationPhrase && result.content.includes(cfg.terminationPhrase)) {
          console.log(
            `[GroupChat] Termination phrase detected in round ${round} from ${agent.name}`,
          );
          break;
        }
      } catch (err) {
        console.error(`[GroupChat] Agent ${agent.name} failed in round ${round}:`, err);
        conversationHistory.push({
          role: "system",
          content: `[Error] Agent ${agent.name} encountered an error: ` +
            `${err instanceof Error ? err.message : String(err)}`,
          timestamp: Date.now(),
        });
      }
    }

    const totalDurationMs = performance.now() - startTime;
    console.log(
      `[GroupChat] Completed: ${contributions.length} contributions, ` +
      `${totalTokensUsed} tokens, ${totalDurationMs.toFixed(0)}ms`,
    );

    // Synthesize final content from all contributions
    const finalContent = this.synthesizeFinalContent(task, contributions);

    return {
      finalContent,
      agentContributions: contributions,
      totalTokensUsed,
      totalDurationMs,
      approvalRequired,
      conversationHistory,
    };
  }

  private selectAgent(
    agents: BaseAgent[],
    round: number,
    config: GroupChatConfig,
    _history: AgentMessage[],
  ): BaseAgent {
    if (config.turnStrategy === "manager_directed" && config.managerAgentName) {
      // In manager-directed mode, the manager always goes first,
      // then the manager's output would ideally determine who goes next.
      // Simplified: manager on odd rounds, rotate others on even rounds.
      if (round === 1) {
        const manager = agents.find((a) => a.name === config.managerAgentName);
        if (manager) return manager;
      }
      const nonManagers = agents.filter((a) => a.name !== config.managerAgentName);
      if (nonManagers.length === 0) return agents[0];
      return nonManagers[(round - 2) % nonManagers.length];
    }

    // Round-robin
    return agents[(round - 1) % agents.length];
  }

  private buildAgentInput(
    task: AgentTask,
    history: AgentMessage[],
    currentAgent: BaseAgent,
  ): string {
    const recentMessages = history.slice(-5);
    const contextSummary = recentMessages
      .map((m) => {
        const prefix = m.agentName ? `[${m.agentName}]` : `[${m.role}]`;
        return `${prefix}: ${m.content.substring(0, 300)}`;
      })
      .join("\n\n");

    return (
      `Original task: ${task.input}\n\n` +
      `You are "${currentAgent.name}". Here is the recent discussion:\n\n` +
      `${contextSummary}\n\n` +
      `Please provide your contribution based on your expertise.`
    );
  }

  private synthesizeFinalContent(
    task: AgentTask,
    contributions: AgentContribution[],
  ): string {
    if (contributions.length === 0) {
      return "No agent contributions were produced during the group chat.";
    }

    const sections: string[] = [
      `# Group Chat Result: ${task.description}`,
      "",
    ];

    for (const contrib of contributions) {
      sections.push(`## ${contrib.agentName} (Round ${contrib.round})`);
      sections.push(contrib.content);
      sections.push("");
    }

    // Use the last contribution as the primary conclusion
    const lastContrib = contributions[contributions.length - 1];
    sections.push("## Conclusion");
    sections.push(
      `Final output from ${lastContrib.agentName} after ${contributions.length} rounds ` +
      `of multi-agent discussion.`,
    );

    return sections.join("\n");
  }
}
