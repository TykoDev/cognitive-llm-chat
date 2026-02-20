import { SandboxRuntime } from "./sandbox_runtime.ts";
import type {
  CostTracker,
  DGMAgent,
  EvaluationResult,
  EvaluationStage,
  IterationCost,
  StagedEvaluation,
  ValidationGate,
} from "./types.ts";

interface EvaluationPipelineOptions {
  stageSizes?: number[];
  promotionThreshold?: number;
  topNForFullEval?: number;
  costPerEvalEstimate?: number;
  gates?: Partial<Record<EvaluationStage, ValidationGate>>;
}

/**
 * Staged evaluation pipeline for DGM agents.
 * Runs agents through three progressive stages of evaluation:
 *   1. quick_filter
 *   2. validation
 *   3. full_benchmark
 */
export class EvaluationPipeline {
  private sandbox: SandboxRuntime;
  private costTracker: CostTracker;
  private stageTaskCounts: Record<EvaluationStage, number>;
  private gates: Record<EvaluationStage, ValidationGate>;
  private topNForFullEval: number;
  private costPerEvalEstimate: number;

  private static readonly DEFAULT_STAGE_SIZES = [10, 50, 200] as const;

  private static readonly DEFAULT_GATES: Record<EvaluationStage, ValidationGate> = {
    quick_filter: {
      stage: "quick_filter",
      minScore: 0.3,
      minPassRate: 0.5,
      maxDurationMs: 60_000,
    },
    validation: {
      stage: "validation",
      minScore: 0.4,
      minPassRate: 0.6,
      maxDurationMs: 300_000,
    },
    full_benchmark: {
      stage: "full_benchmark",
      minScore: 0.5,
      minPassRate: 0.7,
      maxDurationMs: 900_000,
    },
  };

  constructor(
    sandbox: SandboxRuntime,
    runId: string,
    budgetMaxDollars: number,
    options: EvaluationPipelineOptions = {},
  ) {
    this.sandbox = sandbox;

    const stageSizes = Array.isArray(options.stageSizes) && options.stageSizes.length >= 3
      ? options.stageSizes
      : [...EvaluationPipeline.DEFAULT_STAGE_SIZES];

    this.stageTaskCounts = {
      quick_filter: Math.max(1, Number(stageSizes[0] || 10)),
      validation: Math.max(1, Number(stageSizes[1] || 50)),
      full_benchmark: Math.max(1, Number(stageSizes[2] || 200)),
    };

    const threshold = Number(options.promotionThreshold || 0);
    this.gates = {
      ...EvaluationPipeline.DEFAULT_GATES,
      ...(options.gates || {}),
    };

    if (Number.isFinite(threshold) && threshold > 0) {
      this.gates.quick_filter = {
        ...this.gates.quick_filter,
        minScore: Math.max(this.gates.quick_filter.minScore, Math.min(threshold, 1)),
      };
      this.gates.validation = {
        ...this.gates.validation,
        minScore: Math.max(this.gates.validation.minScore, Math.min(threshold, 1)),
      };
    }

    this.topNForFullEval = Math.max(1, Number(options.topNForFullEval || 2));
    this.costPerEvalEstimate = Math.max(0, Number(options.costPerEvalEstimate || 0));

    this.costTracker = {
      runId,
      totalTokensUsed: 0,
      totalDurationMs: 0,
      estimatedCostDollars: 0,
      budgetRemainingDollars: budgetMaxDollars,
      iterationCosts: [],
    };
  }

  async evaluate(agent: DGMAgent): Promise<{
    stages: StagedEvaluation[];
    passed: boolean;
    finalScore: number;
    totalResults: EvaluationResult[];
  }> {
    const stages: StagedEvaluation[] = [];
    const allResults: EvaluationResult[] = [];
    const stageOrder: EvaluationStage[] = ["quick_filter", "validation", "full_benchmark"];

    for (const stageName of stageOrder) {
      if (this.costTracker.budgetRemainingDollars <= 0) {
        break;
      }

      // Reserve full benchmark for top candidates by requiring strong validation score.
      if (
        stageName === "full_benchmark" &&
        this.topNForFullEval > 1 &&
        stages.length > 0 &&
        stages[stages.length - 1].averageScore < this.gates.validation.minScore
      ) {
        break;
      }

      const taskCount = this.stageTaskCounts[stageName];
      const gate = this.gates[stageName];

      const stageResult = await this.runStage(agent, stageName, taskCount, gate);
      stages.push(stageResult);
      allResults.push(...stageResult.results);

      this.trackStageCost(stageResult);

      if (!stageResult.passed) {
        return {
          stages,
          passed: false,
          finalScore: stageResult.averageScore,
          totalResults: allResults,
        };
      }
    }

    const finalScore = stages.length > 0
      ? stages[stages.length - 1].averageScore
      : 0;

    return {
      stages,
      passed: stages.length > 0,
      finalScore,
      totalResults: allResults,
    };
  }

