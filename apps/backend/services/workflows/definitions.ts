/**
 * Workflow Definitions - Built-in workflow DAG definitions.
 *
 * Each workflow is defined as a directed acyclic graph (DAG) with nodes
 * representing steps and edges representing dependencies between steps.
 */

export interface WorkflowNode {
  id: string;
  name: string;
  agentName: string;
  /** Input template - can reference outputs from previous nodes using {{nodeId.output}} */
  inputTemplate: string;
  /** Whether this node requires human approval before execution */
  requiresApproval: boolean;
  /** Timeout for this node in milliseconds */
  timeoutMs: number;
  /** Retry configuration */
  retry: {
    maxAttempts: number;
    delayMs: number;
  };
}

export interface WorkflowEdge {
  from: string;
  to: string;
  /** Optional condition expression for conditional edges */
  condition?: string;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  version: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  /** Input parameters required to start the workflow */
  inputSchema: Record<string, unknown>;
}

/**
 * TaskCreation workflow - Simple task creation and execution.
 *
 * Flow: Architect designs -> Executor implements -> Reviewer validates
 */
export const TaskCreationWorkflow: WorkflowDefinition = {
  id: "task_creation",
  name: "Task Creation",
  description: "Create, implement, and validate a task from requirements",
  version: "1.0.0",
  inputSchema: {
    type: "object",
    properties: {
      requirements: { type: "string", description: "Task requirements" },
    },
    required: ["requirements"],
  },
  nodes: [
    {
      id: "design",
      name: "Design Solution",
      agentName: "architect",
      inputTemplate: "Design a solution for: {{input.requirements}}",
      requiresApproval: false,
      timeoutMs: 60_000,
      retry: { maxAttempts: 2, delayMs: 1000 },
    },
    {
      id: "implement",
      name: "Implement Solution",
      agentName: "executor",
      inputTemplate: "Implement the following design:\n\n{{design.output}}",
      requiresApproval: false,
      timeoutMs: 120_000,
      retry: { maxAttempts: 2, delayMs: 2000 },
    },
    {
      id: "review",
      name: "Review Implementation",
      agentName: "reviewer",
      inputTemplate: "Review the following implementation:\n\n{{implement.output}}",
      requiresApproval: true,
      timeoutMs: 60_000,
      retry: { maxAttempts: 1, delayMs: 0 },
    },
  ],
  edges: [
    { from: "design", to: "implement" },
    { from: "implement", to: "review" },
  ],
};

/**
 * TaskEvaluation workflow - Evaluate and analyze a completed task.
 *
 * Flow: Analyst evaluates -> Reviewer validates
 */
export const TaskEvaluationWorkflow: WorkflowDefinition = {
  id: "task_evaluation",
  name: "Task Evaluation",
  description: "Evaluate and analyze a completed task for quality and outcomes",
  version: "1.0.0",
  inputSchema: {
    type: "object",
    properties: {
      taskOutput: { type: "string", description: "The task output to evaluate" },
      criteria: { type: "string", description: "Evaluation criteria" },
    },
    required: ["taskOutput"],
  },
  nodes: [
    {
      id: "analyze",
      name: "Analyze Output",
      agentName: "analyst",
      inputTemplate:
        "Analyze the following task output:\n\n{{input.taskOutput}}\n\n" +
        "Evaluation criteria: {{input.criteria}}",
      requiresApproval: false,
      timeoutMs: 60_000,
      retry: { maxAttempts: 2, delayMs: 1000 },
    },
    {
      id: "validate",
      name: "Validate Analysis",
      agentName: "reviewer",
      inputTemplate: "Review the following analysis:\n\n{{analyze.output}}",
      requiresApproval: true,
      timeoutMs: 60_000,
      retry: { maxAttempts: 1, delayMs: 0 },
    },
  ],
  edges: [
    { from: "analyze", to: "validate" },
  ],
};

/**
 * ContextAwareTaskCreation workflow - Research-driven task creation.
 *
 * Flow: Research gathers context -> Architect designs -> Executor implements
 *       -> Analyst evaluates -> Reviewer validates
 */
export const ContextAwareTaskCreationWorkflow: WorkflowDefinition = {
  id: "context_aware_task_creation",
  name: "Context-Aware Task Creation",
  description:
    "Research-driven task creation with context gathering, design, implementation, and evaluation",
  version: "1.0.0",
  inputSchema: {
    type: "object",
    properties: {
      requirements: { type: "string", description: "Task requirements" },
      context: { type: "string", description: "Additional context or domain information" },
    },
    required: ["requirements"],
  },
  nodes: [
    {
      id: "research",
      name: "Gather Context",
      agentName: "research",
      inputTemplate:
        "Research the following topic to gather context:\n\n{{input.requirements}}\n\n" +
        "Additional context: {{input.context}}",
      requiresApproval: false,
      timeoutMs: 120_000,
      retry: { maxAttempts: 2, delayMs: 2000 },
    },
    {
      id: "design",
      name: "Design Solution",
      agentName: "architect",
      inputTemplate:
        "Design a solution based on the following research and requirements:\n\n" +
        "Research findings:\n{{research.output}}\n\n" +
        "Requirements:\n{{input.requirements}}",
      requiresApproval: true,
      timeoutMs: 60_000,
      retry: { maxAttempts: 2, delayMs: 1000 },
    },
    {
      id: "implement",
      name: "Implement Solution",
      agentName: "executor",
      inputTemplate:
        "Implement the following design:\n\n{{design.output}}",
      requiresApproval: false,
      timeoutMs: 120_000,
      retry: { maxAttempts: 3, delayMs: 2000 },
    },
    {
      id: "evaluate",
      name: "Evaluate Implementation",
      agentName: "analyst",
      inputTemplate:
        "Evaluate the following implementation against requirements:\n\n" +
        "Implementation:\n{{implement.output}}\n\n" +
        "Original requirements:\n{{input.requirements}}",
      requiresApproval: false,
      timeoutMs: 60_000,
      retry: { maxAttempts: 2, delayMs: 1000 },
    },
    {
      id: "final_review",
      name: "Final Review",
      agentName: "reviewer",
      inputTemplate:
        "Perform a final review of the complete pipeline output:\n\n" +
        "Evaluation:\n{{evaluate.output}}\n\n" +
        "Implementation:\n{{implement.output}}",
      requiresApproval: true,
      timeoutMs: 60_000,
      retry: { maxAttempts: 1, delayMs: 0 },
    },
  ],
  edges: [
    { from: "research", to: "design" },
    { from: "design", to: "implement" },
    { from: "implement", to: "evaluate" },
    { from: "evaluate", to: "final_review" },
  ],
};

/**
 * Registry of all built-in workflow definitions.
 */
export const WORKFLOW_DEFINITIONS: Record<string, WorkflowDefinition> = {
  [TaskCreationWorkflow.id]: TaskCreationWorkflow,
  [TaskEvaluationWorkflow.id]: TaskEvaluationWorkflow,
  [ContextAwareTaskCreationWorkflow.id]: ContextAwareTaskCreationWorkflow,
};

/**
 * Get a workflow definition by ID.
 */
export function getWorkflowDefinition(id: string): WorkflowDefinition | undefined {
  return WORKFLOW_DEFINITIONS[id];
}

/**
 * List all available workflow definitions.
 */
export function listWorkflowDefinitions(): WorkflowDefinition[] {
  return Object.values(WORKFLOW_DEFINITIONS);
}
