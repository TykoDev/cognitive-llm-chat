/**
 * MagneticOne Orchestrator - Dynamic loop delegation pattern.
 *
 * A master coordinator analyzes the task, delegates to the most appropriate
 * agent, evaluates the result, and re-delegates or terminates based on
 * progress. Inspired by Microsoft's Magentic-One architecture.
 */

import {
  BaseAgent,
  type AgentContext,
  type AgentMessage,
  type AgentResult,
  type AgentTask,
} from "../base_agent.ts";
import type { OrchestrationResult, AgentContribution } from "./group_chat.ts";

export interface MagneticOneConfig {
  /** Maximum delegation iterations */
  maxIterations: number;
  /** Maximum total execution time in milliseconds */
  timeoutMs: number;
  /** Confidence threshold to consider the task complete (0-1) */
  completionThreshold: number;
  /** Allow re-delegation to the same agent */
  allowRedelegation: boolean;
  /** Enable termination detection */
  terminationDetection: boolean;
}

const DEFAULT_CONFIG: MagneticOneConfig = {
  maxIterations: 10,
  timeoutMs: 180_000,
  completionThreshold: 0.8,
  allowRedelegation: true,
  terminationDetection: true,
};

interface DelegationDecision {
  agentName: string;
  reason: string;
  refinedInput: string;
  confidence: number;
}

interface IterationState {
  iteration: number;
  delegatedTo: string;
  result: AgentResult;
  progress: number;
  shouldTerminate: boolean;
}

