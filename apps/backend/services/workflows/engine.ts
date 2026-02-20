/**
 * Workflow Engine - DAG-based workflow execution engine.
 *
 * Executes workflow definitions as directed acyclic graphs (DAGs),
 * managing step ordering, input/output threading, approval gates,
 * and state persistence via PostgreSQL.
 */

import { getPool } from "../postgres.ts";
import { AgentRegistry } from "../agents/agent_registry.ts";
import type { AgentTask, AgentContext, AgentResult } from "../agents/base_agent.ts";
import { WorkflowStateMachine, type WorkflowState } from "./state_machine.ts";
import {
  type WorkflowDefinition,
  type WorkflowNode,
  getWorkflowDefinition,
} from "./definitions.ts";
import { ApprovalQueue } from "./approval_queue.ts";

export interface WorkflowExecutionContext {
  workflowId: string;
  input: Record<string, unknown>;
  userId?: string;
  threadId?: string;
}

export interface StepResult {
  nodeId: string;
  output: string;
  tokensUsed: number;
  durationMs: number;
  status: "completed" | "failed" | "pending_approval";
  error?: string;
}

export interface WorkflowExecutionResult {
  executionId: string;
  workflowId: string;
  status: WorkflowState;
  stepResults: Map<string, StepResult>;
  finalOutput: string;
  totalTokensUsed: number;
  totalDurationMs: number;
}

export class WorkflowEngine {
  private executions: Map<string, WorkflowStateMachine> = new Map();
  private stepResults: Map<string, Map<string, StepResult>> = new Map();
  private approvalQueue: ApprovalQueue;
  private pausedExecutions: Map<string, {
    definition: WorkflowDefinition;
    context: WorkflowExecutionContext;
    pendingNodeId: string;
  }> = new Map();

  constructor() {
    this.approvalQueue = new ApprovalQueue();
    console.log("[WorkflowEngine] Initialized");
  }

  /**
   * Execute a workflow by its definition ID.
   */
  async execute(
    workflowId: string,
    context: WorkflowExecutionContext,
  ): Promise<WorkflowExecutionResult> {
    const definition = getWorkflowDefinition(workflowId);
    if (!definition) {
      throw new Error(`[WorkflowEngine] Workflow definition not found: ${workflowId}`);
    }

    const executionId = crypto.randomUUID();
    console.log(
      `[WorkflowEngine] Starting execution ${executionId} of workflow "${definition.name}"`,
    );

    const stateMachine = new WorkflowStateMachine(executionId);
    this.executions.set(executionId, stateMachine);
    this.stepResults.set(executionId, new Map());

    const startTime = performance.now();
    let totalTokensUsed = 0;

    // Transition to running
    stateMachine.transition("running", "workflow_started");

    // Persist execution start
    await this.persistExecution(executionId, workflowId, "running", context);

    // Compute execution order using topological sort
    const executionOrder = this.topologicalSort(definition);
    console.log(
      `[WorkflowEngine] Execution order: ${executionOrder.map((n) => n.id).join(" -> ")}`,
    );

    let finalOutput = "";

    for (const node of executionOrder) {
      console.log(`[WorkflowEngine] Executing step: ${node.name} (${node.id})`);

      // Check if approval is required before this step
      if (node.requiresApproval) {
        console.log(
          `[WorkflowEngine] Step ${node.id} requires approval, pausing execution`,
        );

        stateMachine.transition("pending_approval", `approval_required_${node.id}`);
        await this.persistExecution(executionId, workflowId, "pending_approval", context);

        // Request approval
        const currentResults = this.stepResults.get(executionId)!;
        const approvalData: Record<string, unknown> = {
          workflowId,
          executionId,
          stepId: node.id,
          stepName: node.name,
          agentName: node.agentName,
          userId: context.userId,
          previousResults: Object.fromEntries(
            Array.from(currentResults.entries()).map(([k, v]) => [k, v.output.substring(0, 500)]),
          ),
        };

        const approvalId = await this.approvalQueue.requestApproval(
          executionId,
          node.id,
          approvalData,
        );

        // Store paused state for later resumption
        this.pausedExecutions.set(executionId, {
          definition,
          context,
          pendingNodeId: node.id,
        });

        // For now, auto-resume (in production, this would wait for human approval)
        console.log(`[WorkflowEngine] Approval ${approvalId} created. Auto-resuming for development.`);
        stateMachine.transition("running", `approval_granted_${node.id}`);
        await this.persistExecution(executionId, workflowId, "running", context);
      }

      // Resolve the input template with outputs from previous steps
      const resolvedInput = this.resolveTemplate(
        node.inputTemplate,
        context.input,
        this.stepResults.get(executionId)!,
      );

      // Execute the step with retry logic
      const stepResult = await this.executeStepWithRetry(
        node,
        resolvedInput,
        context,
        executionId,
      );

      // Store step result
      this.stepResults.get(executionId)!.set(node.id, stepResult);
      totalTokensUsed += stepResult.tokensUsed;
      finalOutput = stepResult.output;

      // Persist step result
      await this.persistStepResult(executionId, node.id, stepResult);

      if (stepResult.status === "failed") {
        console.error(`[WorkflowEngine] Step ${node.id} failed: ${stepResult.error}`);
        stateMachine.transition("failed", `step_failed_${node.id}`);
        await this.persistExecution(executionId, workflowId, "failed", context);

        return {
          executionId,
          workflowId,
          status: "failed",
          stepResults: this.stepResults.get(executionId)!,
          finalOutput: stepResult.error || "Workflow step failed",
          totalTokensUsed,
          totalDurationMs: performance.now() - startTime,
        };
      }
    }

    // Mark as completed
    stateMachine.transition("completed", "all_steps_completed");
    await this.persistExecution(executionId, workflowId, "completed", context);

    const totalDurationMs = performance.now() - startTime;
    console.log(
      `[WorkflowEngine] Execution ${executionId} completed in ${totalDurationMs.toFixed(0)}ms`,
    );

    return {
      executionId,
      workflowId,
      status: "completed",
      stepResults: this.stepResults.get(executionId)!,
      finalOutput,
      totalTokensUsed,
      totalDurationMs,
    };
  }

