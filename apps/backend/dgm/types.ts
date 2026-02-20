export interface DGMAgent {
  id: string;
  parentId: string | null;
  generation: number;
  codebasePath: string;
  fitness: number;
  metadata: Record<string, unknown>;
  isValid: boolean;
  createdAt: string;
}

export interface ModificationProposal {
  summary: string;
  targetFiles: string[];
  rationale: string;
  priority: number;
  diff?: string;
  metadata?: Record<string, unknown>;
}

export interface ModificationResult {
  success: boolean;
  diff: string;
  childPath: string;
  error?: string;
  filesChanged: string[];
}

export interface EvaluationResult {
  agentId: string;
  benchmark: string;
  taskId: string;
  success: boolean;
  score: number;
  output?: string;
  error?: string;
  tokensUsed?: number;
  durationMs: number;
}

export type DGMSelectionStrategy =
  | "fitness_proportional"
  | "uniform"
  | "tournament"
  | "novelty_weighted";

export interface DGMSandboxConfig {
  timeoutMs: number;
  memoryLimitMb: number;
  networkEnabled?: boolean;
}

export interface DGMConfig {
  maxIterations: number;
  populationSize: number;
  eliteCount: number;
  mutationRate: number;
  budgetMaxDollars: number;
  sandboxConfig: DGMSandboxConfig;

  // Spec-aligned optional controls.
  model?: string;
  selfModifyModel?: string;
  temperature?: number;
  parallelWorkers?: number;
  selectionStrategy?: DGMSelectionStrategy;
  stageSizes?: number[];
  promotionThreshold?: number;
  topNForFullEval?: number;
  archiveBasePath?: string;
  maxArchiveSize?: number;
  storeDiffs?: boolean;
  storeEvalLogs?: boolean;
  maxCostUsd?: number;
  costPerEvalEstimate?: number;
}

export type DGMRunStatus =
  | "pending"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "budget_exceeded"
  | "stopped";

export interface DGMRun {
  id: string;
  status: DGMRunStatus;
  baseAgentPath: string;
  config: DGMConfig;
  totalIterations: number;
  currentIteration: number;
  bestAgentId: string | null;
  bestFitness: number;
  totalCostUsd: number;
  totalCostDollars: number;
  budgetLimitUsd?: number;
  startedAt: string | null;
  completedAt: string | null;
  createdAt?: string;
  error?: string;
}

export type EvaluationStage = "quick_filter" | "validation" | "full_benchmark";

export interface StagedEvaluation {
  agentId: string;
  stage: EvaluationStage;
  taskCount: number;
  passCount: number;
  failCount: number;
  averageScore: number;
  passed: boolean;
  totalTokensUsed: number;
  totalDurationMs: number;
  results: EvaluationResult[];
}

export interface FitnessRecord {
  agentId: string;
  taskScore: number;
  noveltyScore: number;
  efficiencyScore: number;
  compositeScore: number;
  computedAt: string;
}

export interface CostTracker {
  runId: string;
  totalTokensUsed: number;
  totalDurationMs: number;
  estimatedCostDollars: number;
  budgetRemainingDollars: number;
  iterationCosts: IterationCost[];
}

export interface IterationCost {
  iteration: number;
  tokensUsed: number;
  durationMs: number;
  costDollars: number;
}

export interface ValidationGate {
  stage: EvaluationStage;
  minScore: number;
  minPassRate: number;
  maxDurationMs: number;
}

export interface ArchiveEntry {
  agent: DGMAgent;
  fitnessRecord: FitnessRecord;
  parentLineage: string[];
  addedAt: string;
}

export interface SandboxResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
}