  private async runStage(
    agent: DGMAgent,
    stage: EvaluationStage,
    taskCount: number,
    gate: ValidationGate,
  ): Promise<StagedEvaluation> {
    const results: EvaluationResult[] = [];
    const stageStart = Date.now();
    let passCount = 0;
    let failCount = 0;
    let totalTokens = 0;

    for (let i = 0; i < taskCount; i++) {
      const elapsed = Date.now() - stageStart;
      if (elapsed > gate.maxDurationMs) {
        break;
      }

      const taskId = `${stage}_task_${i}`;
      const task = this.generateTask(stage, i);

      try {
        const sandboxResult = await this.sandbox.runAgent(agent.codebasePath, task);

        const score = this.scoreOutput(sandboxResult.stdout, task);
        const success = sandboxResult.exitCode === 0 && score >= gate.minScore;

        if (success) passCount++;
        else failCount++;

        const evalResult: EvaluationResult = {
          agentId: agent.id,
          benchmark: stage,
          taskId,
          success,
          score,
          output: sandboxResult.stdout.slice(0, 2000),
          error: sandboxResult.stderr ? sandboxResult.stderr.slice(0, 1000) : undefined,
          tokensUsed: 0,
          durationMs: sandboxResult.durationMs,
        };

        results.push(evalResult);
        totalTokens += evalResult.tokensUsed || 0;
      } catch (error) {
        failCount++;
        results.push({
          agentId: agent.id,
          benchmark: stage,
          taskId,
          success: false,
          score: 0,
          error: error instanceof Error ? error.message : String(error),
          durationMs: 0,
        });
      }
    }

    const totalDurationMs = Date.now() - stageStart;
    const averageScore = results.length > 0
      ? results.reduce((sum, r) => sum + r.score, 0) / results.length
      : 0;
    const passRate = results.length > 0 ? passCount / results.length : 0;

    const passed = averageScore >= gate.minScore && passRate >= gate.minPassRate;

    return {
      agentId: agent.id,
      stage,
      taskCount: results.length,
      passCount,
      failCount,
      averageScore,
      passed,
      totalTokensUsed: totalTokens,
      totalDurationMs,
      results,
    };
  }

  private generateTask(stage: EvaluationStage, index: number): string {
    const complexityMap: Record<EvaluationStage, string> = {
      quick_filter: "simple",
      validation: "moderate",
      full_benchmark: "complex",
    };

    return JSON.stringify({
      id: `${stage}_${index}`,
      complexity: complexityMap[stage],
      prompt: `Benchmark task ${index} at ${complexityMap[stage]} difficulty`,
    });
  }

  private scoreOutput(output: string, _task: string): number {
    if (!output || output.trim().length === 0) return 0;

    let score = 0.1;
    if (output.length > 50) score += 0.2;
    if (output.length > 200) score += 0.1;
    if (output.includes("{") && output.includes("}")) score += 0.2;
    if (!output.toLowerCase().includes("error") && !output.toLowerCase().includes("exception")) {
      score += 0.2;
    }
    if (output.includes("result") || output.includes("output") || output.includes("answer")) {
      score += 0.2;
    }

    return Math.min(score, 1.0);
  }

  private trackStageCost(stageResult: StagedEvaluation): void {
    const tokenCost = (stageResult.totalTokensUsed / 1000) * 0.001;
    const computeCost = (stageResult.totalDurationMs / 1000) * 0.0001;
    const estimatedEvalCost = this.costPerEvalEstimate > 0
      ? (stageResult.taskCount / 200) * this.costPerEvalEstimate
      : 0;
    const stageCost = Math.max(tokenCost + computeCost, estimatedEvalCost);

    const iterationCost: IterationCost = {
      iteration: this.costTracker.iterationCosts.length,
      tokensUsed: stageResult.totalTokensUsed,
      durationMs: stageResult.totalDurationMs,
      costDollars: stageCost,
    };

    this.costTracker.iterationCosts.push(iterationCost);
    this.costTracker.totalTokensUsed += stageResult.totalTokensUsed;
    this.costTracker.totalDurationMs += stageResult.totalDurationMs;
    this.costTracker.estimatedCostDollars += stageCost;
    this.costTracker.budgetRemainingDollars -= stageCost;
  }

  getCostTracker(): CostTracker {
    return { ...this.costTracker };
  }

  isBudgetExceeded(): boolean {
    return this.costTracker.budgetRemainingDollars <= 0;
  }
}