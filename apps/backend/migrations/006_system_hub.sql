-- System Hub migration: configurable agents + workflow events for monitoring

-- Config-driven agent definitions (user-created and managed from UI)
CREATE TABLE IF NOT EXISTS agent_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  system_prompt TEXT NOT NULL DEFAULT '',
  default_model TEXT,
  tools JSONB NOT NULL DEFAULT '[]',
  orchestration_roles JSONB NOT NULL DEFAULT '[]',
  capabilities JSONB NOT NULL DEFAULT '[]',
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_builtin BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_definitions_active
  ON agent_definitions(is_active);

CREATE INDEX IF NOT EXISTS idx_agent_definitions_builtin
  ON agent_definitions(is_builtin);

-- Workflow execution event timeline (node-level traces for monitor UI)
CREATE TABLE IF NOT EXISTS workflow_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id UUID NOT NULL REFERENCES workflow_executions(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  node_id TEXT,
  payload JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workflow_events_execution
  ON workflow_events(execution_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_workflow_events_type
  ON workflow_events(event_type, created_at DESC);