  /**
   * Pause a running workflow execution.
   */
  async pause(executionId: string): Promise<boolean> {
    const stateMachine = this.executions.get(executionId);
    if (!stateMachine) {
      console.warn(`[WorkflowEngine] Execution ${executionId} not found`);
      return false;
    }

    if (stateMachine.canTransitionTo("pending_approval")) {
      stateMachine.transition("pending_approval", "manual_pause");
      await this.persistExecutionState(executionId, "pending_approval");
      console.log(`[WorkflowEngine] Execution ${executionId} paused`);
      return true;
    }

    console.warn(`[WorkflowEngine] Cannot pause execution ${executionId} in state ${stateMachine.getState()}`);
    return false;
  }

  /**
   * Resume a paused workflow execution.
   */
  async resume(executionId: string): Promise<boolean> {
    const stateMachine = this.executions.get(executionId);
    if (!stateMachine) {
      console.warn(`[WorkflowEngine] Execution ${executionId} not found`);
      return false;
    }

    if (stateMachine.canTransitionTo("running")) {
      stateMachine.transition("running", "manual_resume");
      await this.persistExecutionState(executionId, "running");
      console.log(`[WorkflowEngine] Execution ${executionId} resumed`);
      return true;
    }

    console.warn(`[WorkflowEngine] Cannot resume execution ${executionId} in state ${stateMachine.getState()}`);
    return false;
  }

  /**
   * Process an approval decision for a workflow step.
   */
  async approve(approvalId: string, approved: boolean, comment?: string): Promise<boolean> {
    const result = await this.approvalQueue.decide(approvalId, approved, comment);
    if (!result) {
      console.warn(`[WorkflowEngine] Approval ${approvalId} not found`);
      return false;
    }

    console.log(
      `[WorkflowEngine] Approval ${approvalId} ${approved ? "approved" : "rejected"}`,
    );

    // If approved, resume the execution
    if (approved) {
      await this.resume(result.executionId);
    } else {
      // If rejected, fail the execution
      const stateMachine = this.executions.get(result.executionId);
      if (stateMachine && stateMachine.canTransitionTo("failed")) {
        stateMachine.transition("failed", `approval_rejected_${result.stepId}`);
        await this.persistExecutionState(result.executionId, "failed");
      }
    }

    return true;
  }

