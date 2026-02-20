import { getPool } from "../services/postgres.ts";
import { join, normalize } from "https://deno.land/std@0.224.0/path/mod.ts";
import { ArchiveManager } from "./archive_manager.ts";
import { EvaluationPipeline } from "./evaluation_pipeline.ts";
import { FitnessScorer } from "./fitness_scorer.ts";
import { SandboxRuntime } from "./sandbox_runtime.ts";
import { SelfModificationEngine } from "./self_modification.ts";
import type {
  DGMAgent,
  DGMConfig,
  DGMRun,
  DGMRunStatus,
  FitnessRecord as _FitnessRecord,
  StagedEvaluation,
} from "./types.ts";

const DEFAULT_CONFIG: DGMConfig = {
  maxIterations: 20,
  populationSize: 10,
  eliteCount: 3,
  mutationRate: 0.8,
  budgetMaxDollars: 10.0,
  model: "o3-mini",
  selfModifyModel: "o3-mini",
  temperature: 1.0,
  parallelWorkers: 1,
  selectionStrategy: "fitness_proportional",
  stageSizes: [10, 50, 200],
  promotionThreshold: 0.4,
  topNForFullEval: 2,
  archiveBasePath: "./agents/archive",
  maxArchiveSize: 500,
  storeDiffs: true,
  storeEvalLogs: true,
  maxCostUsd: 10.0,
  costPerEvalEstimate: 0.0,
  sandboxConfig: {
    timeoutMs: 120_000,
    memoryLimitMb: 512,
    networkEnabled: false,
  },
};

export interface DGMRunControl {
  waitIfPaused?: () => Promise<void>;
  shouldStop?: () => boolean;
}

export interface DGMRunSummary {
  run: DGMRun;
  stageProgress: Array<{
    stage: string;
    total: number;
    passed: number;
    avgScore: number;
  }>;
}

interface EvolveOptions {
  runId?: string;
  control?: DGMRunControl;
}

function safeJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function mapRunRow(row: Record<string, unknown>): DGMRun {
  const totalIterations = Number(row.total_iterations || 0);
  const totalCostUsd = Number(row.total_cost_usd || 0);
  const bestFitness = Number(row.best_fitness || 0);

  return {
    id: String(row.id),
    status: String(row.status) as DGMRunStatus,
    baseAgentPath: String(row.base_agent_path || ""),
    config: safeJsonObject(row.config) as unknown as DGMConfig,
    totalIterations,
    currentIteration: totalIterations,
    bestAgentId: row.best_agent_id ? String(row.best_agent_id) : null,
    bestFitness,
    totalCostUsd,
    totalCostDollars: totalCostUsd,
    budgetLimitUsd: row.budget_limit_usd == null ? undefined : Number(row.budget_limit_usd),
    startedAt: row.started_at ? String(row.started_at) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    createdAt: row.created_at ? String(row.created_at) : undefined,
  };
}

/**
 * Core DGM (Darwin Godel Machine) service.
 */
export class DGMService {
  private config: DGMConfig;
  private sandbox: SandboxRuntime;
  private modificationEngine: SelfModificationEngine;

  constructor(config?: Partial<DGMConfig>) {
    const sandboxConfig = {
      ...DEFAULT_CONFIG.sandboxConfig,
      ...(config?.sandboxConfig || {}),
    };

    this.config = {
      ...DEFAULT_CONFIG,
      ...config,
      sandboxConfig,
      stageSizes: config?.stageSizes || DEFAULT_CONFIG.stageSizes,
    };

    this.sandbox = new SandboxRuntime(this.config.sandboxConfig);
    this.modificationEngine = new SelfModificationEngine(this.sandbox);
  }

