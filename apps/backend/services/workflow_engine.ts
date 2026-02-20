/**
 * Workflow Engine Service
 *
 * Manages workflow definition CRUD and execution lifecycle using PostgreSQL.
 * Includes DAG execution, approval pause/resume, and event timeline persistence.
 */

import { getPool } from "./postgres.ts";
import { agentHost } from "./agent_host.ts";

// deno-lint-ignore no-explicit-any
type Sql = any;

type JsonRecord = Record<string, unknown>;

interface WorkflowNode {
  id: string;
  type?: string;
  label?: string;
  name?: string;
  config?: JsonRecord;
  [key: string]: unknown;
}

interface WorkflowEdge {
  from?: string;
  to?: string;
  source?: string;
  target?: string;
  [key: string]: unknown;
}

interface WorkflowExecutionRow {
  id: string;
  workflow_id: string;
  workflow_name: string;
  status: string;
  current_node: string | null;
  context: unknown;
  input: unknown;
  output: unknown;
  error: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  nodes: unknown;
  edges: unknown;
  ui_layout: unknown;
}

/** Result of starting a workflow execution */
export interface WorkflowExecution {
  id: string;
  workflowId: string;
  status: string;
  currentNode: string | null;
  input: Record<string, unknown>;
  createdAt: string;
}