export class MagneticOneOrchestrator {
  /**
   * Run the MagneticOne orchestration loop.
   *
   * The coordinator analyzes the task, selects the best agent,
   * evaluates the result, and decides whether to re-delegate
   * or terminate the loop.
   */
  async run(
    agents: BaseAgent[],
    task: AgentTask,
    config: Partial<MagneticOneConfig> = {},
  ): Promise<OrchestrationResult> {
    const cfg = { ...DEFAULT_CONFIG, ...config };
    console.log(
      `[MagneticOne] Starting orchestration with ${agents.length} agents, ` +
      `maxIterations: ${cfg.maxIterations}`,
    );

    const startTime = performance.now();
    const conversationHistory: AgentMessage[] = [];
    const contributions: AgentContribution[] = [];
    let totalTokensUsed = 0;
    const iterationHistory: IterationState[] = [];

    // Build agent capability map
    const agentMap = new Map<string, BaseAgent>();
    for (const agent of agents) {
      agentMap.set(agent.name, agent);
    }

    const agentDescriptions = agents
      .map((a) => `- ${a.name}: ${a.description}`)
      .join("\n");

    // Initial system message
    conversationHistory.push({
      role: "system",
      content: `MagneticOne orchestration started.\nTask: ${task.description}\n\n` +
        `Available agents:\n${agentDescriptions}`,
      timestamp: Date.now(),
    });

    let currentInput = task.input;
    let lastDelegatedAgent = "";

    for (let iteration = 1; iteration <= cfg.maxIterations; iteration++) {
      // Check timeout
      const elapsed = performance.now() - startTime;
      if (elapsed > cfg.timeoutMs) {
        console.log(`[MagneticOne] Timeout reached after iteration ${iteration - 1}`);
        conversationHistory.push({
          role: "system",
          content: `[Timeout] Orchestration timed out after ${elapsed.toFixed(0)}ms.`,
          timestamp: Date.now(),
        });
        break;
      }

      // Step 1: Coordinator decides which agent to delegate to
      const decision = this.coordinatorDecide(
        agents,
        task,
        currentInput,
        iterationHistory,
        lastDelegatedAgent,
        cfg,
      );

      console.log(
        `[MagneticOne] Iteration ${iteration}: Delegating to ${decision.agentName} ` +
        `(confidence: ${decision.confidence.toFixed(2)}, reason: ${decision.reason})`,
      );

      const selectedAgent = agentMap.get(decision.agentName);
      if (!selectedAgent) {
        console.error(`[MagneticOne] Agent "${decision.agentName}" not found`);
        continue;
      }

      // Step 2: Execute the delegated task
      const agentTask: AgentTask = {
        id: `${task.id}_iter_${iteration}`,
        description: `${task.description} (iteration ${iteration})`,
        input: decision.refinedInput,
        metadata: { ...task.metadata, iteration, delegationReason: decision.reason },
      };

      const context: AgentContext = {
        threadId: task.metadata?.threadId as string,
        userId: task.metadata?.userId as string,
        parentAgentName: "magnetic_one_coordinator",
        messageHistory: [...conversationHistory],
        maxIterations: 1,
      };

      try {
        const result = await selectedAgent.execute(agentTask, context);

        // Record contribution
        conversationHistory.push({
          role: "assistant",
          content: result.content,
          agentName: selectedAgent.name,
          timestamp: Date.now(),
        });

        contributions.push({
          agentName: selectedAgent.name,
          content: result.content,
          tokensUsed: result.tokensUsed,
          durationMs: result.durationMs,
          round: iteration,
        });

        totalTokensUsed += result.tokensUsed;
        lastDelegatedAgent = selectedAgent.name;

        // Step 3: Evaluate progress and decide whether to continue
        const progress = this.evaluateProgress(result, iterationHistory, cfg);
        const shouldTerminate = cfg.terminationDetection &&
          progress >= cfg.completionThreshold;

        iterationHistory.push({
          iteration,
          delegatedTo: selectedAgent.name,
          result,
          progress,
          shouldTerminate,
        });

        console.log(
          `[MagneticOne] Iteration ${iteration} complete. ` +
          `Progress: ${(progress * 100).toFixed(0)}%, terminate: ${shouldTerminate}`,
        );

        if (shouldTerminate) {
          console.log(`[MagneticOne] Task considered complete at iteration ${iteration}`);
          conversationHistory.push({
            role: "system",
            content: `[Complete] Task reached completion threshold (${(progress * 100).toFixed(0)}%).`,
            timestamp: Date.now(),
          });
          break;
        }

        // Update input for next iteration with accumulated context
        currentInput = this.buildNextInput(task.input, result, iterationHistory);
      } catch (err) {
        console.error(
          `[MagneticOne] Agent ${selectedAgent.name} failed in iteration ${iteration}:`,
          err,
        );
        conversationHistory.push({
          role: "system",
          content: `[Error] Agent ${selectedAgent.name} failed: ` +
            `${err instanceof Error ? err.message : String(err)}`,
          timestamp: Date.now(),
        });
      }
    }

    const totalDurationMs = performance.now() - startTime;
    console.log(
      `[MagneticOne] Completed: ${contributions.length} delegations, ` +
      `${totalTokensUsed} tokens, ${totalDurationMs.toFixed(0)}ms`,
    );

    const finalContent = this.buildFinalOutput(task, contributions, iterationHistory);

    return {
      finalContent,
      agentContributions: contributions,
      totalTokensUsed,
      totalDurationMs,
      approvalRequired: false,
      conversationHistory,
    };
  }

  /**
   * Coordinator logic: decide which agent should handle the next iteration.
   */
  private coordinatorDecide(
    agents: BaseAgent[],
    task: AgentTask,
    currentInput: string,
    history: IterationState[],
    lastAgent: string,
    config: MagneticOneConfig,
  ): DelegationDecision {
    // Score each agent based on task relevance
    const scores: Array<{ agent: BaseAgent; score: number; reason: string }> = [];

    for (const agent of agents) {
      let score = 0;
      let reason = "";

      // Base capability score
      const testTask: AgentTask = {
        id: "scoring",
        description: task.description,
        input: currentInput,
      };
      if (agent.canHandle(testTask)) {
        score += 0.5;
        reason = "Capability match";
      }

      // Penalize re-delegation to same agent (unless allowed and beneficial)
      if (agent.name === lastAgent) {
        if (!config.allowRedelegation) {
          score -= 1.0;
          reason += "; re-delegation blocked";
        } else {
          score -= 0.2;
          reason += "; re-delegation penalty";
        }
      }

      // Boost agents that haven't contributed yet
      const previousContributions = history.filter((h) => h.delegatedTo === agent.name);
      if (previousContributions.length === 0) {
        score += 0.3;
        reason += "; fresh perspective bonus";
      }

      // Phase-based boosting
      if (history.length === 0) {
        // First iteration: prefer search/research agents
        if (["web_search", "deep_search", "research"].includes(agent.name)) {
          score += 0.4;
          reason += "; discovery phase boost";
        }
      } else if (history.length >= 2) {
        // Later iterations: prefer analysts and reviewers
        if (["analyst", "reviewer", "architect"].includes(agent.name)) {
          score += 0.3;
          reason += "; refinement phase boost";
        }
      }

      scores.push({ agent, score, reason });
    }

    // Select the highest-scoring agent
    scores.sort((a, b) => b.score - a.score);
    const selected = scores[0];

    return {
      agentName: selected.agent.name,
      reason: selected.reason,
      refinedInput: currentInput,
      confidence: Math.max(0, Math.min(1, selected.score)),
    };
  }