  /**
   * Start a full evolution run from a base agent.
   */
  async evolve(baseAgentPath: string, options: EvolveOptions = {}): Promise<DGMAgent | null> {
    const runId = options.runId || crypto.randomUUID();
    const runBudget = this.config.maxCostUsd ?? this.config.budgetMaxDollars;

    await this.createRun(runId, baseAgentPath, runBudget);

    const archive = new ArchiveManager(
      runId,
      this.config.selectionStrategy || "fitness_proportional",
    );
    await archive.initialize();

    const evaluationPipeline = new EvaluationPipeline(
      this.sandbox,
      runId,
      runBudget,
      {
        stageSizes: this.config.stageSizes,
        promotionThreshold: this.config.promotionThreshold,
        topNForFullEval: this.config.topNForFullEval,
        costPerEvalEstimate: this.config.costPerEvalEstimate,
      },
    );

    const fitnessScorer = new FitnessScorer(runBudget);

    const baseAgent: DGMAgent = {
      id: crypto.randomUUID(),
      parentId: null,
      generation: 0,
      codebasePath: baseAgentPath,
      fitness: 0.1,
      metadata: { isBaseAgent: true },
      isValid: true,
      createdAt: new Date().toISOString(),
    };

    const baseEval = await evaluationPipeline.evaluate(baseAgent);
    await this.persistEvaluations(baseAgent.id, baseEval.stages);

    const baseFitness = fitnessScorer.computeScore(baseAgent, baseEval.stages, []);
    baseAgent.fitness = baseFitness.compositeScore;

    await archive.addToArchive(baseAgent, baseFitness);
    await this.updateRun(runId, {
      status: "running",
      bestAgentId: baseAgent.id,
      totalIterations: 0,
      totalCostUsd: fitnessScorer.getTotalSpent(),
    });


    let stoppedByUser = false;
    let completedIterations = 0;

    for (let i = 0; i < this.config.maxIterations; i++) {
      if (options.control?.waitIfPaused) {
        await options.control.waitIfPaused();
      }
      if (options.control?.shouldStop?.()) {
        stoppedByUser = true;
        break;
      }

      if (fitnessScorer.isBudgetExceeded() || evaluationPipeline.isBudgetExceeded()) {
        await this.updateRun(runId, {
          status: "budget_exceeded",
          totalIterations: i,
          totalCostUsd: fitnessScorer.getTotalSpent(),
        });
        break;
      }

      try {
        const parent = await archive.selectParent();
        if (!parent) {
          continue;
        }

        const parentEvalLogs = baseEval.totalResults;
        const proposal = await this.modificationEngine.propose(parent, parentEvalLogs);
        const iterationId = await this.createIteration(runId, parent.id, i + 1, proposal);

        const modResult = await this.modificationEngine.apply(parent, proposal);
        if (!modResult.success) {
          await this.updateIteration(iterationId, {
            status: "failed",
            error: modResult.error || "Modification failed",
            diff: modResult.diff,
          });
          continue;
        }

        const childAgent: DGMAgent = {
          id: crypto.randomUUID(),
          parentId: parent.id,
          generation: parent.generation + 1,
          codebasePath: modResult.childPath,
          fitness: 0,
          metadata: {
            proposal: {
              summary: proposal.summary,
              rationale: proposal.rationale,
              targetFiles: proposal.targetFiles,
            },
            filesChanged: modResult.filesChanged,
          },
          isValid: true,
          createdAt: new Date().toISOString(),
        };

        const evalResult = await evaluationPipeline.evaluate(childAgent);
        await this.persistEvaluations(childAgent.id, evalResult.stages);

        const archiveAgents = await archive.listAgents();
        const fitnessRecord = fitnessScorer.computeScore(
          childAgent,
          evalResult.stages,
          archiveAgents,
        );
        childAgent.fitness = fitnessRecord.compositeScore;

        const accepted = evalResult.passed && childAgent.isValid &&
          fitnessRecord.compositeScore > 0;
        if (accepted) {
          await archive.addToArchive(childAgent, fitnessRecord);
          await this.updateIteration(iterationId, {
            status: "applied",
            childAgentId: childAgent.id,
            diff: modResult.diff,
            costUsd: this.estimateEvaluationCost(evalResult.stages),
            tokensUsed: evalResult.stages.reduce((sum, stage) => sum + stage.totalTokensUsed, 0),
            durationMs: evalResult.stages.reduce((sum, stage) => sum + stage.totalDurationMs, 0),
          });

          await this.updateAgentMetadata(childAgent.id, {
            ...childAgent.metadata,
            evaluationSummary: this.buildEvaluationSummary(evalResult.stages),
          });
        } else {
          await this.updateIteration(iterationId, {
            status: "rejected",
            diff: modResult.diff,
            costUsd: this.estimateEvaluationCost(evalResult.stages),
            tokensUsed: evalResult.stages.reduce((sum, stage) => sum + stage.totalTokensUsed, 0),
            durationMs: evalResult.stages.reduce((sum, stage) => sum + stage.totalDurationMs, 0),
          });
        }

        const currentBest = await archive.getBestAgent();
        await this.updateRun(runId, {
          status: "running",
          totalIterations: i + 1,
          bestAgentId: currentBest?.id || baseAgent.id,
          totalCostUsd: fitnessScorer.getTotalSpent(),
        });
        completedIterations = i + 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`[DGM] Iteration ${i + 1} failed: ${message}`);
      }
    }

