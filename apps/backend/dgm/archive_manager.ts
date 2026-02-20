import { getPool } from "../services/postgres.ts";
import type { DGMAgent, FitnessRecord } from "./types.ts";

/**
 * Agent archive manager with PostgreSQL persistence.
 * Manages the population of agents, supporting fitness-proportional
 * parent selection with novelty bonuses and full lineage tracking.
 */
export class ArchiveManager {
  private runId: string;
  private selectionStrategy: "fitness_proportional" | "uniform" | "tournament" | "novelty_weighted";

  constructor(
    runId: string,
    selectionStrategy: "fitness_proportional" | "uniform" | "tournament" | "novelty_weighted" =
      "fitness_proportional",
  ) {
    this.runId = runId;
    this.selectionStrategy = selectionStrategy;
  }

  /**
   * Initialize runtime-only support tables.
   * @deprecated logic moved to 007_dgm_fitness.sql migration
   */
  initialize(): Promise<void> {
    // No-op: handled by migrations to prevent race conditions
    return Promise.resolve();
  }

  /**
   * Add an agent and its fitness record to the archive.
   */
  async addToArchive(agent: DGMAgent, fitnessRecord: FitnessRecord): Promise<void> {
    const pool = await getPool();

    await pool`
      INSERT INTO dgm_agents (
        id,
        run_id,
        parent_id,
        generation,
        codebase_path,
        fitness,
        novelty_score,
        efficiency_score,
        composite_score,
        is_valid,
        validation_errors,
        metadata,
        created_at
      )
      VALUES (
        ${agent.id}::uuid,
        ${this.runId}::uuid,
        ${agent.parentId ? `${agent.parentId}` : null}::uuid,
        ${agent.generation},
        ${agent.codebasePath},
        ${fitnessRecord.compositeScore},
        ${fitnessRecord.noveltyScore},
        ${fitnessRecord.efficiencyScore},
        ${fitnessRecord.compositeScore},
        ${agent.isValid},
        '[]'::jsonb,
        ${JSON.stringify(agent.metadata)}::jsonb,
        ${agent.createdAt}
      )
      ON CONFLICT (id) DO UPDATE SET
        fitness = EXCLUDED.fitness,
        novelty_score = EXCLUDED.novelty_score,
        efficiency_score = EXCLUDED.efficiency_score,
        composite_score = EXCLUDED.composite_score,
        metadata = EXCLUDED.metadata,
        is_valid = EXCLUDED.is_valid
    `;

    await pool`
      INSERT INTO dgm_fitness_records (agent_id, task_score, novelty_score, efficiency_score, composite_score, computed_at)
      VALUES (
        ${fitnessRecord.agentId}::uuid,
        ${fitnessRecord.taskScore},
        ${fitnessRecord.noveltyScore},
        ${fitnessRecord.efficiencyScore},
        ${fitnessRecord.compositeScore},
        ${fitnessRecord.computedAt}
      )
      ON CONFLICT (agent_id) DO UPDATE SET
        task_score = EXCLUDED.task_score,
        novelty_score = EXCLUDED.novelty_score,
        efficiency_score = EXCLUDED.efficiency_score,
        composite_score = EXCLUDED.composite_score,
        computed_at = EXCLUDED.computed_at
    `;
  }

  /**
   * Select a parent agent using fitness-proportional selection
   * with a novelty bonus.
   */
  async selectParent(): Promise<DGMAgent | null> {
    const pool = await getPool();

    const rows = await pool`
      SELECT
        a.id, a.parent_id, a.generation, a.codebase_path,
        a.fitness, a.metadata, a.is_valid, a.created_at,
        COALESCE(f.novelty_score, 0) AS novelty_score
      FROM dgm_agents a
      LEFT JOIN dgm_fitness_records f ON a.id = f.agent_id
      WHERE a.run_id = ${this.runId}::uuid
        AND a.is_valid = true
      ORDER BY a.fitness DESC
    `;

    if (rows.length === 0) return null;

    if (this.selectionStrategy === "uniform") {
      const picked = rows[Math.floor(Math.random() * rows.length)];
      return this.rowToAgent(picked);
    }

    if (this.selectionStrategy === "tournament") {
      const tournamentSize = Math.min(3, rows.length);
      const sample: Record<string, unknown>[] = [];
      for (let i = 0; i < tournamentSize; i++) {
        sample.push(rows[Math.floor(Math.random() * rows.length)]);
      }
      sample.sort((a, b) => Number(b.fitness || 0) - Number(a.fitness || 0));
      return this.rowToAgent(sample[0]);
    }

    const weights = rows.map((row: Record<string, unknown>) => {
      const fitness = Number(row.fitness) || 0;
      const novelty = Number(row.novelty_score) || 0;
      if (this.selectionStrategy === "novelty_weighted") {
        return Math.max(fitness * 0.6 + novelty * 0.8, 0.01);
      }
      return Math.max(fitness + novelty * 0.5, 0.01);
    });

    const totalWeight = weights.reduce((sum: number, w: number) => sum + w, 0);
    let rand = Math.random() * totalWeight;

    for (let i = 0; i < rows.length; i++) {
      rand -= weights[i];
      if (rand <= 0) {
        return this.rowToAgent(rows[i]);
      }
    }

    return this.rowToAgent(rows[0]);
  }

  /**
   * Get the full lineage of an agent (all ancestors back to generation 0).
   */
  async getLineage(agentId: string): Promise<DGMAgent[]> {
    const pool = await getPool();
    const lineage: DGMAgent[] = [];
    let currentId: string | null = agentId;

    while (currentId) {
      const rows = await pool`
        SELECT id, parent_id, generation, codebase_path,
               fitness, metadata, is_valid, created_at
        FROM dgm_agents
        WHERE id = ${currentId}::uuid
      `;

      if (rows.length === 0) break;

      const agent = this.rowToAgent(rows[0]);
      lineage.unshift(agent);
      currentId = agent.parentId;
    }

    return lineage;
  }

  /**
   * Get the best agent in the current run.
   */
  async getBestAgent(): Promise<DGMAgent | null> {
    const pool = await getPool();

    const rows = await pool`
      SELECT id, parent_id, generation, codebase_path,
             fitness, metadata, is_valid, created_at
      FROM dgm_agents
      WHERE run_id = ${this.runId}::uuid AND is_valid = true
      ORDER BY composite_score DESC NULLS LAST, fitness DESC
      LIMIT 1
    `;

    if (rows.length === 0) return null;
    return this.rowToAgent(rows[0]);
  }

  /**
   * List all agents in the current run.
   */
  async listAgents(): Promise<DGMAgent[]> {
    const pool = await getPool();

    const rows = await pool`
      SELECT id, parent_id, generation, codebase_path,
             fitness, metadata, is_valid, created_at
      FROM dgm_agents
      WHERE run_id = ${this.runId}::uuid
      ORDER BY generation ASC, composite_score DESC NULLS LAST, fitness DESC
    `;

    return rows.map((row: Record<string, unknown>) => this.rowToAgent(row));
  }

  private rowToAgent(row: Record<string, unknown>): DGMAgent {
    return {
      id: String(row.id),
      parentId: row.parent_id ? String(row.parent_id) : null,
      generation: Number(row.generation),
      codebasePath: String(row.codebase_path),
      fitness: Number(row.fitness),
      metadata: typeof row.metadata === "object" && row.metadata !== null
        ? row.metadata as Record<string, unknown>
        : {},
      isValid: Boolean(row.is_valid),
      createdAt: String(row.created_at),
    };
  }
}