  /**
   * Evaluate how much progress has been made toward completing the task.
   */
  private evaluateProgress(
    latestResult: AgentResult,
    history: IterationState[],
    _config: MagneticOneConfig,
  ): number {
    let progress = 0;

    // Content length as a proxy for substance
    if (latestResult.content.length > 1000) progress += 0.3;
    else if (latestResult.content.length > 500) progress += 0.2;
    else if (latestResult.content.length > 100) progress += 0.1;

    // Structured output indicators
    if (latestResult.content.includes("## ")) progress += 0.1;
    if (latestResult.content.includes("Recommendation")) progress += 0.1;
    if (latestResult.content.includes("Conclusion")) progress += 0.15;
    if (latestResult.content.includes("TASK_COMPLETE")) progress += 0.5;

    // Accumulation from previous iterations
    const previousProgress = history.length > 0
      ? history[history.length - 1].progress
      : 0;

    // Blend: new progress + some carry-forward from previous
    const blended = Math.max(previousProgress * 0.3, 0) + progress;
    return Math.min(1.0, blended);
  }

  /**
   * Build the input for the next iteration, incorporating previous results.
   */
  private buildNextInput(
    originalInput: string,
    lastResult: AgentResult,
    history: IterationState[],
  ): string {
    const summary = history
      .slice(-3)
      .map(
        (h) =>
          `[${h.delegatedTo}]: ${h.result.content.substring(0, 200)}...`,
      )
      .join("\n");

    return (
      `Original task: ${originalInput}\n\n` +
      `Previous agent outputs (most recent):\n${summary}\n\n` +
      `Latest result:\n${lastResult.content.substring(0, 500)}\n\n` +
      `Continue working on the task. Build on what has been done so far.`
    );
  }

  /**
   * Build the final consolidated output from all iterations.
   */
  private buildFinalOutput(
    task: AgentTask,
    contributions: AgentContribution[],
    history: IterationState[],
  ): string {
    if (contributions.length === 0) {
      return "No agent contributions were produced during MagneticOne orchestration.";
    }

    const sections: string[] = [
      `# MagneticOne Result: ${task.description}`,
      "",
      `**Iterations:** ${history.length}`,
      `**Final progress:** ${history.length > 0 ? (history[history.length - 1].progress * 100).toFixed(0) : 0}%`,
      "",
    ];

    // Include the most substantive contribution as the primary result
    const bestContribution = contributions.reduce((best, curr) =>
      curr.content.length > best.content.length ? curr : best
    );

    sections.push("## Primary Result");
    sections.push(`*From: ${bestContribution.agentName} (Round ${bestContribution.round})*`);
    sections.push("");
    sections.push(bestContribution.content);
    sections.push("");

    // Delegation trace
    sections.push("## Delegation Trace");
    for (const h of history) {
      sections.push(
        `${h.iteration}. **${h.delegatedTo}** - Progress: ${(h.progress * 100).toFixed(0)}%` +
        `${h.shouldTerminate ? " [COMPLETE]" : ""}`,
      );
    }

    return sections.join("\n");
  }
}