  /**
   * Execute a single workflow step with retry logic.
   */
  private async executeStepWithRetry(
    node: WorkflowNode,
    input: string,
    context: WorkflowExecutionContext,
    executionId: string,
  ): Promise<StepResult> {
    const maxAttempts = node.retry.maxAttempts;
    let lastError = "";

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const registry = AgentRegistry.getInstance();
        const agent = registry.get(node.agentName);

        if (!agent) {
          return {
            nodeId: node.id,
            output: "",
            tokensUsed: 0,
            durationMs: 0,
            status: "failed",
            error: `Agent "${node.agentName}" not found in registry`,
          };
        }

        const agentTask: AgentTask = {
          id: `${executionId}_${node.id}_attempt_${attempt}`,
          description: node.name,
          input,
          metadata: {
            workflowId: context.workflowId,
            executionId,
            nodeId: node.id,
            attempt,
          },
        };

        const agentContext: AgentContext = {
          threadId: context.threadId,
          userId: context.userId,
          parentAgentName: "workflow_engine",
        };

        // Execute with timeout
        const result = await this.executeWithTimeout(
          () => agent.execute(agentTask, agentContext),
          node.timeoutMs,
        );

        return {
          nodeId: node.id,
          output: result.content,
          tokensUsed: result.tokensUsed,
          durationMs: result.durationMs,
          status: "completed",
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        console.warn(
          `[WorkflowEngine] Step ${node.id} attempt ${attempt}/${maxAttempts} failed: ${lastError}`,
        );

        if (attempt < maxAttempts && node.retry.delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, node.retry.delayMs));
        }
      }
    }

    return {
      nodeId: node.id,
      output: "",
      tokensUsed: 0,
      durationMs: 0,
      status: "failed",
      error: `All ${maxAttempts} attempts failed. Last error: ${lastError}`,
    };
  }

  /**
   * Execute a function with a timeout.
   */
  private async executeWithTimeout<T>(
    fn: () => Promise<T>,
    timeoutMs: number,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Execution timed out after ${timeoutMs}ms`)),
        timeoutMs,
      );

      fn()
        .then((result) => {
          clearTimeout(timer);
          resolve(result);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  /**
   * Resolve input template variables with actual values.
   * Supports {{input.field}} for workflow inputs and {{nodeId.output}} for step outputs.
   */
  private resolveTemplate(
    template: string,
    inputs: Record<string, unknown>,
    stepResults: Map<string, StepResult>,
  ): string {
    return template.replace(/\{\{(\w+)\.(\w+)\}\}/g, (_match, namespace, field) => {
      if (namespace === "input") {
        return String(inputs[field] || `[missing input: ${field}]`);
      }

      // Reference to a previous step's output
      const stepResult = stepResults.get(namespace);
      if (stepResult && field === "output") {
        return stepResult.output;
      }

      return `[unresolved: ${namespace}.${field}]`;
    });
  }

  /**
   * Topological sort of workflow nodes based on edges.
   */
  private topologicalSort(definition: WorkflowDefinition): WorkflowNode[] {
    const nodeMap = new Map(definition.nodes.map((n) => [n.id, n]));
    const inDegree = new Map<string, number>();
    const adjacency = new Map<string, string[]>();

    // Initialize
    for (const node of definition.nodes) {
      inDegree.set(node.id, 0);
      adjacency.set(node.id, []);
    }

    // Build graph
    for (const edge of definition.edges) {
      adjacency.get(edge.from)!.push(edge.to);
      inDegree.set(edge.to, (inDegree.get(edge.to) || 0) + 1);
    }

    // Kahn's algorithm
    const queue: string[] = [];
    for (const [nodeId, degree] of inDegree) {
      if (degree === 0) queue.push(nodeId);
    }

    const sorted: WorkflowNode[] = [];
    while (queue.length > 0) {
      const nodeId = queue.shift()!;
      sorted.push(nodeMap.get(nodeId)!);

      for (const neighbor of adjacency.get(nodeId) || []) {
        const newDegree = (inDegree.get(neighbor) || 0) - 1;
        inDegree.set(neighbor, newDegree);
        if (newDegree === 0) queue.push(neighbor);
      }
    }

    if (sorted.length !== definition.nodes.length) {
      throw new Error("[WorkflowEngine] Cycle detected in workflow DAG");
    }

    return sorted;
  }

  /**
   * Persist workflow execution state to PostgreSQL.
   */
  private async persistExecution(
    executionId: string,
    workflowId: string,
    status: string,
    context: WorkflowExecutionContext,
  ): Promise<void> {
    try {
      const pool = await getPool();
      await pool`
        INSERT INTO workflow_executions (id, workflow_id, status, user_id, input, created_at, updated_at)
        VALUES (${executionId}, ${workflowId}, ${status}, ${context.userId || null}, ${JSON.stringify(context.input)}, NOW(), NOW())
        ON CONFLICT (id) DO UPDATE SET status = ${status}, updated_at = NOW()
      `;
    } catch (err) {
      console.warn(
        `[WorkflowEngine] Failed to persist execution state: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Persist execution state update only.
   */
  private async persistExecutionState(executionId: string, status: string): Promise<void> {
    try {
      const pool = await getPool();
      await pool`
        UPDATE workflow_executions SET status = ${status}, updated_at = NOW()
        WHERE id = ${executionId}
      `;
    } catch (err) {
      console.warn(
        `[WorkflowEngine] Failed to update execution state: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Persist a step result to PostgreSQL.
   */
  private async persistStepResult(
    executionId: string,
    nodeId: string,
    result: StepResult,
  ): Promise<void> {
    try {
      const pool = await getPool();
      await pool`
        INSERT INTO workflow_step_results (id, execution_id, node_id, output, tokens_used, duration_ms, status, error, created_at)
        VALUES (${crypto.randomUUID()}, ${executionId}, ${nodeId}, ${result.output}, ${result.tokensUsed}, ${result.durationMs}, ${result.status}, ${result.error || null}, NOW())
      `;
    } catch (err) {
      console.warn(
        `[WorkflowEngine] Failed to persist step result: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
