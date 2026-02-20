-- Multi-Agent Framework tables: workflows, executions, approvals, agent sessions
-- Supports GroupChat, Magnetic-One orchestration, and HITL workflows

-- Workflow definitions (DAG-based)
CREATE TABLE IF NOT EXISTS workflow_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  description TEXT,
  nodes JSONB NOT NULL DEFAULT '[]', -- DAG nodes with agent assignments
  edges JSONB NOT NULL DEFAULT '[]', -- DAG edges with conditions
  orchestration_type TEXT NOT NULL DEFAULT 'group_chat', -- group_chat, magnetic_one
  config JSONB DEFAULT '{}', -- orchestration-specific config
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(name, version)
);

CREATE INDEX IF NOT EXISTS idx_workflow_defs_name ON workflow_definitions(name);

-- Workflow executions (running instances)
CREATE TABLE IF NOT EXISTS workflow_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID NOT NULL REFERENCES workflow_definitions(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending, running, pending_approval, completed, failed, cancelled
  current_node TEXT, -- current position in DAG
  context JSONB NOT NULL DEFAULT '{}', -- shared execution context
  input JSONB, -- initial input data
  output JSONB, -- final output data
  error TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workflow_exec_workflow ON workflow_executions(workflow_id);
CREATE INDEX IF NOT EXISTS idx_workflow_exec_user ON workflow_executions(user_id);
CREATE INDEX IF NOT EXISTS idx_workflow_exec_status ON workflow_executions(status);

-- Workflow approval queue (HITL)
CREATE TABLE IF NOT EXISTS workflow_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id UUID NOT NULL REFERENCES workflow_executions(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL, -- which workflow step requires approval
  status TEXT NOT NULL DEFAULT 'pending', -- pending, approved, rejected
  data JSONB NOT NULL DEFAULT '{}', -- what needs to be approved
  approver_id UUID REFERENCES users(id) ON DELETE SET NULL,
  comment TEXT,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_approvals_execution ON workflow_approvals(execution_id);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON workflow_approvals(status);
CREATE INDEX IF NOT EXISTS idx_approvals_approver ON workflow_approvals(approver_id) WHERE status = 'pending';

-- Agent sessions (multi-agent conversation tracking)
CREATE TABLE IF NOT EXISTS agent_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  execution_id UUID REFERENCES workflow_executions(id) ON DELETE SET NULL,
  orchestration_type TEXT NOT NULL, -- group_chat, magnetic_one
  agents JSONB NOT NULL DEFAULT '[]', -- list of participating agent names
  status TEXT NOT NULL DEFAULT 'active', -- active, completed, error
  config JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_agent_sessions_user ON agent_sessions(user_id);

-- Session turns (individual agent messages within a session)
CREATE TABLE IF NOT EXISTS session_turns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  agent_name TEXT NOT NULL,
  role TEXT NOT NULL, -- coordinator, agent, tool, user
  content TEXT NOT NULL,
  tool_calls JSONB,
  tool_results JSONB,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_session_turns_session ON session_turns(session_id, created_at);
