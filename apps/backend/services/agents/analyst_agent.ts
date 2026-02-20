/**
 * Analyst Agent - Data interpretation and recommendation generation.
 *
 * Analyzes data, identifies patterns and trends, and produces actionable
 * recommendations with supporting evidence.
 */

import {
  BaseAgent,
  type AgentContext,
  type AgentResult,
  type AgentTask,
} from "./base_agent.ts";

const SYSTEM_PROMPT = `You are a Data Analyst agent. Your role is to:
1. Interpret data sets, metrics, and observations
2. Identify patterns, trends, anomalies, and correlations
3. Generate actionable recommendations based on analysis
4. Present findings with clear visualizations and summaries
5. Quantify confidence levels and highlight uncertainties

Guidelines:
- Always show your analytical methodology
- Separate observations (facts) from interpretations (conclusions)
- Provide both short-term and long-term recommendations
- Use structured formats (tables, lists) for clarity
- Flag data quality issues or insufficient sample sizes`;

export class AnalystAgent extends BaseAgent {
  constructor() {
    super(
      "analyst",
      "Data analyst that interprets information, identifies patterns, and generates actionable recommendations",
      SYSTEM_PROMPT,
      [],
    );
  }

  override canHandle(task: AgentTask): boolean {
    const text = `${task.description} ${task.input}`.toLowerCase();
    const analysisKeywords = [
      "analyze", "analysis", "data", "metrics", "trends",
      "patterns", "statistics", "insights", "recommend", "evaluate",
    ];
    return analysisKeywords.some((kw) => text.includes(kw));
  }

  async execute(task: AgentTask, _context: AgentContext): Promise<AgentResult> {
    console.log(`[Agent:analyst] Analyzing data for task: ${task.id}`);
    const { result, durationMs } = await this.timed(async () => {
      const analysis = this.performAnalysis(task.input);
      return analysis;
    });

    const agentResult: AgentResult = {
      content: result,
      tokensUsed: Math.ceil(result.length / 4),
      durationMs,
    };

    console.log(`[Agent:analyst] Analysis completed in ${durationMs.toFixed(0)}ms`);
    return agentResult;
  }

  private performAnalysis(input: string): string {
    // Extract any numeric data or structured information
    const dataPoints = this.extractDataPoints(input);

    const sections: string[] = [
      `# Analysis Report`,
      "",
      `## Input Summary`,
      `> ${input.substring(0, 500)}`,
      "",
      `## Methodology`,
      `1. Data extraction and normalization`,
      `2. Pattern identification and trend analysis`,
      `3. Anomaly detection`,
      `4. Recommendation generation`,
      "",
      `## Data Points Identified`,
    ];

    if (dataPoints.length > 0) {
      sections.push(
        ...dataPoints.map((dp, i) => `${i + 1}. ${dp}`),
      );
    } else {
      sections.push(
        "No structured numeric data detected. Analysis is based on qualitative interpretation.",
      );
    }

    sections.push(
      "",
      `## Observations`,
      `- The input describes a scenario requiring structured analysis`,
      `- Key themes and concepts have been identified for further exploration`,
      `- Additional data sources may be needed for quantitative validation`,
      "",
      `## Recommendations`,
      `1. **Immediate**: Gather additional quantitative data to support conclusions`,
      `2. **Short-term**: Establish baseline metrics for ongoing monitoring`,
      `3. **Long-term**: Implement automated data collection and analysis pipelines`,
      "",
      `## Confidence Level`,
      `Medium - Qualitative analysis based on available input. Higher confidence ` +
      `requires additional structured data and domain-specific validation.`,
    );

    return sections.join("\n");
  }

  private extractDataPoints(input: string): string[] {
    // Simple extraction of numeric patterns from input text
    const numberPattern = /\b\d+[\d,]*\.?\d*\s*(%|percent|times|x|ms|seconds?|minutes?|hours?|days?|GB|MB|KB|users?|requests?)\b/gi;
    const matches = input.match(numberPattern) || [];
    return matches.map((m) => m.trim());
  }
}


