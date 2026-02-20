/**
 * Approval Queue - Human-in-the-loop approval management.
 *
 * Manages approval requests for workflow steps that require human review.
 * Uses PostgreSQL for persistence of approval records.
 */

import { getPool } from "../postgres.ts";

export interface ApprovalRequest {
  id: string;
  executionId: string;
  stepId: string;
  workflowId: string;
  userId?: string;
  data: Record<string, unknown>;
  status: "pending" | "approved" | "rejected";
  comment?: string;
  decidedBy?: string;
  createdAt: number;
  decidedAt?: number;
}

export class ApprovalQueue {
  /**
   * Create a new approval request for a workflow step.
   */
  async requestApproval(
    executionId: string,
    stepId: string,
    data: Record<string, unknown>,
  ): Promise<string> {
    const id = crypto.randomUUID();
    const workflowId = (data.workflowId as string) || "";
    const userId = (data.userId as string) || "";

    console.log(
      `[ApprovalQueue] Requesting approval: ${id} for execution ${executionId}, step ${stepId}`,
    );

    try {
      const pool = await getPool();
      await pool`
        INSERT INTO workflow_approvals (id, execution_id, step_id, workflow_id, user_id, data, status, created_at)
        VALUES (
          ${id},
          ${executionId},
          ${stepId},
          ${workflowId},
          ${userId},
          ${JSON.stringify(data)},
          'pending',
          NOW()
        )
      `;
    } catch (err) {
      // If PostgreSQL is not available, store in memory as fallback
      console.warn(
        `[ApprovalQueue] PostgreSQL unavailable, storing approval in memory: ${err instanceof Error ? err.message : String(err)}`,
      );
      this.inMemoryStore.set(id, {
        id,
        executionId,
        stepId,
        workflowId,
        userId,
        data,
        status: "pending",
        createdAt: Date.now(),
      });
    }

    return id;
  }

  /**
   * Get all pending approvals for a user.
   */
  async getPendingApprovals(userId: string): Promise<ApprovalRequest[]> {
    console.log(`[ApprovalQueue] Fetching pending approvals for user ${userId}`);

    try {
      const pool = await getPool();
      const rows = await pool`
        SELECT id, execution_id, step_id, workflow_id, user_id, data, status, comment, decided_by, created_at, decided_at
        FROM workflow_approvals
        WHERE status = 'pending'
        AND (user_id = ${userId} OR user_id = '' OR user_id IS NULL)
        ORDER BY created_at ASC
      `;

      return rows.map(this.mapRow);
    } catch {
      // Fallback to in-memory store
      return Array.from(this.inMemoryStore.values()).filter(
        (a) => a.status === "pending" && (!a.userId || a.userId === userId),
      );
    }
  }

  /**
   * Decide on an approval request (approve or reject).
   */
  async decide(
    approvalId: string,
    approved: boolean,
    comment?: string,
    decidedBy?: string,
  ): Promise<ApprovalRequest | null> {
    const status = approved ? "approved" : "rejected";
    console.log(`[ApprovalQueue] Decision on ${approvalId}: ${status}`);

    try {
      const pool = await getPool();
      const rows = await pool`
        UPDATE workflow_approvals
        SET status = ${status},
            comment = ${comment || null},
            decided_by = ${decidedBy || null},
            decided_at = NOW()
        WHERE id = ${approvalId}
        RETURNING id, execution_id, step_id, workflow_id, user_id, data, status, comment, decided_by, created_at, decided_at
      `;

      if (rows.length === 0) return null;
      return this.mapRow(rows[0]);
    } catch {
      // Fallback to in-memory
      const approval = this.inMemoryStore.get(approvalId);
      if (!approval) return null;

      approval.status = status;
      approval.comment = comment;
      approval.decidedBy = decidedBy;
      approval.decidedAt = Date.now();

      return approval;
    }
  }

  /**
   * Get a specific approval request by ID.
   */
  async getApproval(approvalId: string): Promise<ApprovalRequest | null> {
    try {
      const pool = await getPool();
      const rows = await pool`
        SELECT id, execution_id, step_id, workflow_id, user_id, data, status, comment, decided_by, created_at, decided_at
        FROM workflow_approvals
        WHERE id = ${approvalId}
      `;

      if (rows.length === 0) return null;
      return this.mapRow(rows[0]);
    } catch {
      return this.inMemoryStore.get(approvalId) || null;
    }
  }

  /**
   * Get all approvals for a specific workflow execution.
   */
  async getExecutionApprovals(executionId: string): Promise<ApprovalRequest[]> {
    try {
      const pool = await getPool();
      const rows = await pool`
        SELECT id, execution_id, step_id, workflow_id, user_id, data, status, comment, decided_by, created_at, decided_at
        FROM workflow_approvals
        WHERE execution_id = ${executionId}
        ORDER BY created_at ASC
      `;

      return rows.map(this.mapRow);
    } catch {
      return Array.from(this.inMemoryStore.values()).filter(
        (a) => a.executionId === executionId,
      );
    }
  }

  // In-memory fallback store when PostgreSQL is unavailable
  private inMemoryStore: Map<string, ApprovalRequest> = new Map();

  // deno-lint-ignore no-explicit-any
  private mapRow(row: any): ApprovalRequest {
    return {
      id: row.id,
      executionId: row.execution_id,
      stepId: row.step_id,
      workflowId: row.workflow_id,
      userId: row.user_id,
      data: typeof row.data === "string" ? JSON.parse(row.data) : row.data,
      status: row.status,
      comment: row.comment,
      decidedBy: row.decided_by,
      createdAt: row.created_at instanceof Date ? row.created_at.getTime() : row.created_at,
      decidedAt: row.decided_at instanceof Date ? row.decided_at.getTime() : row.decided_at,
    };
  }
}
