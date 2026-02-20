-- DGM Fitness Records (runtime support table)
-- Previously created in archive_manager.ts, moved here to prevent race conditions
-- and pg_type_typname_nsp_index errors during concurrent execution.

CREATE TABLE IF NOT EXISTS dgm_fitness_records (
  agent_id UUID PRIMARY KEY REFERENCES dgm_agents(id) ON DELETE CASCADE,
  task_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  novelty_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  efficiency_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  composite_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dgm_fitness_records_score
ON dgm_fitness_records (composite_score DESC);