/** Approval info for display */
export interface ApprovalInfo {
  id: string;
  stepId: string;
  status: string;
  data: Record<string, unknown>;
  comment: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface WorkflowEventInfo {
  id: string;
  executionId: string;
  eventType: string;
  nodeId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

/** Full execution status with optional output/error */
export interface ExecutionStatus {
  id: string;
  workflowId: string;
  workflowName: string;
  status: string;
  currentNode: string | null;
  context: Record<string, unknown>;
  input: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  approvals: ApprovalInfo[];
  events: WorkflowEventInfo[];
  nodes: unknown[];
  edges: unknown[];
  uiLayout: Record<string, unknown>;
}

/** Result of handling an approval */
export interface ApprovalResult {
  id: string;
  status: string;
  executionId: string;
}

const runningExecutions = new Set<string>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function asArray<T = unknown>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function isUuid(value: string | undefined): boolean {
  if (!value) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    .test(value);
}

function normalizeNodeType(type: string | undefined):
  | "start"
  | "task"
  | "agent"
  | "decision"
  | "approval"
  | "end" {
  const normalized = (type || "task").toLowerCase();
  if (normalized === "start") return "start";
  if (normalized === "end") return "end";
  if (normalized === "approval") return "approval";
  if (normalized === "agent") return "agent";
  if (normalized === "decision") return "decision";
  return "task";
}

function getEdgeFrom(edge: WorkflowEdge): string | null {
  if (typeof edge.from === "string") return edge.from;
  if (typeof edge.source === "string") return edge.source;
  return null;
}

function getEdgeTo(edge: WorkflowEdge): string | null {
  if (typeof edge.to === "string") return edge.to;
  if (typeof edge.target === "string") return edge.target;
  return null;
}

function topologicalSort(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowNode[] {
  const nodeById = new Map<string, WorkflowNode>();
  const indegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const node of nodes) {
    nodeById.set(node.id, node);
    indegree.set(node.id, 0);
    adjacency.set(node.id, []);
  }

  for (const edge of edges) {
    const from = getEdgeFrom(edge);
    const to = getEdgeTo(edge);
    if (!from || !to) continue;
    if (!nodeById.has(from) || !nodeById.has(to)) continue;

    adjacency.get(from)?.push(to);
    indegree.set(to, (indegree.get(to) || 0) + 1);
  }

  const queue: string[] = [];
  for (const [nodeId, degree] of indegree.entries()) {
    if (degree === 0) queue.push(nodeId);
  }

  const ordered: WorkflowNode[] = [];
  while (queue.length > 0) {
    const nodeId = queue.shift();
    if (!nodeId) continue;

    const node = nodeById.get(nodeId);
    if (node) ordered.push(node);

    for (const neighbor of adjacency.get(nodeId) || []) {
      const next = (indegree.get(neighbor) || 1) - 1;
      indegree.set(neighbor, next);
      if (next === 0) queue.push(neighbor);
    }
  }

  if (ordered.length !== nodes.length) {
    return [...nodes];
  }

  return ordered;
}

function resolveTemplate(
  template: string,
  input: Record<string, unknown>,
  context: Record<string, unknown>,
  nodeOutputs: Record<string, unknown>,
  previousOutput: string,
): string {
  return template.replace(/\{\{\s*([^}]+)\s*\}\}/g, (_m, exprRaw) => {
    const expr = String(exprRaw).trim();

    if (expr === "prev") {
      return previousOutput;
    }

    if (expr.startsWith("input.")) {
      const key = expr.slice(6);
      const value = input[key];
      return value == null ? "" : String(value);
    }

    if (expr.startsWith("context.")) {
      const key = expr.slice(8);
      const value = context[key];
      return value == null ? "" : String(value);
    }

    if (expr.startsWith("nodes.")) {
      const key = expr.slice(6);
      const value = nodeOutputs[key];
      if (isRecord(value) && typeof value.output === "string") {
        return value.output;
      }
      return value == null ? "" : String(value);
    }

    const direct = context[expr] ?? input[expr];
    return direct == null ? "" : String(direct);
  });
}

async function ensureWorkflowEventsTable(sql: Sql): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS workflow_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      execution_id UUID NOT NULL REFERENCES workflow_executions(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      node_id TEXT,
      payload JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_workflow_events_execution
      ON workflow_events(execution_id, created_at DESC)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_workflow_events_type
      ON workflow_events(event_type, created_at DESC)
  `;
}

async function ensureWorkflowTables(sql: Sql): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email TEXT UNIQUE NOT NULL,
      name TEXT,
      avatar_url TEXT,
      provider TEXT NOT NULL,
      role TEXT DEFAULT 'user',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_login_at TIMESTAMPTZ
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS workflow_definitions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      description TEXT,
      nodes JSONB NOT NULL DEFAULT '[]',
      edges JSONB NOT NULL DEFAULT '[]',
      orchestration_type TEXT NOT NULL DEFAULT 'group_chat',
      config JSONB DEFAULT '{}',
      ui_layout JSONB DEFAULT '{}',
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(name, version)
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_workflow_defs_name ON workflow_definitions(name)
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS workflow_executions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      workflow_id UUID NOT NULL REFERENCES workflow_definitions(id) ON DELETE CASCADE,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      current_node TEXT,
      context JSONB NOT NULL DEFAULT '{}',
      input JSONB,
      output JSONB,
      error TEXT,
      started_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_workflow_exec_workflow ON workflow_executions(workflow_id)
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_workflow_exec_user ON workflow_executions(user_id)
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_workflow_exec_status ON workflow_executions(status)
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS workflow_approvals (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      execution_id UUID NOT NULL REFERENCES workflow_executions(id) ON DELETE CASCADE,
      step_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      data JSONB NOT NULL DEFAULT '{}',
      approver_id UUID REFERENCES users(id) ON DELETE SET NULL,
      comment TEXT,
      decided_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_approvals_execution ON workflow_approvals(execution_id)
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_approvals_status ON workflow_approvals(status)
  `;

  await ensureWorkflowEventsTable(sql);
}

async function appendWorkflowEvent(
  sql: Sql,
  executionId: string,
  eventType: string,
  nodeId: string | null,
  payload: Record<string, unknown> = {},
): Promise<void> {
  await ensureWorkflowEventsTable(sql);
  await sql`
    INSERT INTO workflow_events (execution_id, event_type, node_id, payload)
    VALUES (
      ${executionId}::uuid,
      ${eventType},
      ${nodeId},
      ${JSON.stringify(payload)}::jsonb
    )
  `;
}

async function executeNode(
  node: WorkflowNode,
  workflowId: string,
  executionId: string,
  inputPrompt: string,
  userId?: string,
): Promise<{ output: string; raw: unknown }> {
  const config = asRecord(node.config);

  const agentName = typeof config.agentName === "string"
    ? config.agentName
    : typeof config.agent === "string"
    ? config.agent
    : "analyst";

  const modeRaw = typeof config.orchestration === "string"
    ? config.orchestration
    : "single";

  const orchestration: "single" | "group_chat" | "magnetic_one" =
    modeRaw === "group_chat" || modeRaw === "magnetic_one"
      ? modeRaw
      : "single";

  const agents = Array.isArray(config.agents)
    ? config.agents.filter((a): a is string => typeof a === "string")
    : undefined;

  const orchestrationConfig = isRecord(config.orchestrationConfig)
    ? config.orchestrationConfig
    : undefined;

  const response = await agentHost.executeAgent({
    agentType: agentName,
    prompt: inputPrompt,
    context: {
      workflowId,
      executionId,
      nodeId: node.id,
      userId,
    },
    orchestration,
    agents,
    orchestrationConfig,
  });

  if (!response.success) {
    throw new Error(response.error || `Node ${node.id} failed`);
  }

  const raw = response.result;
  let output = "";

  if (typeof raw === "string") {
    output = raw;
  } else if (isRecord(raw) && typeof raw.content === "string") {
    output = raw.content;
  } else {
    output = JSON.stringify(raw);
  }

  return { output, raw };
}

async function queueWorkflowRunner(executionId: string): Promise<void> {
  if (runningExecutions.has(executionId)) return;
  runningExecutions.add(executionId);

  queueMicrotask(() => {
    runWorkflowExecution(executionId)
      .catch((error) => {
        console.error(
          `[WorkflowEngine] Execution ${executionId} failed during background run:`,
          error,
        );
      })
      .finally(() => {
        runningExecutions.delete(executionId);
      });
  });
}

async function runWorkflowExecution(executionId: string): Promise<void> {
  const sql = await getPool();

  const rows: WorkflowExecutionRow[] = await sql`
    SELECT
      e.id,
      e.workflow_id,
      d.name AS workflow_name,
      e.status,
      e.current_node,
      e.context,
      e.input,
      e.output,
      e.error,
      e.started_at,
      e.completed_at,
      e.created_at,
      d.nodes,
      d.edges,
      d.ui_layout
    FROM workflow_executions e
    JOIN workflow_definitions d ON d.id = e.workflow_id
    WHERE e.id = ${executionId}::uuid
    LIMIT 1
  `;

  const row = rows[0];
  if (!row) return;
  if (row.status !== "running") return;

  const workflowId = String(row.workflow_id);
  const workflowName = String(row.workflow_name || "workflow");

  const nodes = asArray<WorkflowNode>(row.nodes).filter((n) => n && typeof n.id === "string");
  const edges = asArray<WorkflowEdge>(row.edges);

  const orderedNodes = topologicalSort(nodes, edges);
  const currentNode = typeof row.current_node === "string" ? row.current_node : null;

  let startIndex = 0;
  if (currentNode) {
    const idx = orderedNodes.findIndex((n) => n.id === currentNode);
    if (idx >= 0) startIndex = idx + 1;
  }

  let context = asRecord(row.context);
  const input = asRecord(row.input);
  const existingNodeOutputs = asRecord(context.nodeOutputs);
  const nodeOutputs: Record<string, unknown> = { ...existingNodeOutputs };
  let previousOutput = typeof context.lastOutput === "string" ? context.lastOutput : "";

  try {
    for (let i = startIndex; i < orderedNodes.length; i++) {
      const node = orderedNodes[i];
      const nodeType = normalizeNodeType(node.type);

      await sql`
        UPDATE workflow_executions
        SET current_node = ${node.id}
        WHERE id = ${executionId}::uuid
      `;

      await appendWorkflowEvent(sql, executionId, "node_entered", node.id, {
        workflowId,
        workflowName,
        nodeType,
        nodeLabel: node.label || node.name || node.id,
        index: i,
      });

      if (nodeType === "start") {
        const output = "Workflow started";
        nodeOutputs[node.id] = {
          output,
          nodeType,
          completedAt: new Date().toISOString(),
        };
        previousOutput = output;

        context = {
          ...context,
          nodeOutputs,
          lastNode: node.id,
          lastOutput: previousOutput,
        };

        await sql`
          UPDATE workflow_executions
          SET context = ${JSON.stringify(context)}::jsonb
          WHERE id = ${executionId}::uuid
        `;

        await appendWorkflowEvent(sql, executionId, "node_completed", node.id, {
          output,
        });

        continue;
      }

      if (nodeType === "approval") {
        const approvalRows: Array<{ id: string }> = await sql`
          SELECT id
          FROM workflow_approvals
          WHERE execution_id = ${executionId}::uuid
            AND step_id = ${node.id}
            AND status = 'pending'
          ORDER BY created_at DESC
          LIMIT 1
        `;

        let approvalId: string;
        if (approvalRows.length > 0) {
          approvalId = approvalRows[0].id;
        } else {
          const inserted: Array<{ id: string }> = await sql`
            INSERT INTO workflow_approvals (execution_id, step_id, status, data)
            VALUES (
              ${executionId}::uuid,
              ${node.id},
              'pending',
              ${JSON.stringify({
            workflowId,
            workflowName,
            nodeId: node.id,
            nodeLabel: node.label || node.name || node.id,
            contextPreview: {
              lastOutput: previousOutput.slice(0, 800),
            },
          })}::jsonb
            )
            RETURNING id
          `;
          approvalId = inserted[0].id;
        }

        context = {
          ...context,
          nodeOutputs,
          lastNode: node.id,
          pausedAt: new Date().toISOString(),
          pauseReason: "approval_required",
          approvalId,
        };

        await sql`
          UPDATE workflow_executions
          SET
            status = 'pending_approval',
            current_node = ${node.id},
            context = ${JSON.stringify(context)}::jsonb
          WHERE id = ${executionId}::uuid
        `;

        await appendWorkflowEvent(sql, executionId, "approval_required", node.id, {
          approvalId,
          stepId: node.id,
          title: node.label || node.name || "Approval Required",
        });

        return;
      }

      if (nodeType === "end") {
        nodeOutputs[node.id] = {
          output: previousOutput,
          nodeType,
          completedAt: new Date().toISOString(),
        };

        await appendWorkflowEvent(sql, executionId, "node_completed", node.id, {
          outputPreview: previousOutput.slice(0, 400),
        });
        continue;
      }

      const config = asRecord(node.config);
      const promptTemplate = typeof config.promptTemplate === "string"
        ? config.promptTemplate
        : typeof config.prompt === "string"
        ? config.prompt
        : `${node.label || node.name || node.id}\n\nInput: {{prev}}`;

      const resolvedPrompt = resolveTemplate(
        promptTemplate,
        input,
        context,
        nodeOutputs,
        previousOutput,
      );

      const workflowUserId =
        typeof context.userId === "string" ? context.userId : undefined;

      const { output, raw } = await executeNode(
        node,
        workflowId,
        executionId,
        resolvedPrompt,
        workflowUserId,
      );

      previousOutput = output;
      nodeOutputs[node.id] = {
        output,
        raw,
        nodeType,
        completedAt: new Date().toISOString(),
      };

      context = {
        ...context,
        nodeOutputs,
        lastNode: node.id,
        lastOutput: previousOutput,
      };

      await sql`
        UPDATE workflow_executions
        SET context = ${JSON.stringify(context)}::jsonb
        WHERE id = ${executionId}::uuid
      `;

      await appendWorkflowEvent(sql, executionId, "node_completed", node.id, {
        outputPreview: output.slice(0, 400),
      });
    }

    const finalOutput = {
      finalOutput: previousOutput,
      nodeOutputs,
      completedAt: new Date().toISOString(),
    };

    await sql`
      UPDATE workflow_executions
      SET
        status = 'completed',
        current_node = NULL,
        context = ${JSON.stringify(context)}::jsonb,
        output = ${JSON.stringify(finalOutput)}::jsonb,
        error = NULL,
        completed_at = NOW()
      WHERE id = ${executionId}::uuid
    `;

    await appendWorkflowEvent(sql, executionId, "workflow_completed", null, {
      workflowId,
      workflowName,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    await sql`
      UPDATE workflow_executions
      SET
        status = 'failed',
        error = ${message},
        completed_at = NOW()
      WHERE id = ${executionId}::uuid
    `;

    await appendWorkflowEvent(sql, executionId, "workflow_failed", null, {
      workflowId,
      workflowName,
      error: message,
    });
  }
}

/**
 * Get all workflow definitions.
 */
export async function listWorkflows(): Promise<unknown[]> {
  const sql = await getPool();
  await ensureWorkflowTables(sql);
  return await sql`
    SELECT
      id,
      name,
      description,
      nodes,
      edges,
      ui_layout as "uiLayout",
      orchestration_type as "orchestrationType",
      config,
      is_active as "isActive",
      created_at as "createdAt",
      updated_at as "updatedAt"
    FROM workflow_definitions
    ORDER BY updated_at DESC
  `;
}

export async function getWorkflowDefinitionById(id: string): Promise<unknown | null> {
  const sql = await getPool();
  await ensureWorkflowTables(sql);
  const rows = await sql`
    SELECT
      id,
      name,
      description,
      nodes,
      edges,
      ui_layout as "uiLayout",
      orchestration_type as "orchestrationType",
      config,
      is_active as "isActive",
      created_at as "createdAt",
      updated_at as "updatedAt"
    FROM workflow_definitions
    WHERE id = ${id}::uuid
    LIMIT 1
  `;

  return rows.length > 0 ? rows[0] : null;
}

/**
 * Create a new workflow definition.
 */
export async function createWorkflow(
  def: {
    name: string;
    description?: string;
    nodes: unknown[];
    edges: unknown[];
    uiLayout?: unknown;
    orchestrationType?: string;
    config?: Record<string, unknown>;
  },
 ): Promise<unknown> {
  const sql = await getPool();
  await ensureWorkflowTables(sql);
  const [workflow] = await sql`
    INSERT INTO workflow_definitions (
      name,
      description,
      nodes,
      edges,
      ui_layout,
      orchestration_type,
      config
    ) VALUES (
      ${def.name},
      ${def.description || null},
      ${JSON.stringify(def.nodes)}::jsonb,
      ${JSON.stringify(def.edges)}::jsonb,
      ${JSON.stringify(def.uiLayout || {})}::jsonb,
      ${def.orchestrationType || "group_chat"},
      ${JSON.stringify(def.config || {})}::jsonb
    )
    RETURNING
      id,
      name,
      description,
      nodes,
      edges,
      ui_layout as "uiLayout",
      orchestration_type as "orchestrationType",
      config,
      is_active as "isActive",
      created_at as "createdAt",
      updated_at as "updatedAt"
  `;

  return workflow;
}

/**
 * Update a workflow definition.
 */
export async function updateWorkflow(
  id: string,
  def: {
    name?: string;
    description?: string;
    nodes?: unknown[];
    edges?: unknown[];
    uiLayout?: unknown;
    isActive?: boolean;
    orchestrationType?: string;
    config?: Record<string, unknown>;
  },
 ): Promise<unknown> {
  const sql = await getPool();
  await ensureWorkflowTables(sql);

  const name = typeof def.name === "string" ? def.name : null;
  const description = typeof def.description === "string" ? def.description : null;
  const nodes = Array.isArray(def.nodes) ? JSON.stringify(def.nodes) : null;
  const edges = Array.isArray(def.edges) ? JSON.stringify(def.edges) : null;
  const uiLayout = def.uiLayout != null ? JSON.stringify(def.uiLayout) : null;
  const isActive = typeof def.isActive === "boolean" ? def.isActive : null;
  const orchestrationType = typeof def.orchestrationType === "string"
    ? def.orchestrationType
    : null;
  const config = def.config && typeof def.config === "object"
    ? JSON.stringify(def.config)
    : null;

  const [workflow] = await sql`
    UPDATE workflow_definitions
    SET
      name = COALESCE(${name}, name),
      description = COALESCE(${description}, description),
      nodes = COALESCE(${nodes}::jsonb, nodes),
      edges = COALESCE(${edges}::jsonb, edges),
      ui_layout = COALESCE(${uiLayout}::jsonb, ui_layout),
      is_active = COALESCE(${isActive}, is_active),
      orchestration_type = COALESCE(${orchestrationType}, orchestration_type),
      config = COALESCE(${config}::jsonb, config),
      updated_at = NOW()
    WHERE id = ${id}::uuid
    RETURNING
      id,
      name,
      description,
      nodes,
      edges,
      ui_layout as "uiLayout",
      orchestration_type as "orchestrationType",
      config,
      is_active as "isActive",
      created_at as "createdAt",
      updated_at as "updatedAt"
  `;

  return workflow;
}

/**
 * Delete a workflow definition.
 */
export async function deleteWorkflow(id: string): Promise<void> {
  const sql = await getPool();
  await ensureWorkflowTables(sql);
  await sql`DELETE FROM workflow_definitions WHERE id = ${id}::uuid`;
}

/**
 * Start a new workflow execution and run it in the background.
 */
export async function startWorkflowExecution(
  workflowId: string,
  input: Record<string, unknown> = {},
  userId?: string,
 ): Promise<WorkflowExecution> {
  const sql = await getPool();
  await ensureWorkflowTables(sql);

  const rows: Array<{ id: string; nodes: unknown }> = await sql`
    SELECT id, nodes
    FROM workflow_definitions
    WHERE id = ${workflowId}::uuid AND is_active = true
    LIMIT 1
  `;

  const workflow = rows[0];
  if (!workflow) {
    throw new Error(`Workflow definition not found or inactive: ${workflowId}`);
  }

  const nodes = asArray<WorkflowNode>(workflow.nodes).filter((n) => n && typeof n.id === "string");
  const firstNode = nodes.length > 0 ? nodes[0].id : null;

  const safeUserId = isUuid(userId) ? userId : null;

  const executionRows: WorkflowExecution[] = await sql`
    INSERT INTO workflow_executions (
      workflow_id,
      user_id,
      status,
      current_node,
      context,
      input,
      started_at
    ) VALUES (
      ${workflowId}::uuid,
      ${safeUserId ? sql`${safeUserId}::uuid` : sql`NULL`},
      'running',
      NULL,
      ${JSON.stringify({
    userId,
    nodeOutputs: {},
    startedAt: new Date().toISOString(),
  })}::jsonb,
      ${JSON.stringify(input)}::jsonb,
      NOW()
    )
    RETURNING
      id,
      workflow_id as "workflowId",
      status,
      current_node as "currentNode",
      input,
      created_at as "createdAt"
  `;

  const execution = executionRows[0];

  await appendWorkflowEvent(sql, execution.id, "workflow_started", firstNode, {
    workflowId,
    input,
  });

  await queueWorkflowRunner(execution.id);

  console.log(
    `[WorkflowEngine] Started execution ${execution.id} for workflow ${workflowId}`,
  );

  return execution;
}

/**
 * Get workflow execution timeline events.
 */
export async function listWorkflowExecutionEvents(
  executionId: string,
 ): Promise<WorkflowEventInfo[]> {
  const sql = await getPool();
  await ensureWorkflowTables(sql);

  const rows = await sql`
    SELECT
      id,
      execution_id as "executionId",
      event_type as "eventType",
      node_id as "nodeId",
      payload,
      created_at as "createdAt"
    FROM workflow_events
    WHERE execution_id = ${executionId}::uuid
    ORDER BY created_at ASC
  `;

  return rows.map((row: Record<string, unknown>) => ({
    id: String(row.id),
    executionId: String(row.executionId),
    eventType: String(row.eventType),
    nodeId: row.nodeId ? String(row.nodeId) : null,
    payload: asRecord(row.payload),
    createdAt: String(row.createdAt),
  }));
}

/**
 * Get the status of a workflow execution including approvals and events.
 */
export async function getWorkflowExecutionStatus(
  executionId: string,
 ): Promise<ExecutionStatus | null> {
  const sql = await getPool();
  await ensureWorkflowTables(sql);

  const rows: WorkflowExecutionRow[] = await sql`
    SELECT
      e.id,
      e.workflow_id,
      d.name AS workflow_name,
      e.status,
      e.current_node,
      e.context,
      e.input,
      e.output,
      e.error,
      e.started_at,
      e.completed_at,
      e.created_at,
      d.nodes,
      d.edges,
      d.ui_layout
    FROM workflow_executions e
    JOIN workflow_definitions d ON d.id = e.workflow_id
    WHERE e.id = ${executionId}::uuid
    LIMIT 1
  `;

  const execution = rows[0];
  if (!execution) return null;

  const approvals: ApprovalInfo[] = await sql`
    SELECT
      id,
      step_id as "stepId",
      status,
      data,
      comment,
      created_at as "createdAt",
      decided_at as "decidedAt"
    FROM workflow_approvals
    WHERE execution_id = ${executionId}::uuid
    ORDER BY created_at DESC
  `;

  const events = await listWorkflowExecutionEvents(executionId);

  return {
    id: String(execution.id),
    workflowId: String(execution.workflow_id),
    workflowName: String(execution.workflow_name),
    status: String(execution.status),
    currentNode: execution.current_node ? String(execution.current_node) : null,
    context: asRecord(execution.context),
    input: isRecord(execution.input) ? execution.input : null,
    output: isRecord(execution.output) ? execution.output : null,
    error: execution.error ? String(execution.error) : null,
    startedAt: execution.started_at ? String(execution.started_at) : null,
    completedAt: execution.completed_at ? String(execution.completed_at) : null,
    createdAt: String(execution.created_at),
    approvals,
    events,
    nodes: asArray(execution.nodes),
    edges: asArray(execution.edges),
    uiLayout: asRecord(execution.ui_layout),
  };
}

/**
 * Handle a workflow approval decision and resume/reject execution.
 */
export async function handleWorkflowApproval(
  approvalId: string,
  approved: boolean,
  approverId?: string,
  comment?: string,
 ): Promise<ApprovalResult> {
  const sql = await getPool();
  await ensureWorkflowTables(sql);

  const newStatus = approved ? "approved" : "rejected";
  const safeApproverId = isUuid(approverId) ? approverId : null;

  const rows: Array<{ id: string; execution_id: string; status: string; step_id: string }> =
    await sql`
      UPDATE workflow_approvals
      SET
        status = ${newStatus},
        approver_id = ${safeApproverId ? sql`${safeApproverId}::uuid` : sql`NULL`},
        comment = ${comment || null},
        decided_at = NOW()
      WHERE id = ${approvalId}::uuid AND status = 'pending'
      RETURNING id, execution_id, status, step_id
    `;

  const result = rows[0];

  if (!result) {
    throw new Error(
      `Approval not found or already decided: ${approvalId}`,
    );
  }

  await appendWorkflowEvent(sql, result.execution_id, "approval_resolved", result.step_id, {
    approvalId: result.id,
    approved,
    comment: comment || null,
  });

  if (approved) {
    await sql`
      UPDATE workflow_executions
      SET
        status = 'running',
        error = NULL
      WHERE id = ${result.execution_id}::uuid
        AND status = 'pending_approval'
    `;

    await queueWorkflowRunner(result.execution_id);
  } else {
    await sql`
      UPDATE workflow_executions
      SET
        status = 'failed',
        error = ${"Approval rejected" + (comment ? `: ${comment}` : "")},
        completed_at = NOW()
      WHERE id = ${result.execution_id}::uuid
        AND status = 'pending_approval'
    `;

    await appendWorkflowEvent(sql, result.execution_id, "workflow_failed", null, {
      reason: "approval_rejected",
      approvalId: result.id,
    });
  }

  return {
    id: result.id,
    status: newStatus,
    executionId: result.execution_id,
  };
}