    const bestAgent = await archive.getBestAgent();
    const finalStatus: DGMRunStatus = stoppedByUser
      ? "stopped"
      : (fitnessScorer.isBudgetExceeded() || evaluationPipeline.isBudgetExceeded()
        ? "budget_exceeded"
        : "completed");

    await this.updateRun(runId, {
      status: finalStatus,
      bestAgentId: bestAgent?.id || null,
      totalIterations: completedIterations,
      totalCostUsd: fitnessScorer.getTotalSpent(),
      completedAt: new Date().toISOString(),
    });

    return bestAgent;
  }

  private async createRun(runId: string, baseAgentPath: string, budgetLimitUsd: number): Promise<void> {
    const pool = await getPool();

    await pool`
      INSERT INTO dgm_runs (
        id,
        config,
        status,
        base_agent_path,
        budget_limit_usd,
        started_at
      )
      VALUES (
        ${runId}::uuid,
        ${JSON.stringify(this.config)}::jsonb,
        'pending',
        ${baseAgentPath},
        ${budgetLimitUsd},
        NOW()
      )
      ON CONFLICT (id)
      DO UPDATE SET
        config = EXCLUDED.config,
        status = 'pending',
        base_agent_path = EXCLUDED.base_agent_path,
        budget_limit_usd = EXCLUDED.budget_limit_usd,
        started_at = NOW(),
        completed_at = NULL
    `;
  }

  private async updateRun(
    runId: string,
    updates: {
      status?: DGMRunStatus;
      totalIterations?: number;
      bestAgentId?: string | null;
      totalCostUsd?: number;
      completedAt?: string | null;
    },
  ): Promise<void> {
    const pool = await getPool();

    if (updates.status !== undefined) {
      await pool`UPDATE dgm_runs SET status = ${updates.status} WHERE id = ${runId}::uuid`;
    }
    if (updates.totalIterations !== undefined) {
      await pool`UPDATE dgm_runs SET total_iterations = ${updates.totalIterations} WHERE id = ${runId}::uuid`;
    }
    if (updates.bestAgentId !== undefined) {
      await pool`
        UPDATE dgm_runs
        SET best_agent_id = ${updates.bestAgentId ? `${updates.bestAgentId}` : null}::uuid
        WHERE id = ${runId}::uuid
      `;
    }
    if (updates.totalCostUsd !== undefined) {
      await pool`UPDATE dgm_runs SET total_cost_usd = ${updates.totalCostUsd} WHERE id = ${runId}::uuid`;
    }
    if (updates.completedAt !== undefined) {
      await pool`
        UPDATE dgm_runs
        SET completed_at = ${updates.completedAt}
        WHERE id = ${runId}::uuid
      `;
    }
  }

  private async createIteration(
    runId: string,
    parentAgentId: string,
    iterationNumber: number,
    proposal: unknown,
  ): Promise<string> {
    const pool = await getPool();

    const rows = await pool`
      INSERT INTO dgm_iterations (
        run_id,
        parent_agent_id,
        iteration_number,
        proposal,
        status
      )
      VALUES (
        ${runId}::uuid,
        ${parentAgentId}::uuid,
        ${iterationNumber},
        ${JSON.stringify(proposal)}::jsonb,
        'pending'
      )
      RETURNING id
    `;

    return String(rows[0].id);
  }

  private async updateIteration(
    iterationId: string,
    updates: {
      status?: "pending" | "applied" | "failed" | "rejected";
      childAgentId?: string;
      diff?: string;
      error?: string;
      costUsd?: number;
      tokensUsed?: number;
      durationMs?: number;
    },
  ): Promise<void> {
    const pool = await getPool();

    if (updates.status !== undefined) {
      await pool`UPDATE dgm_iterations SET status = ${updates.status} WHERE id = ${iterationId}::uuid`;
    }
    if (updates.childAgentId !== undefined) {
      await pool`UPDATE dgm_iterations SET child_agent_id = ${updates.childAgentId}::uuid WHERE id = ${iterationId}::uuid`;
    }
    if (updates.diff !== undefined) {
      await pool`UPDATE dgm_iterations SET diff = ${updates.diff} WHERE id = ${iterationId}::uuid`;
    }
    if (updates.error !== undefined) {
      await pool`UPDATE dgm_iterations SET error = ${updates.error} WHERE id = ${iterationId}::uuid`;
    }
    if (updates.costUsd !== undefined) {
      await pool`UPDATE dgm_iterations SET cost_usd = ${updates.costUsd} WHERE id = ${iterationId}::uuid`;
    }
    if (updates.tokensUsed !== undefined) {
      await pool`UPDATE dgm_iterations SET tokens_used = ${updates.tokensUsed} WHERE id = ${iterationId}::uuid`;
    }
    if (updates.durationMs !== undefined) {
      await pool`UPDATE dgm_iterations SET duration_ms = ${updates.durationMs} WHERE id = ${iterationId}::uuid`;
    }
  }

  private async updateAgentMetadata(
    agentId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const pool = await getPool();
    await pool`
      UPDATE dgm_agents
      SET metadata = ${JSON.stringify(metadata)}::jsonb
      WHERE id = ${agentId}::uuid
    `;
  }

  private async persistEvaluations(agentId: string, stages: StagedEvaluation[]): Promise<void> {
    const pool = await getPool();

    for (const stage of stages) {
      for (const result of stage.results) {
        const tokensUsed = Number(result.tokensUsed || 0);
        const costUsd = (tokensUsed / 1000) * 0.001;

        await pool`
          INSERT INTO dgm_evaluations (
            agent_id,
            stage,
            benchmark,
            task_id,
            success,
            score,
            tokens_used,
            cost_usd,
            duration_ms,
            output,
            error
          )
          VALUES (
            ${agentId}::uuid,
            ${stage.stage},
            ${result.benchmark || stage.stage},
            ${result.taskId},
            ${result.success},
            ${result.score},
            ${tokensUsed},
            ${costUsd},
            ${result.durationMs || 0},
            ${result.output || null},
            ${result.error || null}
          )
        `;
      }
    }
  }

  private estimateEvaluationCost(stages: StagedEvaluation[]): number {
    return stages.reduce((sum, stage) => {
      const stageTokens = stage.totalTokensUsed || 0;
      return sum + (stageTokens / 1000) * 0.001;
    }, 0);
  }

  private buildEvaluationSummary(stages: StagedEvaluation[]): Record<string, unknown> {
    return {
      stages: stages.map((stage) => ({
        stage: stage.stage,
        taskCount: stage.taskCount,
        passCount: stage.passCount,
        failCount: stage.failCount,
        averageScore: stage.averageScore,
        passed: stage.passed,
      })),
    };
  }

  static async getRun(runId: string): Promise<DGMRun | null> {
    const pool = await getPool();

    const rows = await pool`
      SELECT
        r.*,
        COALESCE((
          SELECT MAX(a.composite_score)
          FROM dgm_agents a
          WHERE a.run_id = r.id
        ), 0) AS best_fitness
      FROM dgm_runs r
      WHERE r.id = ${runId}::uuid
      LIMIT 1
    `;

    if (rows.length === 0) return null;
    return mapRunRow(rows[0]);
  }

  static async listRuns(limit = 20): Promise<DGMRun[]> {
    const pool = await getPool();
    const rows = await pool`
      SELECT
        r.*,
        COALESCE((
          SELECT MAX(a.composite_score)
          FROM dgm_agents a
          WHERE a.run_id = r.id
        ), 0) AS best_fitness
      FROM dgm_runs r
      ORDER BY r.created_at DESC
      LIMIT ${Math.max(1, Math.min(limit, 100))}
    `;

    return rows.map((row: Record<string, unknown>) => mapRunRow(row));
  }

  static listAgents(runId: string): Promise<DGMAgent[]> {
    const archive = new ArchiveManager(runId);
    return archive.listAgents();
  }

  static async getAgent(runId: string, agentId: string): Promise<DGMAgent | null> {
    const pool = await getPool();

    const rows = await pool`
      SELECT id, parent_id, generation, codebase_path, fitness, metadata, is_valid, created_at
      FROM dgm_agents
      WHERE run_id = ${runId}::uuid
        AND id = ${agentId}::uuid
      LIMIT 1
    `;

    if (rows.length === 0) return null;

    const row = rows[0];
    return {
      id: String(row.id),
      parentId: row.parent_id ? String(row.parent_id) : null,
      generation: Number(row.generation),
      codebasePath: String(row.codebase_path),
      fitness: Number(row.fitness),
      metadata: safeJsonObject(row.metadata),
      isValid: Boolean(row.is_valid),
      createdAt: String(row.created_at),
    };
  }

  static async getRunTree(runId: string): Promise<DGMAgent[]> {
    const agents = await DGMService.listAgents(runId);
    const byParent = new Map<string | null, DGMAgent[]>();

    for (const agent of agents) {
      const key = agent.parentId || null;
      const list = byParent.get(key) || [];
      list.push(agent);
      byParent.set(key, list);
    }

    const attachChildren = (node: DGMAgent): DGMAgent => {
      const children = (byParent.get(node.id) || [])
        .sort((a, b) => b.fitness - a.fitness)
        .map(attachChildren);
      return {
        ...node,
        metadata: {
          ...node.metadata,
          children,
        },
      };
    };

    return (byParent.get(null) || [])
      .sort((a, b) => b.fitness - a.fitness)
      .map(attachChildren);
  }

  static async getRunLogs(
    runId: string,
    limit = 200,
  ): Promise<{
    iterations: Record<string, unknown>[];
    evaluations: Record<string, unknown>[];
  }> {
    const pool = await getPool();

    const iterations = await pool`
      SELECT id, run_id, parent_agent_id, child_agent_id, iteration_number,
             proposal, diff, status, error, cost_usd, tokens_used, duration_ms, created_at
      FROM dgm_iterations
      WHERE run_id = ${runId}::uuid
      ORDER BY iteration_number DESC
      LIMIT ${Math.max(1, Math.min(limit, 500))}
    `;

    const evaluations = await pool`
      SELECT e.id, e.agent_id, e.stage, e.benchmark, e.task_id, e.success,
             e.score, e.tokens_used, e.cost_usd, e.duration_ms, e.error, e.created_at
      FROM dgm_evaluations e
      JOIN dgm_agents a ON a.id = e.agent_id
      WHERE a.run_id = ${runId}::uuid
      ORDER BY e.created_at DESC
      LIMIT ${Math.max(1, Math.min(limit * 5, 2000))}
    `;

    return {
      iterations,
      evaluations,
    };
  }

  static async getRunIterations(
    runId: string,
    limit = 200,
  ): Promise<Record<string, unknown>[]> {
    const pool = await getPool();
    const rows = await pool`
      SELECT id, run_id, parent_agent_id, child_agent_id, iteration_number,
             proposal, diff, status, error, cost_usd, tokens_used, duration_ms, created_at
      FROM dgm_iterations
      WHERE run_id = ${runId}::uuid
      ORDER BY iteration_number DESC
      LIMIT ${Math.max(1, Math.min(limit, 1000))}
    `;
    return rows;
  }

  static async getBaseAgents(basePath?: string): Promise<Array<{
    id: string;
    name: string;
    path: string;
    hasEntryPoint: boolean;
  }>> {
    const rootPath = normalize(basePath || join(Deno.cwd(), "agents"));
    const out: Array<{ id: string; name: string; path: string; hasEntryPoint: boolean }> = [];
    const entries: Deno.DirEntry[] = [];
    try {
      for await (const entry of Deno.readDir(rootPath)) {
        entries.push(entry);
      }
    } catch {
      return out;
    }

    for (const entry of entries) {
      if (!entry.isDirectory) continue;
      const agentPath = normalize(join(rootPath, entry.name));

      let hasEntryPoint = false;
      try {
        for await (const child of Deno.readDir(agentPath)) {
          if (!child.isFile) continue;
          const lower = child.name.toLowerCase();
          if (lower === "agent.ts" || lower === "agent.py" || lower === "main.ts" || lower === "main.py") {
            hasEntryPoint = true;
            break;
          }
        }
      } catch {
        // ignore unreadable directories
      }

      out.push({
        id: entry.name,
        name: entry.name,
        path: agentPath,
        hasEntryPoint,
      });
    }

    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
  static async getStageProgress(runId: string): Promise<
    Array<{
      stage: string;
      total: number;
      passed: number;
      avgScore: number;
    }>
  > {
    const pool = await getPool();

    const rows = await pool`
      SELECT
        e.stage,
        COUNT(*)::bigint AS total,
        COUNT(*) FILTER (WHERE e.success = true)::bigint AS passed,
        COALESCE(AVG(e.score), 0) AS avg_score
      FROM dgm_evaluations e
      JOIN dgm_agents a ON a.id = e.agent_id
      WHERE a.run_id = ${runId}::uuid
      GROUP BY e.stage
      ORDER BY e.stage
    `;

    return rows.map((row: Record<string, unknown>) => ({
      stage: String(row.stage || "unknown"),
      total: Number(row.total || 0),
      passed: Number(row.passed || 0),
      avgScore: Number(row.avg_score || 0),
    }));
  }

  static async getRunSummary(runId: string): Promise<DGMRunSummary | null> {
    const run = await DGMService.getRun(runId);
    if (!run) return null;

    const stageProgress = await DGMService.getStageProgress(runId);
    return { run, stageProgress };
  }

  static async setRunStatus(runId: string, status: DGMRunStatus): Promise<void> {
    const pool = await getPool();
    await pool`UPDATE dgm_runs SET status = ${status} WHERE id = ${runId}::uuid`;
  }
}

