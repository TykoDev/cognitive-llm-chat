-- DGM (Darwin Godel Machine) tables for self-improving agents
-- Tracks evolution runs, agent variants, iterations, and evaluations

-- DGM evolution runs
CREATE TABLE IF NOT EXISTS dgm_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  config JSONB NOT NULL, -- DGMConfig serialized
  status TEXT NOT NULL DEFAULT 'pending', -- pending, running, completed, failed, budget_exceeded
  base_agent_path TEXT NOT NULL,
  best_agent_id UUID, -- updated as evolution progresses
  total_iterations INTEGER NOT NULL DEFAULT 0,
  total_cost_usd FLOAT NOT NULL DEFAULT 0,
  budget_limit_usd FLOAT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- DGM agent variants (archive)
CREATE TABLE IF NOT EXISTS dgm_agents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES dgm_runs(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES dgm_agents(id) ON DELETE SET NULL,
  generation INTEGER NOT NULL DEFAULT 0,
  codebase_path TEXT NOT NULL,
  fitness FLOAT NOT NULL DEFAULT 0,
  novelty_score FLOAT NOT NULL DEFAULT 0,
  efficiency_score FLOAT NOT NULL DEFAULT 0,
  composite_score FLOAT NOT NULL DEFAULT 0, -- weighted combination
  is_valid BOOLEAN NOT NULL DEFAULT true,
  validation_errors JSONB DEFAULT '[]',
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dgm_agents_run ON dgm_agents(run_id);
CREATE INDEX IF NOT EXISTS idx_dgm_agents_parent ON dgm_agents(parent_id);
CREATE INDEX IF NOT EXISTS idx_dgm_agents_fitness ON dgm_agents(run_id, composite_score DESC);
CREATE INDEX IF NOT EXISTS idx_dgm_agents_generation ON dgm_agents(run_id, generation);

-- DGM iterations (modification attempts)
CREATE TABLE IF NOT EXISTS dgm_iterations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES dgm_runs(id) ON DELETE CASCADE,
  parent_agent_id UUID NOT NULL REFERENCES dgm_agents(id) ON DELETE CASCADE,
  child_agent_id UUID REFERENCES dgm_agents(id) ON DELETE SET NULL,
  iteration_number INTEGER NOT NULL,
  proposal JSONB NOT NULL, -- ModificationProposal serialized
  diff TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- pending, applied, failed, rejected
  error TEXT,
  cost_usd FLOAT NOT NULL DEFAULT 0,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dgm_iterations_run ON dgm_iterations(run_id, iteration_number);

-- DGM evaluations (benchmark results per agent)
CREATE TABLE IF NOT EXISTS dgm_evaluations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES dgm_agents(id) ON DELETE CASCADE,
  stage TEXT NOT NULL, -- quick_filter (10), validation (50), full_benchmark (200)
  benchmark TEXT NOT NULL,
  task_id TEXT NOT NULL,
  success BOOLEAN NOT NULL DEFAULT false,
  score FLOAT NOT NULL DEFAULT 0,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  cost_usd FLOAT NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  output TEXT,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dgm_evaluations_agent ON dgm_evaluations(agent_id);
CREATE INDEX IF NOT EXISTS idx_dgm_evaluations_stage ON dgm_evaluations(agent_id, stage);
