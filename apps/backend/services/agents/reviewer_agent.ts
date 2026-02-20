/**
 * Reviewer Agent - Validates outputs and provides feedback.
 *
 * Reviews work products from other agents, validates correctness,
 * provides improvement suggestions, and supports human-in-the-loop
 * (HITL) approval workflows.
 */

import {
  BaseAgent,
  type AgentContext,
  type AgentResult,
  type AgentTask,
} from "./base_agent.ts";

const SYSTEM_PROMPT = `You are a Reviewer agent. Your role is to:
1. Validate outputs from other agents for correctness and completeness
2. Check for logical consistency, accuracy, and adherence to requirements
3. Provide constructive feedback with specific improvement suggestions
4. Flag issues by severity (critical, warning, info)
5. Support human-in-the-loop approval by summarizing review findings

Guidelines:
- Be thorough but fair in assessments
- Provide specific, actionable feedback (not vague criticism)
- Distinguish between blocking issues and nice-to-haves
- Include a clear approve/reject/revise recommendation
- Highlight what was done well, not just problems`;

export interface ReviewFinding {
  severity: "critical" | "warning" | "info";
  category: string;
  message: string;
  suggestion?: string;
}

export interface ReviewDecision {
  recommendation: "approve" | "reject" | "revise";
  findings: ReviewFinding[];
  summary: string;
  requiresHumanApproval: boolean;
}

export class ReviewerAgent extends BaseAgent {
  constructor() {
    super(
      "reviewer",
      "Quality reviewer that validates outputs, provides feedback, and supports HITL approval workflows",
      SYSTEM_PROMPT,
      [],
    );
  }

  override canHandle(task: AgentTask): boolean {
    const text = `${task.description} ${task.input}`.toLowerCase();
    const reviewKeywords = [
      "review", "validate", "check", "verify", "feedback",
      "quality", "approve", "inspect", "audit",
    ];
    return reviewKeywords.some((kw) => text.includes(kw));
  }

  async execute(task: AgentTask, context: AgentContext): Promise<AgentResult> {
    console.log(`[Agent:reviewer] Reviewing output for task: ${task.id}`);
    const { result: decision, durationMs } = await this.timed(async () => {
      return this.performReview(task.input, context);
    });

    const content = this.formatReview(decision);

    const agentResult: AgentResult = {
      content,
      tokensUsed: Math.ceil(content.length / 4),
      durationMs,
    };

    console.log(
      `[Agent:reviewer] Review completed: ${decision.recommendation} ` +
      `(${decision.findings.length} findings) in ${durationMs.toFixed(0)}ms`,
    );
    return agentResult;
  }

  private performReview(input: string, _context: AgentContext): ReviewDecision {
    const findings: ReviewFinding[] = [];

    // Check for completeness
    if (input.length < 50) {
      findings.push({
        severity: "warning",
        category: "completeness",
        message: "Output appears very short and may be incomplete.",
        suggestion: "Provide more detailed output with supporting evidence.",
      });
    }

    // Check for structure
    if (!input.includes("#") && !input.includes("**") && input.length > 200) {
      findings.push({
        severity: "info",
        category: "formatting",
        message: "Output lacks structured formatting (headings, bold text).",
        suggestion: "Add section headers and formatting for readability.",
      });
    }

    // Check for citations/sources
    if (
      input.toLowerCase().includes("search") &&
      !input.includes("http") &&
      !input.includes("source")
    ) {
      findings.push({
        severity: "warning",
        category: "citations",
        message: "Search-based output lacks source citations.",
        suggestion: "Include URLs or references for all factual claims.",
      });
    }

    // Check for error indicators
    if (input.toLowerCase().includes("error") || input.toLowerCase().includes("failed")) {
      findings.push({
        severity: "critical",
        category: "errors",
        message: "Output contains error or failure indicators.",
        suggestion: "Investigate and resolve errors before proceeding.",
      });
    }

    // Positive feedback
    if (input.includes("##") && input.length > 500) {
      findings.push({
        severity: "info",
        category: "quality",
        message: "Output is well-structured with clear sections and sufficient detail.",
      });
    }

    // Determine recommendation
    const criticalCount = findings.filter((f) => f.severity === "critical").length;
    const warningCount = findings.filter((f) => f.severity === "warning").length;

    let recommendation: ReviewDecision["recommendation"];
    if (criticalCount > 0) {
      recommendation = "reject";
    } else if (warningCount > 1) {
      recommendation = "revise";
    } else {
      recommendation = "approve";
    }

    // Determine if HITL approval is needed
    const requiresHumanApproval = criticalCount > 0 || warningCount > 2;

    return {
      recommendation,
      findings,
      summary: `Review completed with ${findings.length} findings: ` +
        `${criticalCount} critical, ${warningCount} warnings, ` +
        `${findings.length - criticalCount - warningCount} informational.`,
      requiresHumanApproval,
    };
  }

  private formatReview(decision: ReviewDecision): string {
    const sections: string[] = [
      `# Review Report`,
      "",
      `## Recommendation: ${decision.recommendation.toUpperCase()}`,
      "",
      decision.summary,
      "",
    ];

    if (decision.requiresHumanApproval) {
      sections.push(
        `> **HITL Required**: This output requires human approval before proceeding.`,
        "",
      );
    }

    if (decision.findings.length > 0) {
      sections.push(`## Findings`, "");

      const grouped = {
        critical: decision.findings.filter((f) => f.severity === "critical"),
        warning: decision.findings.filter((f) => f.severity === "warning"),
        info: decision.findings.filter((f) => f.severity === "info"),
      };

      for (const [severity, items] of Object.entries(grouped)) {
        if (items.length === 0) continue;
        const icon = severity === "critical" ? "CRITICAL" : severity === "warning" ? "WARNING" : "INFO";
        sections.push(`### ${icon}`);
        for (const f of items) {
          sections.push(`- **[${f.category}]** ${f.message}`);
          if (f.suggestion) {
            sections.push(`  *Suggestion:* ${f.suggestion}`);
          }
        }
        sections.push("");
      }
    }

    return sections.join("\n");
  }
}


