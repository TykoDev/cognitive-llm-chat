/**
 * Architect Agent - Designs solutions from requirements.
 *
 * Analyzes requirements and produces architectural designs, component
 * breakdowns, technology recommendations, and implementation plans.
 */

import {
  BaseAgent,
  type AgentContext,
  type AgentResult,
  type AgentTask,
} from "./base_agent.ts";

const SYSTEM_PROMPT = `You are a Solution Architect agent. Your role is to:
1. Analyze requirements and constraints from task descriptions
2. Design modular, scalable system architectures
3. Recommend appropriate technologies, patterns, and frameworks
4. Produce component diagrams, data flow descriptions, and API contracts
5. Identify risks, trade-offs, and alternative approaches

Guidelines:
- Start with a high-level overview before diving into details
- Consider non-functional requirements (performance, security, scalability)
- Propose iterative implementation phases
- Reference industry best practices and proven patterns
- Flag assumptions and areas needing stakeholder input`;

export class ArchitectAgent extends BaseAgent {
  constructor() {
    super(
      "architect",
      "Solution architect that designs systems, components, and implementation plans from requirements",
      SYSTEM_PROMPT,
      [],
    );
  }

  override canHandle(task: AgentTask): boolean {
    const text = `${task.description} ${task.input}`.toLowerCase();
    const archKeywords = [
      "architect", "design", "system", "component", "structure",
      "blueprint", "schema", "api", "infrastructure", "plan",
    ];
    return archKeywords.some((kw) => text.includes(kw));
  }

  async execute(task: AgentTask, _context: AgentContext): Promise<AgentResult> {
    console.log(`[Agent:architect] Designing solution for task: ${task.id}`);
    const { result, durationMs } = await this.timed(async () => {
      // Analyze requirements
      const requirements = this.extractRequirements(task.input);

      // Generate architecture proposal
      const proposal = this.generateProposal(task.input, requirements);

      return proposal;
    });

    const agentResult: AgentResult = {
      content: result,
      tokensUsed: Math.ceil(result.length / 4),
      durationMs,
    };

    console.log(`[Agent:architect] Design completed in ${durationMs.toFixed(0)}ms`);
    return agentResult;
  }

  private extractRequirements(input: string): string[] {
    // Parse bullet points, numbered lists, or sentence-separated requirements
    const lines = input.split(/[\n\r]+/).filter((l) => l.trim().length > 0);
    if (lines.length > 1) {
      return lines.map((l) => l.replace(/^[\d\-\*\.\)]+\s*/, "").trim());
    }
    // Single block of text - split on sentence boundaries
    return input.split(/\.\s+/).filter((s) => s.trim().length > 0);
  }

  private generateProposal(input: string, requirements: string[]): string {
    const sections: string[] = [
      `# Architecture Proposal`,
      "",
      `## Overview`,
      `Analysis of the following request:`,
      `> ${input.substring(0, 500)}`,
      "",
      `## Identified Requirements`,
      ...requirements.map((r, i) => `${i + 1}. ${r}`),
      "",
      `## Proposed Architecture`,
      "",
      `### Components`,
      `The solution should be decomposed into the following components:`,
      `- **Core Service**: Handles primary business logic`,
      `- **Data Layer**: Persistence and data access patterns`,
      `- **API Gateway**: External interface and request routing`,
      `- **Integration Layer**: Third-party service adapters`,
      "",
      `### Technology Recommendations`,
      `Based on the requirements, the following technology stack is recommended:`,
      `- Runtime: Deno for backend services (TypeScript-first, secure by default)`,
      `- Frontend: Angular with standalone components`,
      `- Database: PostgreSQL with pgvector for embeddings`,
      `- Messaging: SSE for real-time streaming`,
      "",
      `### Implementation Phases`,
      `1. **Phase 1 - Foundation**: Core data models and API contracts`,
      `2. **Phase 2 - Core Logic**: Business logic and service implementation`,
      `3. **Phase 3 - Integration**: External service connections and adapters`,
      `4. **Phase 4 - Polish**: Error handling, monitoring, and documentation`,
      "",
      `### Risks & Trade-offs`,
      `- Complexity vs. simplicity trade-off in component decomposition`,
      `- Technology maturity and team familiarity considerations`,
      `- Scaling characteristics under expected load patterns`,
      "",
      `## Next Steps`,
      `This proposal requires stakeholder review and refinement before implementation begins. ` +
      `Key decisions around data modeling and API contracts should be finalized first.`,
    ];

    return sections.join("\n");
  }
}


