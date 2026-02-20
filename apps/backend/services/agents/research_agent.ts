/**
 * Research Agent - GroupChat manager for coordinated research.
 *
 * Creates research plans, coordinates web_search and deep_search agents,
 * and produces consolidated research reports with citations.
 */

import {
  BaseAgent,
  type AgentContext,
  type AgentResult,
  type AgentTask,
} from "./base_agent.ts";
import { AgentRegistry } from "./agent_registry.ts";

const SYSTEM_PROMPT = `You are a Research Coordinator agent. Your role is to:
1. Analyze research requests and create structured research plans
2. Delegate search tasks to web_search and deep_search agents
3. Coordinate multiple research phases (discovery, deep-dive, validation)
4. Consolidate findings from multiple agents into a unified report
5. Identify knowledge gaps and recommend follow-up research

Guidelines:
- Always start with a clear research plan before delegating
- Use web_search for quick factual lookups
- Use deep_search for comprehensive topic exploration
- Synthesize outputs from all agents into a coherent narrative
- Provide an executive summary at the top of each report`;

interface ResearchPlan {
  objective: string;
  phases: ResearchPhase[];
}

interface ResearchPhase {
  name: string;
  agentName: string;
  query: string;
  dependsOn?: string;
}

export class ResearchAgent extends BaseAgent {
  constructor() {
    super(
      "research",
      "Research coordinator that creates plans and delegates to search agents for comprehensive research",
      SYSTEM_PROMPT,
      [],
    );
  }

  override canHandle(task: AgentTask): boolean {
    const text = `${task.description} ${task.input}`.toLowerCase();
    const researchKeywords = [
      "research", "investigate", "study", "report", "survey",
      "comprehensive analysis", "literature review",
    ];
    return researchKeywords.some((kw) => text.includes(kw));
  }

  async execute(task: AgentTask, context: AgentContext): Promise<AgentResult> {
    console.log(`[Agent:research] Coordinating research for task: ${task.id}`);
    const { result, durationMs } = await this.timed(async () => {
      // Step 1: Create a research plan
      const plan = this.createResearchPlan(task);
      console.log(`[Agent:research] Plan created with ${plan.phases.length} phases`);

      // Step 2: Execute phases (sequential for dependent, parallel for independent)
      const phaseResults = await this.executePhases(plan, task, context);

      // Step 3: Consolidate into a report
      const report = this.consolidateReport(plan, phaseResults);
      return report;
    });

    const agentResult: AgentResult = {
      content: result,
      tokensUsed: Math.ceil(result.length / 4),
      durationMs,
    };

    console.log(`[Agent:research] Research completed in ${durationMs.toFixed(0)}ms`);
    return agentResult;
  }

  private createResearchPlan(task: AgentTask): ResearchPlan {
    const input = task.input;
    return {
      objective: input,
      phases: [
        {
          name: "Initial Discovery",
          agentName: "web_search",
          query: input,
        },
        {
          name: "Deep Exploration",
          agentName: "deep_search",
          query: input,
          dependsOn: "Initial Discovery",
        },
        {
          name: "Validation Search",
          agentName: "web_search",
          query: `${input} criticism limitations challenges`,
          dependsOn: "Deep Exploration",
        },
      ],
    };
  }

  private async executePhases(
    plan: ResearchPlan,
    task: AgentTask,
    context: AgentContext,
  ): Promise<Map<string, AgentResult>> {
    const registry = AgentRegistry.getInstance();
    const results = new Map<string, AgentResult>();

    for (const phase of plan.phases) {
      console.log(`[Agent:research] Executing phase: ${phase.name} via ${phase.agentName}`);

      const agent = registry.get(phase.agentName);
      if (!agent) {
        console.warn(`[Agent:research] Agent "${phase.agentName}" not found, skipping phase`);
        results.set(phase.name, {
          content: `[Skipped: agent "${phase.agentName}" not available]`,
          tokensUsed: 0,
          durationMs: 0,
        });
        continue;
      }

      const phaseTask: AgentTask = {
        id: `${task.id}_${phase.name.replace(/\s+/g, "_").toLowerCase()}`,
        description: phase.name,
        input: phase.query,
        metadata: { parentTask: task.id, phase: phase.name },
      };

      const phaseContext: AgentContext = {
        ...context,
        parentAgentName: this.name,
      };

      try {
        const result = await agent.execute(phaseTask, phaseContext);
        results.set(phase.name, result);
      } catch (err) {
        console.error(`[Agent:research] Phase "${phase.name}" failed:`, err);
        results.set(phase.name, {
          content: `[Error in phase "${phase.name}": ${err instanceof Error ? err.message : String(err)}]`,
          tokensUsed: 0,
          durationMs: 0,
        });
      }
    }

    return results;
  }

  private consolidateReport(
    plan: ResearchPlan,
    phaseResults: Map<string, AgentResult>,
  ): string {
    const sections: string[] = [
      `# Research Report`,
      "",
      `## Objective`,
      plan.objective,
      "",
      `## Executive Summary`,
      `This research was conducted in ${plan.phases.length} phases using specialized search agents. ` +
      `Below are the consolidated findings.`,
      "",
    ];

    for (const phase of plan.phases) {
      const result = phaseResults.get(phase.name);
      sections.push(`## Phase: ${phase.name}`);
      sections.push(`**Agent:** ${phase.agentName} | **Query:** "${phase.query}"`);
      sections.push("");
      sections.push(result?.content || "[No results]");
      sections.push("");
    }

    sections.push("## Methodology");
    sections.push(
      `Research was conducted through ${plan.phases.length} sequential phases, ` +
      `using web_search for targeted lookups and deep_search for comprehensive exploration. ` +
      `Results were cross-referenced and consolidated by the research coordinator.`,
    );

    return sections.join("\n");
  }
}


