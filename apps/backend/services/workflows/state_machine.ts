/**
 * Workflow State Machine - Manages workflow execution states and transitions.
 *
 * Valid states: pending, running, pending_approval, completed, failed, cancelled.
 * Enforces valid transitions and prevents illegal state changes.
 */

export type WorkflowState =
  | "pending"
  | "running"
  | "pending_approval"
  | "completed"
  | "failed"
  | "cancelled";

export interface StateTransition {
  from: WorkflowState;
  to: WorkflowState;
  trigger: string;
  timestamp: number;
  metadata?: Record<string, unknown>;
}

/**
 * Valid state transitions map.
 * Each key is a source state, and its value is the set of states it can transition to.
 */
const VALID_TRANSITIONS: Record<WorkflowState, WorkflowState[]> = {
  pending: ["running", "cancelled"],
  running: ["pending_approval", "completed", "failed", "cancelled"],
  pending_approval: ["running", "completed", "failed", "cancelled"],
  completed: [], // Terminal state
  failed: ["pending"], // Can retry from failed
  cancelled: [], // Terminal state
};

export class WorkflowStateMachine {
  private currentState: WorkflowState;
  private history: StateTransition[];
  readonly executionId: string;

  constructor(executionId: string, initialState: WorkflowState = "pending") {
    this.executionId = executionId;
    this.currentState = initialState;
    this.history = [];
    console.log(
      `[WorkflowStateMachine] Created for execution ${executionId}, initial state: ${initialState}`,
    );
  }

  /**
   * Get the current state.
   */
  getState(): WorkflowState {
    return this.currentState;
  }

  /**
   * Get the full transition history.
   */
  getHistory(): ReadonlyArray<StateTransition> {
    return this.history;
  }

  /**
   * Check if a transition to the target state is valid.
   */
  canTransitionTo(targetState: WorkflowState): boolean {
    return VALID_TRANSITIONS[this.currentState].includes(targetState);
  }

  /**
   * Get all valid transitions from the current state.
   */
  getValidTransitions(): WorkflowState[] {
    return [...VALID_TRANSITIONS[this.currentState]];
  }

  /**
   * Transition to a new state. Throws if the transition is invalid.
   */
  transition(
    targetState: WorkflowState,
    trigger: string,
    metadata?: Record<string, unknown>,
  ): void {
    if (!this.canTransitionTo(targetState)) {
      throw new Error(
        `[WorkflowStateMachine] Invalid transition: ${this.currentState} -> ${targetState}. ` +
        `Valid targets: ${VALID_TRANSITIONS[this.currentState].join(", ") || "none (terminal state)"}`,
      );
    }

    const transition: StateTransition = {
      from: this.currentState,
      to: targetState,
      trigger,
      timestamp: Date.now(),
      metadata,
    };

    console.log(
      `[WorkflowStateMachine] ${this.executionId}: ${this.currentState} -> ${targetState} (${trigger})`,
    );

    this.history.push(transition);
    this.currentState = targetState;
  }

  /**
   * Check if the workflow is in a terminal state.
   */
  isTerminal(): boolean {
    return VALID_TRANSITIONS[this.currentState].length === 0;
  }

  /**
   * Check if the workflow is currently active (running or pending approval).
   */
  isActive(): boolean {
    return this.currentState === "running" || this.currentState === "pending_approval";
  }

  /**
   * Serialize the state machine for persistence.
   */
  serialize(): Record<string, unknown> {
    return {
      executionId: this.executionId,
      currentState: this.currentState,
      history: this.history,
    };
  }

  /**
   * Restore a state machine from serialized data.
   */
  static deserialize(data: Record<string, unknown>): WorkflowStateMachine {
    const sm = new WorkflowStateMachine(
      data.executionId as string,
      data.currentState as WorkflowState,
    );
    sm.history = (data.history as StateTransition[]) || [];
    return sm;
  }
}
