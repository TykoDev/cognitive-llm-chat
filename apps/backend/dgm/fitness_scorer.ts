import type {
  DGMAgent,
  EvaluationResult,
  FitnessRecord,
  StagedEvaluation,
} from "./types.ts";

/**
 * Composite fitness scorer for DGM agents.
 * Computes a weighted composite score from three dimensions:
 *   - task_score   (weight: 0.7) - How well the agent performs on benchmark tasks
 *   - novelty      (weight: 0.2) - How different the agent is from the archive
 *   - efficiency   (weight: 0.1) - Resource usage efficiency (time, tokens)
 *
 * Also enforces budget constraints by tracking cumulative costs.
 */
export class FitnessScorer {
  private static readonly WEIGHT_TASK = 0.7;
  private static readonly WEIGHT_NOVELTY = 0.2;
  private static readonly WEIGHT_EFFICIENCY = 0.1;

  private budgetMaxDollars: number;
  private totalSpentDollars: number;

  constructor(budgetMaxDollars: number) {
    this.budgetMaxDollars = budgetMaxDollars;
    this.totalSpentDollars = 0;
  }

  /**
   * Compute a composite fitness score from staged evaluation results.
   * Returns a FitnessRecord with all individual dimension scores
   * and the final composite.
   */
  computeScore(
    agent: DGMAgent,
    stages: StagedEvaluation[],
    archiveAgents: DGMAgent[],
  ): FitnessRecord {
    const allResults = stages.flatMap((s) => s.results);

    const taskScore = this.computeTaskScore(allResults);
    const noveltyScore = this.computeNoveltyScore(agent, archiveAgents);
    const efficiencyScore = this.computeEfficiencyScore(stages);

    const compositeScore = taskScore * FitnessScorer.WEIGHT_TASK
      + noveltyScore * FitnessScorer.WEIGHT_NOVELTY
      + efficiencyScore * FitnessScorer.WEIGHT_EFFICIENCY;

    const record: FitnessRecord = {
      agentId: agent.id,
      taskScore,
      noveltyScore,
      efficiencyScore,
      compositeScore,
      computedAt: new Date().toISOString(),
    };

    // Track cost from evaluation
    const evalCost = this.estimateEvalCost(stages);
    this.totalSpentDollars += evalCost;

    console.log(
      `[DGM] FitnessScorer: agent ${agent.id} => task=${taskScore.toFixed(4)}, novelty=${noveltyScore.toFixed(4)}, efficiency=${efficiencyScore.toFixed(4)}, composite=${compositeScore.toFixed(4)}`,
    );

    return record;
  }

  /**
   * Compute task performance score from evaluation results.
   * Weighted average: later (harder) stages count more.
   */
  private computeTaskScore(results: EvaluationResult[]): number {
    if (results.length === 0) return 0;

    const successRate = results.filter((r) => r.success).length / results.length;
    const avgScore = results.reduce((sum, r) => sum + r.score, 0) / results.length;

    // Blend success rate and average score
    return successRate * 0.4 + avgScore * 0.6;
  }

  /**
   * Compute novelty score based on behavioral distance from archive agents.
   * Higher novelty means the agent explores different solution strategies.
   */
  private computeNoveltyScore(
    agent: DGMAgent,
    archiveAgents: DGMAgent[],
  ): number {
    if (archiveAgents.length <= 1) return 1.0; // First agent is maximally novel

    // Compute novelty as distance from nearest neighbors in the archive
    // Using metadata similarity as a proxy for behavioral distance
    const distances: number[] = [];

    for (const other of archiveAgents) {
      if (other.id === agent.id) continue;

      // Simple distance metric based on generation gap and fitness difference
      const genDist = Math.abs(agent.generation - other.generation) / Math.max(agent.generation, 1);
      const fitDist = Math.abs(agent.fitness - other.fitness);

      // Codebase path difference as a structural novelty proxy
      const pathDist = agent.codebasePath !== other.codebasePath ? 0.3 : 0;

      distances.push(genDist * 0.3 + fitDist * 0.4 + pathDist * 0.3);
    }

    if (distances.length === 0) return 1.0;

    // Average distance to k-nearest neighbors (k=5 or all if fewer)
    distances.sort((a, b) => a - b);
    const k = Math.min(5, distances.length);
    const avgDist = distances.slice(0, k).reduce((sum, d) => sum + d, 0) / k;

    // Normalize to [0, 1]
    return Math.min(avgDist * 2, 1.0);
  }

  /**
   * Compute efficiency score based on resource usage.
   * Agents that achieve good results with less time and fewer tokens
   * receive higher efficiency scores.
   */
  private computeEfficiencyScore(stages: StagedEvaluation[]): number {
    if (stages.length === 0) return 0;

    const totalDuration = stages.reduce((sum, s) => sum + s.totalDurationMs, 0);
    const totalTokens = stages.reduce((sum, s) => sum + s.totalTokensUsed, 0);
    const totalTasks = stages.reduce((sum, s) => sum + s.taskCount, 0);

    if (totalTasks === 0) return 0;

    // Lower duration per task is better (target: 5s per task = 1.0)
    const durationPerTask = totalDuration / totalTasks;
    const durationScore = Math.max(0, 1.0 - (durationPerTask / 30_000));

    // Lower tokens per task is better (target: 500 tokens per task = 1.0)
    const tokensPerTask = totalTokens / totalTasks;
    const tokenScore = Math.max(0, 1.0 - (tokensPerTask / 5000));

    return durationScore * 0.6 + tokenScore * 0.4;
  }

  /**
   * Estimate the dollar cost of running an evaluation.
   */
  private estimateEvalCost(stages: StagedEvaluation[]): number {
    const totalTokens = stages.reduce((sum, s) => sum + s.totalTokensUsed, 0);
    const totalDuration = stages.reduce((sum, s) => sum + s.totalDurationMs, 0);

    // Cost model: $0.001 per 1K tokens + $0.0001 per second compute
    const tokenCost = (totalTokens / 1000) * 0.001;
    const computeCost = (totalDuration / 1000) * 0.0001;

    return tokenCost + computeCost;
  }

  /**
   * Check if the budget has been exceeded.
   */
  isBudgetExceeded(): boolean {
    return this.totalSpentDollars >= this.budgetMaxDollars;
  }

  /**
   * Get remaining budget in dollars.
   */
  getBudgetRemaining(): number {
    return Math.max(0, this.budgetMaxDollars - this.totalSpentDollars);
  }

  /**
   * Get total spent so far.
   */
  getTotalSpent(): number {
    return this.totalSpentDollars;
  }
}
