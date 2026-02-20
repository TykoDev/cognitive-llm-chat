import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnDestroy,
  signal,
} from "@angular/core";
import { CommonModule, Location } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { Router } from "@angular/router";
import {
  AgentDefinitionPayload,
  AgentsCatalogPayload,
  LlmService,
  WorkflowDefinitionPayload,
  WorkflowEventResponse,
  WorkflowStatusResponse,
} from "../../services/llm.service";
import {
  registerWebMCPTools,
  type WebMCPToolDescriptor,
} from "../../services/webmcp-hook";

type NodeType = "start" | "task" | "agent" | "decision" | "approval" | "end";

interface WorkflowNode {
  id: string;
  type: NodeType;
  x: number;
  y: number;
  label: string;
  config: Record<string, unknown>;
}

interface WorkflowConnection {
  id: string;
  source: string;
  target: string;
  condition?: string;
}

interface WorkflowTemplate {
  id: string;
  label: string;
  description: string;
  build: () => Partial<WorkflowDefinitionPayload>;
}

interface WorkflowNodeDraft {
  id?: string;
  type?: string;
  label?: string;
  name?: string;
  x?: number;
  y?: number;
  config?: Record<string, unknown>;
}

interface WorkflowEdgeDraft {
  id?: string;
  source?: string;
  target?: string;
  from?: string;
  to?: string;
  condition?: string;
}

interface WorkflowValidationResult {
  errors: string[];
  warnings: string[];
}

interface WorkflowApprovalView {
  id: string;
  stepId: string;
  status: string;
}

@Component({
  selector: "app-workflows-editor",
  standalone: true,
  imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex h-screen w-full bg-[--bg-secondary] text-[--text-primary] overflow-hidden">
      <div class="w-72 bg-[--sidebar-bg] border-r border-[--border-color] flex flex-col z-10">
        <div class="p-4 border-b border-[--border-color]">
          <h2 class="font-bold text-lg">Workflow Editor</h2>
          <p class="text-xs text-[--text-tertiary] mt-1">Workflow toolbox and presets</p>
        </div>

        <div class="p-4 space-y-4 overflow-y-auto">
          <div class="space-y-2">
            <div class="text-xs font-semibold text-[--text-tertiary] uppercase tracking-wider">Nodes</div>
            @for (item of toolbox; track item.type) {
              <div draggable="true" (dragstart)="onDragStart($event, item.type)" class="flex items-center gap-3 p-3 bg-[--card-bg] rounded-lg border border-[--border-color] cursor-grab hover:border-[--accent-color] transition-colors">
                <div class="w-8 h-8 rounded-lg flex items-center justify-center border" [class]="item.className">
                  <i [class]="item.icon"></i>
                </div>
                <span class="text-sm font-medium">{{ item.label }}</span>
              </div>
            }
          </div>

          <div class="space-y-2">
            <div class="text-xs font-semibold text-[--text-tertiary] uppercase tracking-wider">Templates</div>
            @for (template of workflowTemplates; track template.id) {
              <button (click)="applyWorkflowTemplate(template.id)" class="w-full text-left px-3 py-2 rounded border border-[--border-color] hover:border-[--accent-color] bg-[--card-bg]">
                <div class="text-xs font-medium">{{ template.label }}</div>
                <div class="text-[10px] text-[--text-tertiary]">{{ template.description }}</div>
              </button>
            }
          </div>
        </div>
      </div>

      <div class="flex-1 flex flex-col overflow-hidden">
        <div class="border-b border-[--border-color] bg-[--sidebar-bg] px-4 py-3 flex flex-wrap gap-2 items-center">
          <button (click)="goBack()" class="px-3 py-1.5 rounded border border-[--border-color] text-xs">Back</button>
          <button (click)="cancelEdits()" class="px-3 py-1.5 rounded border border-[--border-color] text-xs">Cancel</button>

          <input
            [ngModel]="workflowName"
            (ngModelChange)="onWorkflowNameChange($event)"
            class="px-3 py-1.5 rounded bg-[--subtle-bg] border border-[--border-color] text-sm min-w-56"
            placeholder="Workflow name"
          />

          <input
            [ngModel]="workflowDescription"
            (ngModelChange)="onWorkflowDescriptionChange($event)"
            class="px-3 py-1.5 rounded bg-[--subtle-bg] border border-[--border-color] text-sm flex-1 min-w-64"
            placeholder="Workflow description"
          />

          <select
            [ngModel]="pendingWorkflowId() || ''"
            (ngModelChange)="onSelectWorkflow($event)"
            class="px-3 py-1.5 rounded bg-[--subtle-bg] border border-[--border-color] text-sm min-w-56"
          >
            <option value="">Unsaved draft</option>
            @for (workflow of workflows(); track workflow.id) {
              <option [value]="workflow.id">{{ workflow.name }}</option>
            }
          </select>

          <button (click)="loadSelectedWorkflow()" [disabled]="isSaving()" class="px-3 py-1.5 rounded border border-[--border-color] text-xs">Load</button>
          <button (click)="createNew()" class="px-3 py-1.5 rounded border border-[--border-color] text-xs">New</button>
          <button (click)="saveWorkflow()" [disabled]="isSaving() || hasWorkflowErrors()" class="px-3 py-1.5 rounded bg-[--accent-color] text-white text-xs disabled:opacity-50">Save</button>
          <button (click)="runWorkflow()" [disabled]="isSaving() || hasWorkflowErrors() || !selectedWorkflowId()" class="px-3 py-1.5 rounded border border-[--border-color] text-xs disabled:opacity-50">Run</button>
          <button (click)="refreshExecution()" [disabled]="!executionId()" class="px-3 py-1.5 rounded border border-[--border-color] text-xs disabled:opacity-50">Refresh</button>
          <button (click)="deleteWorkflow()" [disabled]="!selectedWorkflowId() || isSaving()" class="px-3 py-1.5 rounded border border-rose-400/50 text-rose-300 text-xs disabled:opacity-50">Delete</button>

          <div class="ml-auto text-[10px] text-[--text-tertiary]">Errors {{ workflowErrors().length }} • Warnings {{ workflowWarnings().length }}</div>
        </div>

        @if (message()) {
          <div class="px-4 py-2 text-xs text-[--text-tertiary] border-b border-[--border-color]">{{ message() }}</div>
        }

        @if (workflowErrors().length > 0) {
          <div class="px-4 py-2 border-b border-[--border-color] bg-rose-500/10 text-rose-300 text-xs max-h-24 overflow-y-auto">
            @for (issue of workflowErrors(); track issue) {
              <div>• {{ issue }}</div>
            }
          </div>
        }

        @if (workflowWarnings().length > 0) {
          <div class="px-4 py-2 border-b border-[--border-color] bg-amber-500/10 text-amber-300 text-xs max-h-24 overflow-y-auto">
            @for (warning of workflowWarnings(); track warning) {
              <div>• {{ warning }}</div>
            }
          </div>
        }

        <div class="flex-1 flex overflow-hidden">
          <div
            class="flex-1 relative bg-[--body-bg] overflow-hidden select-none"
            (dragover)="onDragOver($event)"
            (drop)="onDrop($event)"
            (wheel)="onCanvasWheel($event)"
            (mousedown)="onCanvasMouseDown($event)"
            (mousemove)="onMouseMove($event)"
            (mouseup)="onMouseUp($event)"
            (mouseleave)="onMouseUp($event)"
          >
            <div class="absolute inset-0 opacity-10 pointer-events-none" style="background-image: radial-gradient(#6b7280 1px, transparent 1px); background-size: 20px 20px;"></div>

            <div class="absolute inset-0" [style.transform]="canvasTransform()" style="transform-origin: 0 0;">
              <svg class="absolute inset-0 w-full h-full pointer-events-none z-0">
                <defs>
                  <marker id="arrowhead" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                    <polygon points="0 0, 10 3.5, 0 7" fill="#64748b" />
                  </marker>
                </defs>
                @for (conn of connections(); track conn.id) {
                  <path [attr.d]="getConnectionPath(conn)" stroke="#64748b" stroke-width="2" fill="none" marker-end="url(#arrowhead)" />
                }
                @if (isConnecting() && draftConnection()) {
                  <path [attr.d]="getDraftPath()" stroke="#64748b" stroke-width="2" stroke-dasharray="5,5" fill="none" />
                }
              </svg>

              @for (node of nodes(); track node.id) {
                <div
                  data-workflow-node="true"
                  class="absolute bg-[--card-bg] border-2 rounded-lg shadow-sm min-w-[170px] group cursor-move"
                  [style.left.px]="node.x"
                  [style.top.px]="node.y"
                  [class.border-[--accent-color]]="selectedNodeId() === node.id"
                  [class.border-[--border-color]]="selectedNodeId() !== node.id"
                  (mousedown)="onNodeMouseDown($event, node)"
                  (click)="selectNode(node.id, $event)"
                >
                  <div class="px-3 py-2 border-b border-[--border-color] bg-[--subtle-bg] rounded-t-lg flex items-center justify-between">
                    <div class="flex items-center gap-2 text-xs font-bold uppercase text-[--text-secondary]">
                      <i [class]="iconFor(node.type)"></i>
                      <span>{{ node.type }}</span>
                    </div>
                    <button (click)="deleteNode(node.id, $event)" class="text-[--text-tertiary] hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-opacity">
                      <i class="fas fa-times"></i>
                    </button>
                  </div>

                  <div class="p-3">
                    <div class="text-sm font-medium text-[--text-primary]">{{ node.label }}</div>
                  </div>

                  <div
                    *ngIf="node.type !== 'start'"
                    class="absolute -left-3 top-1/2 -translate-y-1/2 w-3 h-3 bg-gray-400 rounded-full border border-white cursor-crosshair hover:bg-[--accent-color]"
                    (mouseup)="onPortMouseUp($event, node.id)"
                  ></div>

                  <div
                    *ngIf="node.type !== 'end'"
                    class="absolute -right-3 top-1/2 -translate-y-1/2 w-3 h-3 bg-gray-400 rounded-full border border-white cursor-crosshair hover:bg-[--accent-color]"
                    (mousedown)="onPortMouseDown($event, node.id)"
                  ></div>
                </div>
              }
            </div>

            <div
              id="workflow-trash-zone"
              class="absolute bottom-4 right-4 w-12 h-12 rounded-xl border flex items-center justify-center text-sm transition-colors"
              [class.border-rose-400]="isOverTrash()"
              [class.bg-rose-500/20]="isOverTrash()"
              [class.text-rose-200]="isOverTrash()"
              [class.border-[--border-color]]="!isOverTrash()"
              [class.bg-[--card-bg]]="!isOverTrash()"
              [class.text-[--text-tertiary]]="!isOverTrash()"
              title="Drop node here to delete"
            >
              <i class="fas fa-trash"></i>
            </div>

            <div class="absolute bottom-4 left-4 bg-[--card-bg] border border-[--border-color] rounded px-2 py-1 text-xs text-[--text-secondary] pointer-events-none select-none">
              {{ (canvasZoom() * 100) | number:'1.0-0' }}%
            </div>
          </div>

          <div class="w-[380px] border-l border-[--border-color] bg-[--sidebar-bg] overflow-y-auto">
            <div class="p-4 border-b border-[--border-color]">
              <h3 class="font-semibold text-sm">Node Inspector</h3>
            </div>

            <div class="p-4 space-y-3">
              @if (selectedNode(); as node) {
                <label class="text-xs text-[--text-secondary] block">
                  Label
                  <input
                    [ngModel]="node.label"
                    (ngModelChange)="updateSelectedNodeLabel($event)"
                    class="mt-1 w-full px-2 py-1.5 rounded bg-[--subtle-bg] border border-[--border-color] text-sm"
                  />
                </label>

                <label class="text-xs text-[--text-secondary] block">
                  Type
                  <select
                    [ngModel]="node.type"
                    (ngModelChange)="updateSelectedNodeType($event)"
                    class="mt-1 w-full px-2 py-1.5 rounded bg-[--subtle-bg] border border-[--border-color] text-sm"
                  >
                    <option value="start">start</option>
                    <option value="task">task</option>
                    <option value="agent">agent</option>
                    <option value="decision">decision</option>
                    <option value="approval">approval</option>
                    <option value="end">end</option>
                  </select>
                </label>
                @if (node.type !== 'start' && node.type !== 'end') {
                  <label class="text-xs text-[--text-secondary] block">
                    Agent
                    <select
                      [ngModel]="configString('agentName')"
                      (ngModelChange)="updateConfigString('agentName', $event)"
                      class="mt-1 w-full px-2 py-1.5 rounded bg-[--subtle-bg] border border-[--border-color] text-sm"
                    >
                      <option value="">None</option>
                      @for (name of availableAgentNames(); track name) {
                        <option [value]="name">{{ name }}</option>
                      }
                    </select>
                  </label>

                  <label class="text-xs text-[--text-secondary] block">
                    Orchestration
                    <select
                      [ngModel]="configString('orchestration')"
                      (ngModelChange)="updateConfigString('orchestration', $event)"
                      class="mt-1 w-full px-2 py-1.5 rounded bg-[--subtle-bg] border border-[--border-color] text-sm"
                    >
                      <option value="">single</option>
                      @for (role of orchestrationModes(); track role) {
                        <option [value]="role">{{ role }}</option>
                      }
                    </select>
                  </label>

                  <label class="text-xs text-[--text-secondary] block">
                    Prompt Template
                    <textarea
                      [ngModel]="configString('promptTemplate')"
                      (ngModelChange)="updateConfigString('promptTemplate', $event)"
                      class="mt-1 w-full h-20 font-mono text-xs px-2 py-1.5 rounded bg-[--subtle-bg] border border-[--border-color]"
                    ></textarea>
                  </label>

                  <label class="text-xs text-[--text-secondary] block">
                    Model
                    <select
                      [ngModel]="configString('model')"
                      (ngModelChange)="updateConfigString('model', $event)"
                      class="mt-1 w-full px-2 py-1.5 rounded bg-[--subtle-bg] border border-[--border-color] text-sm"
                    >
                      <option value="">Default</option>
                      @for (model of availableModels(); track model.id) {
                        <option [value]="model.id">{{ model.name }} ({{ model.provider }})</option>
                      }
                    </select>
                  </label>

                  <div class="space-y-1">
                    <div class="text-xs text-[--text-secondary]">Agents</div>
                    <div class="flex flex-wrap gap-1.5">
                      @for (name of availableAgentNames(); track name) {
                        <button
                          (click)="toggleConfigArrayValue('agents', name)"
                          class="px-2 py-1 rounded text-xs border"
                          [class.border-[--accent-color]]="configArray('agents').includes(name)"
                          [class.border-[--border-color]]="!configArray('agents').includes(name)"
                        >{{ name }}</button>
                      }
                    </div>
                  </div>

                  <div class="space-y-1">
                    <div class="text-xs text-[--text-secondary]">Tools</div>
                    <div class="flex flex-wrap gap-1.5">
                      @for (tool of availableToolIds(); track tool) {
                        <button
                          (click)="toggleConfigArrayValue('tools', tool)"
                          class="px-2 py-1 rounded text-xs border"
                          [class.border-[--accent-color]]="configArray('tools').includes(tool)"
                          [class.border-[--border-color]]="!configArray('tools').includes(tool)"
                        >{{ tool }}</button>
                      }
                    </div>
                  </div>
                }

                <button (click)="toggleAdvancedConfig()" class="px-3 py-1.5 rounded border border-[--border-color] text-xs">
                  {{ showAdvancedConfig() ? 'Hide' : 'Show' }} Advanced Config JSON
                </button>

                @if (showAdvancedConfig()) {
                  <label class="text-xs text-[--text-secondary] block">
                    Config JSON
                    <textarea
                      [ngModel]="selectedNodeConfig()"
                      (ngModelChange)="selectedNodeConfig.set($event)"
                      class="mt-1 w-full h-40 font-mono text-xs px-2 py-1.5 rounded bg-[--subtle-bg] border border-[--border-color]"
                    ></textarea>
                  </label>

                  <button (click)="applyNodeConfig()" class="px-3 py-1.5 rounded bg-[--accent-color] text-white text-xs">Apply Config</button>
                }
              } @else {
                <div class="text-xs text-[--text-tertiary]">Select a node to edit its metadata.</div>
              }
            </div>

            <div class="p-4 border-t border-b border-[--border-color] space-y-2">
              <h3 class="font-semibold text-sm">Connections</h3>
              <div class="max-h-28 overflow-y-auto space-y-1">
                @for (conn of connections(); track conn.id) {
                  <div class="flex items-center justify-between text-xs border border-[--border-color] rounded px-2 py-1">
                    <span>{{ conn.source }} → {{ conn.target }}</span>
                    <button (click)="removeConnection(conn.id)" class="text-rose-300">Remove</button>
                  </div>
                }
              </div>
            </div>

            <div class="p-4 border-b border-[--border-color] space-y-2">
              <h3 class="font-semibold text-sm">Execution Input</h3>
              <textarea
                [ngModel]="executionInput()"
                (ngModelChange)="onExecutionInputChange($event)"
                class="w-full h-24 font-mono text-xs px-2 py-1.5 rounded bg-[--subtle-bg] border border-[--border-color]"
              ></textarea>
              @if (executionInputMessage()) {
                <div class="text-xs text-[--text-tertiary]">{{ executionInputMessage() }}</div>
              }
            </div>

            <div class="p-4 space-y-2">
              <h3 class="font-semibold text-sm">Execution</h3>
              @if (executionStatus(); as status) {
                <div class="text-xs space-y-1">
                  <div>ID: {{ status.id || '-' }}</div>
                  <div class="flex items-center gap-2">
                    <span>Status:</span>
                    <span class="text-[10px] uppercase px-2 py-0.5 rounded-full" [class]="statusClass(status.status)">{{ status.status || 'unknown' }}</span>
                  </div>
                  <div>Current Node: {{ status.currentNode || '-' }}</div>
                </div>

                @if (executionApprovals().length > 0) {
                  <div class="space-y-2">
                    @for (approval of executionApprovals(); track approval.id) {
                      <div class="text-xs border border-[--border-color] rounded p-2">
                        <div>Approval {{ approval.stepId }} • {{ approval.status }}</div>
                        @if (approval.status === 'pending') {
                          <div class="flex gap-2 mt-1">
                            <button (click)="resolveApproval(approval.id, true)" class="px-2 py-1 rounded bg-emerald-500/30 text-emerald-200">Approve</button>
                            <button (click)="resolveApproval(approval.id, false)" class="px-2 py-1 rounded bg-rose-500/30 text-rose-200">Reject</button>
                          </div>
                        }
                      </div>
                    }
                  </div>
                }

                <div class="max-h-56 overflow-y-auto space-y-1">
                  @for (event of executionEvents(); track $index) {
                    <div class="text-xs border border-[--border-color] rounded px-2 py-1 space-y-1">
                      <div class="flex justify-between gap-2">
                        <span>{{ event.eventType || 'event' }}</span>
                        <span class="text-[--text-tertiary]">{{ formatDate(event.createdAt) }}</span>
                      </div>
                      @if (event.nodeId) {
                        <div class="text-[--text-tertiary]">Node: {{ event.nodeId }}</div>
                      }
                      @if (workflowEventDetail(event)) {
                        <div class="text-[--text-secondary] line-clamp-2">{{ workflowEventDetail(event) }}</div>
                      }
                    </div>
                  }
                </div>
              } @else {
                <div class="text-xs text-[--text-tertiary]">No execution started.</div>
              }
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class WorkflowsEditorComponent implements OnDestroy {
  readonly llmService = inject(LlmService);
  readonly location = inject(Location);
  readonly router = inject(Router);

  readonly workflows = signal<WorkflowDefinitionPayload[]>([]);
  readonly selectedWorkflowId = signal<string | null>(null);
  readonly pendingWorkflowId = signal<string | null>(null);
  readonly lastSavedSnapshot = signal<
    Partial<WorkflowDefinitionPayload> | null
  >(null);
  readonly catalog = signal<AgentsCatalogPayload | null>(null);
  readonly agents = signal<AgentDefinitionPayload[]>([]);
  readonly showAdvancedConfig = signal(false);
  workflowName = "New Workflow";
  workflowDescription = "";

  readonly nodes = signal<WorkflowNode[]>([
    {
      id: "start",
      type: "start",
      x: 140,
      y: 90,
      label: "Start",
      config: {},
    },
    {
      id: "end",
      type: "end",
      x: 420,
      y: 90,
      label: "End",
      config: {},
    },
  ]);
  readonly connections = signal<WorkflowConnection[]>([
    { id: "conn_start_end", source: "start", target: "end" },
  ]);

  readonly selectedNodeId = signal<string | null>(null);
  readonly selectedNodeConfig = signal<string>("{}");

  readonly workflowErrors = signal<string[]>([]);
  readonly workflowWarnings = signal<string[]>([]);
  readonly hasWorkflowErrors = computed(() => this.workflowErrors().length > 0);

  readonly executionInput = signal<string>(
    `{\n  "task": "Describe objective"\n}`,
  );
  readonly executionInputMessage = signal<string | null>(null);
  readonly executionId = signal<string | null>(null);
  readonly executionStatus = signal<WorkflowStatusResponse | null>(null);
  readonly executionEvents = signal<WorkflowEventResponse[]>([]);
  readonly executionApprovals = computed(() =>
    this.extractApprovals(this.executionStatus())
  );

  readonly message = signal<string | null>(null);
  private webmcpCleanup: (() => void) | null = null;
  readonly isSaving = signal(false);

  isDraggingNode = false;
  draggedNodeType: NodeType | null = null;

  // Canvas State
  workflowTransform = signal({ x: 0, y: 0, scale: 1 });
  isPanning = false;
  lastMousePos = { x: 0, y: 0 };

  // Connection State
  isConnecting = signal(false);
  connectionSourceId: string | null = null;
  draftConnectionPath = signal<string>("");
  draftConnection = signal<
    { x1: number; y1: number; x2: number; y2: number } | null
  >(null);

  // Missing State Properties for existing implementation
  readonly viewportOffset = signal({ x: 0, y: 0 });
  readonly isOverTrash = signal(false);

  isPanningCanvas = false;
  panStart = { x: 0, y: 0 };
  panOrigin = { x: 0, y: 0 };
  draggedNodeId: string | null = null;
  dragOffset = { x: 0, y: 0 };
  private _zoom = 1;

  canvasZoom(): number {
    return this._zoom;
  }

  onCanvasWheel(event: WheelEvent) {
    event.preventDefault();
    const zoomIntensity = 0.1;
    const direction = event.deltaY > 0 ? -1 : 1;
    const newZoom = Math.min(
      Math.max(0.1, this._zoom + (direction * zoomIntensity)),
      5,
    );
    this._zoom = newZoom;
  }

  canvasTransform() {
    const offset = this.viewportOffset();
    return `translate(${offset.x}px, ${offset.y}px) scale(${this._zoom})`;
  }

  readonly toolbox: {
    type: NodeType;
    label: string;
    icon: string;
    className: string;
  }[] = [
    {
      type: "start",
      label: "Start",
      icon: "fas fa-play text-blue-300 text-xs",
      className: "bg-blue-900/40 border-blue-700",
    },
    {
      type: "task",
      label: "Task",
      icon: "fas fa-cog text-emerald-300 text-xs",
      className: "bg-emerald-900/40 border-emerald-700",
    },
    {
      type: "agent",
      label: "Agent",
      icon: "fas fa-robot text-cyan-300 text-xs",
      className: "bg-cyan-900/40 border-cyan-700",
    },
    {
      type: "decision",
      label: "Decision",
      icon: "fas fa-code-branch text-amber-300 text-xs",
      className: "bg-amber-900/40 border-amber-700",
    },
    {
      type: "approval",
      label: "Approval",
      icon: "fas fa-user-check text-violet-300 text-xs",
      className: "bg-violet-900/40 border-violet-700",
    },
    {
      type: "end",
      label: "End",
      icon: "fas fa-stop text-rose-300 text-xs",
      className: "bg-rose-900/40 border-rose-700",
    },
  ];

  readonly workflowTemplates: WorkflowTemplate[] = [
    {
      id: "task-create",
      label: "Task Create",
      description: "Research -> analysis -> execution -> review -> approval",
      build: () => this.buildTaskCreateWorkflow(),
    },
    {
      id: "task-evaluate",
      label: "Task Evaluate",
      description:
        "Research -> analysis -> validation -> recommendation -> approval",
      build: () => this.buildTaskEvaluateWorkflow(),
    },
    {
      id: "context-create",
      label: "Context Create",
      description: "Context + info -> design -> review -> approval",
      build: () => this.buildContextCreateWorkflow(),
    },
    {
      id: "rag-evaluate",
      label: "RAG Evaluate",
      description:
        "Document Retrieval -> Answer Generation -> Quality Evaluation",
      build: () => this.buildRagEvaluateWorkflow(),
    },
  ];

  readonly selectedNode = computed(() => {
    const id = this.selectedNodeId();
    if (!id) return null;
    return this.nodes().find((node) => node.id === id) || null;
  });

  readonly availableAgentNames = computed(() => {
    const names = this.agents().map((agent) => agent.name).filter((name) =>
      !!name
    );
    return Array.from(new Set(names)).sort((a, b) => a.localeCompare(b));
  });

  readonly availableModels = computed(() => {
    const catalogModels = this.catalog()?.models || [];
    const runtimeModels = this.llmService.availableModels();
    const seen = new Set<string>();
    const merged = [...catalogModels, ...runtimeModels].filter((model) => {
      if (!model?.id || seen.has(model.id)) return false;
      seen.add(model.id);
      return true;
    });
    return merged.sort((a, b) => a.name.localeCompare(b.name));
  });

  readonly availableToolIds = computed(() => {
    const tools = this.catalog()?.tools || [];
    return Array.from(
      new Set(tools.map((tool) => tool.id).filter((id) => !!id)),
    ).sort((a, b) => a.localeCompare(b));
  });

  readonly orchestrationModes = computed(() => {
    const roles = this.catalog()?.orchestrationRoles || [];
    const values = [...roles, "single", "group_chat", "magnetic_one"];
    return Array.from(new Set(values.filter((item) => !!item))).sort((a, b) =>
      a.localeCompare(b)
    );
  });

  constructor() {
    const tools: WebMCPToolDescriptor[] = [
      {
        name: "workflow_editor_get_state",
        description: "Get workflow editor state and validation summary.",
        handler: () => ({
          workflowId: this.selectedWorkflowId(),
          pendingWorkflowId: this.pendingWorkflowId(),
          workflowName: this.workflowName,
          nodeCount: this.nodes().length,
          connectionCount: this.connections().length,
          errors: this.workflowErrors(),
          warnings: this.workflowWarnings(),
          isSaving: this.isSaving(),
          executionId: this.executionId(),
        }),
      },
      {
        name: "workflow_editor_select_workflow",
        description: "Select workflow candidate for loading.",
        inputSchema: {
          type: "object",
          properties: { workflowId: { type: "string" } },
          required: ["workflowId"],
        },
        handler: (args) => {
          const workflowId = String(args?.["workflowId"] ?? "").trim();
          this.pendingWorkflowId.set(workflowId || null);
          return { success: true, pendingWorkflowId: this.pendingWorkflowId() };
        },
      },
      {
        name: "workflow_editor_load_selected",
        description: "Load currently selected workflow into canvas.",
        handler: async () => {
          await this.loadSelectedWorkflow();
          return {
            success: true,
            selectedWorkflowId: this.selectedWorkflowId(),
          };
        },
      },
      {
        name: "workflow_editor_new",
        description: "Create a new workflow draft.",
        inputSchema: {
          type: "object",
          properties: { skipConfirm: { type: "boolean" } },
        },
        handler: (args) => {
          this.createNew(Boolean(args?.["skipConfirm"]));
          return { success: true, workflowId: this.selectedWorkflowId() };
        },
      },
      {
        name: "workflow_editor_save",
        description: "Save current workflow definition.",
        handler: async () => {
          await this.saveWorkflow();
          return { success: true, workflowId: this.selectedWorkflowId() };
        },
      },
      {
        name: "workflow_editor_run",
        description: "Run currently selected workflow.",
        handler: async () => {
          await this.runWorkflow();
          return { success: true, executionId: this.executionId() };
        },
      },
      {
        name: "workflow_editor_refresh_execution",
        description: "Refresh workflow execution status/events.",
        handler: async () => {
          await this.refreshExecution();
          return {
            success: true,
            executionId: this.executionId(),
            status: this.executionStatus()?.status || null,
            eventCount: this.executionEvents().length,
          };
        },
      },
      {
        name: "workflow_editor_add_node",
        description: "Add a node directly to workflow canvas.",
        inputSchema: {
          type: "object",
          properties: {
            type: {
              type: "string",
              enum: ["start", "task", "agent", "decision", "approval", "end"],
            },
            x: { type: "number" },
            y: { type: "number" },
            label: { type: "string" },
          },
          required: ["type"],
        },
        handler: (args) => {
          const type = String(args?.["type"] ?? "").trim();
          if (
            !["start", "task", "agent", "decision", "approval", "end"].includes(
              type,
            )
          ) {
            return { error: "Invalid node type" };
          }

          const x = Number(args?.["x"] ?? 240);
          const y = Number(args?.["y"] ?? 180);
          const id = `node_${Date.now()}`;
          const label = String(args?.["label"] ?? "").trim() ||
            `${type.charAt(0).toUpperCase()}${type.slice(1)}`;

          this.nodes.update((current) => [
            ...current,
            {
              id,
              type: type as NodeType,
              x: Number.isFinite(x) ? x : 240,
              y: Number.isFinite(y) ? y : 180,
              label,
              config: type === "agent" ? { agentName: "analyst" } : {},
            },
          ]);
          this.revalidateWorkflow();
          return { success: true, id, nodeCount: this.nodes().length };
        },
      },
      {
        name: "workflow_editor_delete_node",
        description: "Delete a node and all linked connections.",
        inputSchema: {
          type: "object",
          properties: { nodeId: { type: "string" } },
          required: ["nodeId"],
        },
        handler: (args) => {
          const nodeId = String(args?.["nodeId"] ?? "").trim();
          if (!nodeId) return { error: "nodeId is required" };

          const exists = this.nodes().some((node) => node.id === nodeId);
          if (!exists) return { error: `node not found: ${nodeId}` };

          this.nodes.update((current) =>
            current.filter((node) => node.id !== nodeId)
          );
          this.connections.update((current) =>
            current.filter((conn) =>
              conn.source !== nodeId && conn.target !== nodeId
            )
          );
          if (this.selectedNodeId() === nodeId) {
            this.selectedNodeId.set(null);
            this.selectedNodeConfig.set("{}");
          }
          this.revalidateWorkflow();
          return { success: true, nodeId };
        },
      },
    ];

    this.webmcpCleanup = registerWebMCPTools(tools);
    this.loadWorkflows();
    this.loadCatalogs();
    this.revalidateWorkflow();
  }

  ngOnDestroy(): void {
    this.webmcpCleanup?.();
    this.webmcpCleanup = null;
  }

  async loadCatalogs() {
    try {
      const [catalog, agents] = await Promise.all([
        this.llmService.getAgentsCatalog(),
        this.llmService.getAgents(),
      ]);
      this.catalog.set(catalog);
      this.agents.set(agents);
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : String(error));
    }
  }

  goBack() {
    if (window.history.length > 1) {
      this.location.back();
      return;
    }
    this.router.navigateByUrl("/");
  }

  cancelEdits() {
    const snapshot = this.lastSavedSnapshot();
    if (!snapshot) {
      this.createNew(true);
      this.message.set("Draft cleared");
      return;
    }

    this.loadWorkflowDefinition(snapshot);
    this.message.set("Reverted to last saved state");
  }

  onWorkflowNameChange(value: string) {
    this.workflowName = value;
    this.revalidateWorkflow();
  }

  onWorkflowDescriptionChange(value: string) {
    this.workflowDescription = value;
    this.revalidateWorkflow();
  }

  async loadWorkflows() {
    try {
      const items = await this.llmService.listWorkflows();
      this.workflows.set(items);

      const selectedId = this.selectedWorkflowId();
      if (selectedId && !items.some((workflow) => workflow.id === selectedId)) {
        this.selectedWorkflowId.set(null);
        this.pendingWorkflowId.set(null);
      } else if (!this.pendingWorkflowId() && selectedId) {
        this.pendingWorkflowId.set(selectedId);
      }
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : String(error));
    }
  }
  onDragStart(event: DragEvent, type: NodeType) {
    if (!event.dataTransfer) return;
    event.dataTransfer.setData("type", type);
    event.dataTransfer.effectAllowed = "copy";
  }

  onDragOver(event: DragEvent) {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
  }

  onDrop(event: DragEvent) {
    event.preventDefault();
    const droppedType = this.safeNodeType(event.dataTransfer?.getData("type"));
    if (!droppedType) return;

    const canvas = event.currentTarget as HTMLElement;
    const canvasPoint = this.clientToCanvas(
      event.clientX,
      event.clientY,
      canvas,
    );
    const x = canvasPoint.x - 90;
    const y = canvasPoint.y - 40;

    this.nodes.update((current) => [
      ...current,
      {
        id: `node_${Date.now()}`,
        type: droppedType,
        x,
        y,
        label: droppedType.charAt(0).toUpperCase() + droppedType.slice(1),
        config: droppedType === "agent" ? { agentName: "analyst" } : {},
      },
    ]);
    this.revalidateWorkflow();
  }

  onCanvasMouseDown(event: MouseEvent) {
    if (event.button !== 0) return;

    const target = event.target as HTMLElement;
    if (
      target.closest("[data-workflow-node='true']") ||
      target.closest(".cursor-crosshair") ||
      target.closest("button") ||
      target.closest("input") ||
      target.closest("textarea") ||
      target.closest("select")
    ) {
      return;
    }

    this.isPanningCanvas = true;
    this.panStart = { x: event.clientX, y: event.clientY };
    this.panOrigin = { ...this.viewportOffset() };
  }

  onNodeMouseDown(event: MouseEvent, node: WorkflowNode) {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest(".cursor-crosshair")) return;

    event.stopPropagation();
    this.isDraggingNode = true;
    this.isPanningCanvas = false;
    this.draggedNodeId = node.id;
    this.selectedNodeId.set(node.id);
    this.selectedNodeConfig.set(JSON.stringify(node.config, null, 2));

    const canvas = (event.currentTarget as HTMLElement).closest(".relative") as
      | HTMLElement
      | null;
    if (!canvas) return;

    const canvasPoint = this.clientToCanvas(
      event.clientX,
      event.clientY,
      canvas,
    );
    this.dragOffset = {
      x: canvasPoint.x - node.x,
      y: canvasPoint.y - node.y,
    };
  }

  onMouseMove(event: MouseEvent) {
    const canvas = event.currentTarget as HTMLElement;

    if (this.isPanningCanvas) {
      const dx = event.clientX - this.panStart.x;
      const dy = event.clientY - this.panStart.y;
      this.viewportOffset.set({
        x: this.panOrigin.x + dx,
        y: this.panOrigin.y + dy,
      });
      return;
    }

    if (this.isDraggingNode && this.draggedNodeId) {
      const canvasPoint = this.clientToCanvas(
        event.clientX,
        event.clientY,
        canvas,
      );
      const x = canvasPoint.x - this.dragOffset.x;
      const y = canvasPoint.y - this.dragOffset.y;

      this.nodes.update((current) =>
        current.map((node) =>
          node.id === this.draggedNodeId ? { ...node, x, y } : node
        )
      );

      this.isOverTrash.set(
        this.isPointerOverTrash(event.clientX, event.clientY),
      );
    }

    if (this.isConnecting()) {
      const current = this.draftConnection();
      if (!current) return;

      const canvasPoint = this.clientToCanvas(
        event.clientX,
        event.clientY,
        canvas,
      );
      this.draftConnection.set({
        ...current,
        x2: canvasPoint.x,
        y2: canvasPoint.y,
      });
    }
  }

  onMouseUp(event?: MouseEvent) {
    const draggedId = this.draggedNodeId;
    const shouldDelete = !!draggedId &&
      this.isDraggingNode &&
      (this.isOverTrash() ||
        (event
          ? this.isPointerOverTrash(event.clientX, event.clientY)
          : false));

    this.isDraggingNode = false;
    this.draggedNodeId = null;
    this.isPanningCanvas = false;
    this.isOverTrash.set(false);

    if (shouldDelete && draggedId) {
      this.nodes.update((current) =>
        current.filter((node) => node.id !== draggedId)
      );
      this.connections.update((current) =>
        current.filter((conn) =>
          conn.source !== draggedId && conn.target !== draggedId
        )
      );
      if (this.selectedNodeId() === draggedId) {
        this.selectedNodeId.set(null);
        this.selectedNodeConfig.set("{}");
      }
      this.revalidateWorkflow();
    }

    if (this.isConnecting()) {
      this.isConnecting.set(false);
      this.connectionSourceId = null;
      this.draftConnection.set(null);
    }
  }

  /* ── Templates ── */
  private buildTaskCreateWorkflow(): Partial<WorkflowDefinitionPayload> {
    return {
      name: "Task Creation Workflow",
      description: "Research -> analysis -> execution -> review -> approval",
      nodes: [
        {
          id: "start",
          type: "start",
          label: "Start",
          x: 50,
          y: 150,
          config: {},
        },
        {
          id: "research",
          type: "task",
          label: "Research",
          x: 250,
          y: 150,
          config: { agentName: "researcher" },
        },
        {
          id: "analysis",
          type: "decision",
          label: "Analyze",
          x: 450,
          y: 150,
          config: { agentName: "analyst" },
        },
        {
          id: "execute",
          type: "task",
          label: "Execute",
          x: 650,
          y: 50,
          config: { agentName: "engineer" },
        },
        {
          id: "refine",
          type: "task",
          label: "Refine",
          x: 650,
          y: 250,
          config: { agentName: "writer" },
        },
        {
          id: "review",
          type: "approval",
          label: "Review",
          x: 850,
          y: 150,
          config: {},
        },
        { id: "end", type: "end", label: "End", x: 1050, y: 150, config: {} },
      ],
      edges: [
        { id: "e1", from: "start", to: "research" },
        { id: "e2", from: "research", to: "analysis" },
        { id: "e3", from: "analysis", to: "execute", condition: "feasible" },
        { id: "e4", from: "analysis", to: "refine", condition: "needs_work" },
        { id: "e5", from: "execute", to: "review" },
        { id: "e6", from: "refine", to: "review" },
        { id: "e7", from: "review", to: "end" },
      ],
    };
  }

  private buildTaskEvaluateWorkflow(): Partial<WorkflowDefinitionPayload> {
    return {
      name: "Task Evaluation",
      description:
        "Research -> analysis -> validation -> recommendation -> approval",
      nodes: [
        {
          id: "start",
          type: "start",
          label: "Start",
          x: 50,
          y: 150,
          config: {},
        },
        {
          id: "research",
          type: "task",
          label: "Research",
          x: 250,
          y: 150,
          config: { agentName: "researcher" },
        },
        {
          id: "validate",
          type: "task",
          label: "Validate",
          x: 450,
          y: 150,
          config: { agentName: "critic" },
        },
        {
          id: "recommend",
          type: "task",
          label: "Recommend",
          x: 650,
          y: 150,
          config: { agentName: "analyst" },
        },
        {
          id: "approve",
          type: "approval",
          label: "Approve",
          x: 850,
          y: 150,
          config: {},
        },
        { id: "end", type: "end", label: "End", x: 1050, y: 150, config: {} },
      ],
      edges: [
        { id: "e1", from: "start", to: "research" },
        { id: "e2", from: "research", to: "validate" },
        { id: "e3", from: "validate", to: "recommend" },
        { id: "e4", from: "recommend", to: "approve" },
        { id: "e5", from: "approve", to: "end" },
      ],
    };
  }

  private buildRagEvaluateWorkflow(): Partial<WorkflowDefinitionPayload> {
    return {
      name: "RAG Evaluation",
      description:
        "Document Retrieval -> Answer Generation -> Quality Evaluation",
      nodes: [
        {
          id: "start",
          type: "start",
          label: "Start",
          x: 50,
          y: 150,
          config: {},
        },
        {
          id: "retrieve",
          type: "task",
          label: "Retrieve Documents",
          x: 250,
          y: 150,
          config: { agentName: "researcher" },
        },
        {
          id: "generate",
          type: "task",
          label: "Generate Answer",
          x: 450,
          y: 150,
          config: { agentName: "generator" },
        },
        {
          id: "evaluate",
          type: "task",
          label: "Evaluate Quality",
          x: 650,
          y: 150,
          config: { agentName: "critic" },
        },
        {
          id: "end",
          type: "end",
          label: "End",
          x: 850,
          y: 150,
          config: {},
        },
      ],
      edges: [
        { id: "e1", from: "start", to: "retrieve" },
        { id: "e2", from: "retrieve", to: "generate" },
        { id: "e3", from: "generate", to: "evaluate" },
        { id: "e4", from: "evaluate", to: "end" },
      ],
    };
  }

  private clientToCanvas(
    clientX: number,
    clientY: number,
    canvas: HTMLElement,
  ): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    const offset = this.viewportOffset();
    const zoom = this.canvasZoom();

    return {
      x: (clientX - rect.left - offset.x) / zoom,
      y: (clientY - rect.top - offset.y) / zoom,
    };
  }

  private isPointerOverTrash(clientX: number, clientY: number): boolean {
    const trash = document.getElementById("workflow-trash-zone");
    if (!trash) return false;
    const rect = trash.getBoundingClientRect();
    return clientX >= rect.left && clientX <= rect.right &&
      clientY >= rect.top && clientY <= rect.bottom;
  }

  onPortMouseDown(event: MouseEvent, nodeId: string) {
    event.stopPropagation();
    this.isConnecting.set(true);
    this.connectionSourceId = nodeId;

    const node = this.nodes().find((candidate) => candidate.id === nodeId);
    if (!node) return;

    const canvas = (event.currentTarget as HTMLElement).closest(".relative") as
      | HTMLElement
      | null;
    if (!canvas) return;

    const canvasPoint = this.clientToCanvas(
      event.clientX,
      event.clientY,
      canvas,
    );

    this.draftConnection.set({
      x1: node.x + 180,
      y1: node.y + 42,
      x2: canvasPoint.x,
      y2: canvasPoint.y,
    });
  }

  onPortMouseUp(event: MouseEvent, targetNodeId: string) {
    event.stopPropagation();

    if (
      this.isConnecting() && this.connectionSourceId &&
      this.connectionSourceId !== targetNodeId
    ) {
      this.connections.update((current) => [
        ...current,
        {
          id: `conn_${Date.now()}`,
          source: this.connectionSourceId,
          target: targetNodeId,
        },
      ]);
      this.revalidateWorkflow();
    }

    this.isConnecting.set(false);
    this.connectionSourceId = null;
    this.draftConnection.set(null);
  }

  selectNode(id: string, event: MouseEvent) {
    event.stopPropagation();
    this.selectedNodeId.set(id);

    const node = this.nodes().find((candidate) => candidate.id === id);
    this.selectedNodeConfig.set(JSON.stringify(node?.config || {}, null, 2));
  }

  deleteNode(id: string, event: MouseEvent) {
    event.stopPropagation();

    this.nodes.update((current) => current.filter((node) => node.id !== id));
    this.connections.update((current) =>
      current.filter((conn) => conn.source !== id && conn.target !== id)
    );

    if (this.selectedNodeId() === id) {
      this.selectedNodeId.set(null);
      this.selectedNodeConfig.set("{}");
    }

    this.revalidateWorkflow();
  }

  removeConnection(connectionId: string) {
    this.connections.update((current) =>
      current.filter((conn) => conn.id !== connectionId)
    );
    this.revalidateWorkflow();
  }

  private selectedNodeConfigRecord(): Record<string, unknown> {
    const node = this.selectedNode();
    if (!node || !node.config || typeof node.config !== "object") {
      return {};
    }
    return node.config;
  }

  configString(key: string): string {
    const value = this.selectedNodeConfigRecord()[key];
    return typeof value === "string" ? value : "";
  }

  updateConfigString(key: string, value: string) {
    const id = this.selectedNodeId();
    if (!id) return;

    this.nodes.update((current) =>
      current.map((node) => {
        if (node.id !== id) return node;
        const config = { ...node.config };
        if (value.trim().length === 0) {
          delete config[key];
        } else {
          config[key] = value.trim();
        }
        return { ...node, config };
      })
    );

    const node = this.nodes().find((candidate) => candidate.id === id);
    this.selectedNodeConfig.set(JSON.stringify(node?.config || {}, null, 2));
    this.revalidateWorkflow();
  }

  configArray(key: string): string[] {
    const value = this.selectedNodeConfigRecord()[key];
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is string => typeof item === "string");
  }

  toggleConfigArrayValue(key: string, value: string) {
    const id = this.selectedNodeId();
    if (!id) return;

    this.nodes.update((current) =>
      current.map((node) => {
        if (node.id !== id) return node;
        const existing = this.configArrayFrom(node.config[key]);
        const next = existing.includes(value)
          ? existing.filter((item) => item !== value)
          : [...existing, value];

        const config = { ...node.config };
        if (next.length === 0) {
          delete config[key];
        } else {
          config[key] = next;
        }

        return { ...node, config };
      })
    );

    const node = this.nodes().find((candidate) => candidate.id === id);
    this.selectedNodeConfig.set(JSON.stringify(node?.config || {}, null, 2));
    this.revalidateWorkflow();
  }

  private configArrayFrom(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is string => typeof item === "string");
  }

  updateSelectedNodeLabel(nextLabel: string) {
    const id = this.selectedNodeId();
    if (!id) return;

    this.nodes.update((current) =>
      current.map((
        node,
      ) => (node.id === id ? { ...node, label: nextLabel } : node))
    );
    this.revalidateWorkflow();
  }

  updateSelectedNodeType(nextType: string) {
    const id = this.selectedNodeId();
    const normalized = this.safeNodeType(nextType);
    if (!id || !normalized) return;

    this.nodes.update((current) =>
      current.map((
        node,
      ) => (node.id === id ? { ...node, type: normalized } : node))
    );
    this.revalidateWorkflow();
  }

  applyNodeConfig() {
    const id = this.selectedNodeId();
    if (!id) return;

    try {
      const parsedUnknown = JSON.parse(this.selectedNodeConfig());
      const parsed = (parsedUnknown && typeof parsedUnknown === "object" &&
          !Array.isArray(parsedUnknown))
        ? parsedUnknown as Record<string, unknown>
        : {};

      this.nodes.update((current) =>
        current.map((
          node,
        ) => (node.id === id ? { ...node, config: parsed } : node))
      );
      this.message.set("Node config updated");
      this.revalidateWorkflow();
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : String(error));
    }
  }

  onSelectWorkflow(id: string) {
    const normalized = id && id.trim().length > 0 ? id.trim() : null;
    this.pendingWorkflowId.set(normalized);
  }

  async loadSelectedWorkflow() {
    const pendingId = this.pendingWorkflowId();
    const currentId = this.selectedWorkflowId();

    if ((pendingId || null) === (currentId || null)) {
      return;
    }

    if (this.hasUnsavedChanges()) {
      const confirmed = confirm(
        "You have unsaved workflow changes. Discard them and load the selected workflow?",
      );
      if (!confirmed) {
        this.pendingWorkflowId.set(currentId);
        return;
      }
    }

    if (!pendingId) {
      this.createNew(true);
      return;
    }

    this.isSaving.set(true);
    try {
      const workflow = await this.llmService.getWorkflowDefinition(pendingId);
      this.selectedWorkflowId.set(pendingId);
      this.pendingWorkflowId.set(pendingId);
      this.loadWorkflowDefinition(workflow);
      this.lastSavedSnapshot.set(this.snapshotForCompare(workflow));
      this.message.set(`Loaded workflow ${workflow.name || pendingId}`);
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isSaving.set(false);
    }
  }
  createNew(skipConfirm = false) {
    if (!skipConfirm && this.hasUnsavedChanges()) {
      const confirmed = confirm(
        "Discard unsaved changes and start a new workflow?",
      );
      if (!confirmed) {
        this.pendingWorkflowId.set(this.selectedWorkflowId());
        return;
      }
    }

    this.selectedWorkflowId.set(null);
    this.pendingWorkflowId.set(null);
    this.lastSavedSnapshot.set(null);
    this.workflowName = "New Workflow";
    this.workflowDescription = "";
    this.executionId.set(null);
    this.executionStatus.set(null);
    this.executionEvents.set([]);
    this.executionInputMessage.set(null);
    this.viewportOffset.set({ x: 0, y: 0 });

    this.nodes.set([
      {
        id: "start",
        type: "start",
        x: 140,
        y: 90,
        label: "Start",
        config: {},
      },
      {
        id: "end",
        type: "end",
        x: 420,
        y: 90,
        label: "End",
        config: {},
      },
    ]);
    this.connections.set([{
      id: "conn_start_end",
      source: "start",
      target: "end",
    }]);
    this.selectedNodeId.set(null);
    this.selectedNodeConfig.set("{}");
    this.message.set("New workflow draft");
    this.revalidateWorkflow();
  }

  applyWorkflowTemplate(templateId: string) {
    const template = this.workflowTemplates.find((item) =>
      item.id === templateId
    );
    if (!template) return;

    this.selectedWorkflowId.set(null);
    this.pendingWorkflowId.set(null);
    this.lastSavedSnapshot.set(null);
    this.executionId.set(null);
    this.executionStatus.set(null);
    this.executionEvents.set([]);
    this.executionInputMessage.set(null);
    this.loadWorkflowDefinition(template.build());
    this.message.set(`Template applied: ${template.label}`);
  }
  async saveWorkflow() {
    this.revalidateWorkflow();
    if (this.hasWorkflowErrors()) {
      this.message.set(
        this.workflowErrors()[0] ||
          "Resolve workflow validation errors before saving",
      );
      return;
    }

    const payload = this.currentWorkflowPayload();
    this.isSaving.set(true);

    try {
      const selectedId = this.selectedWorkflowId();
      if (selectedId) {
        await this.llmService.updateWorkflow(selectedId, payload);
        this.message.set("Workflow updated");
      } else {
        const created = await this.llmService.createWorkflow(payload);
        if (created.id) {
          this.selectedWorkflowId.set(created.id);
        }
        this.message.set("Workflow created");
      }
      const activeId = this.selectedWorkflowId();
      this.pendingWorkflowId.set(activeId);
      this.lastSavedSnapshot.set(this.snapshotForCompare(payload));

      await this.loadWorkflows();
      await this.loadCatalogs();
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isSaving.set(false);
    }
  }

  async deleteWorkflow() {
    const id = this.selectedWorkflowId();
    if (!id) return;

    this.isSaving.set(true);
    try {
      await this.llmService.deleteWorkflow(id);
      await this.loadWorkflows();
      this.createNew(true);
      this.message.set("Workflow deleted");
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isSaving.set(false);
    }
  }

  async runWorkflow() {
    const workflowId = this.selectedWorkflowId();
    if (!workflowId) {
      this.message.set("Save workflow before running");
      return;
    }

    this.revalidateWorkflow();
    if (this.hasWorkflowErrors()) {
      this.message.set("Resolve workflow validation errors before running");
      return;
    }

    const parsedInput = this.parseExecutionInput(this.executionInput());
    this.executionInputMessage.set(parsedInput.message);
    if (parsedInput.isError) {
      this.message.set(parsedInput.message);
      return;
    }

    this.isSaving.set(true);
    try {
      const result = await this.llmService.startWorkflow(
        workflowId,
        parsedInput.input,
      );
      const executionId = result.id || result.executionId;
      if (!executionId) {
        throw new Error(
          "Workflow execution response did not include an execution id",
        );
      }

      this.executionId.set(executionId);
      this.message.set(`Execution started: ${executionId}`);
      await this.refreshExecution();
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isSaving.set(false);
    }
  }

  async refreshExecution() {
    const id = this.executionId();
    if (!id) return;

    try {
      const [status, events] = await Promise.all([
        this.llmService.getWorkflowStatus(id),
        this.llmService.getWorkflowEvents(id),
      ]);
      this.executionStatus.set(status);
      this.executionEvents.set(events);
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : String(error));
    }
  }

  async resolveApproval(approvalId: string, approved: boolean) {
    try {
      await this.llmService.approveWorkflow(approvalId, approved);
      this.message.set(approved ? "Approval accepted" : "Approval rejected");
      await this.refreshExecution();
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : String(error));
    }
  }

  onExecutionInputChange(value: string) {
    this.executionInput.set(value);
    this.executionInputMessage.set(null);
  }

  toggleAdvancedConfig() {
    this.showAdvancedConfig.update((value) => !value);
  }

  iconFor(type: NodeType): string {
    if (type === "start") return "fas fa-play text-blue-400";
    if (type === "task") return "fas fa-cog text-emerald-400";
    if (type === "agent") return "fas fa-robot text-cyan-400";
    if (type === "decision") return "fas fa-code-branch text-amber-400";
    if (type === "approval") return "fas fa-user-check text-violet-400";
    return "fas fa-stop text-rose-400";
  }

  statusClass(status: string | undefined): string {
    if (
      status === "healthy" || status === "completed" || status === "approved"
    ) {
      return "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40";
    }
    if (
      status === "degraded" || status === "pending_approval" ||
      status === "pending"
    ) {
      return "bg-amber-500/20 text-amber-300 border border-amber-500/40";
    }
    if (status === "down" || status === "failed" || status === "rejected") {
      return "bg-rose-500/20 text-rose-300 border border-rose-500/40";
    }
    return "bg-slate-500/20 text-slate-300 border border-slate-500/40";
  }

  getConnectionPath(conn: WorkflowConnection): string {
    const source = this.nodes().find((node) => node.id === conn.source);
    const target = this.nodes().find((node) => node.id === conn.target);
    if (!source || !target) return "";

    const startX = source.x + 170;
    const startY = source.y + 42;
    const endX = target.x - 10;
    const endY = target.y + 42;

    const cp1x = startX + 50;
    const cp2x = endX - 50;

    return `M ${startX} ${startY} C ${cp1x} ${startY}, ${cp2x} ${endY}, ${endX} ${endY}`;
  }

  getDraftPath(): string {
    const draft = this.draftConnection();
    if (!draft) return "";
    return `M ${draft.x1} ${draft.y1} L ${draft.x2} ${draft.y2}`;
  }

  formatDate(value: string | number | undefined): string {
    if (!value) return "-";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "-";
    return date.toLocaleString();
  }

  workflowEventDetail(event: WorkflowEventResponse): string {
    const payload = event.payload;
    if (!payload) return "";

    const outputPreview = payload.outputPreview;
    if (typeof outputPreview === "string" && outputPreview.trim()) {
      return outputPreview;
    }

    const error = payload.error;
    if (typeof error === "string" && error.trim()) {
      return error;
    }

    const title = payload.title;
    if (typeof title === "string" && title.trim()) {
      return title;
    }

    return "";
  }

  private hasUnsavedChanges(): boolean {
    const current = JSON.stringify(
      this.snapshotForCompare(this.currentWorkflowPayload()),
    );
    const saved = this.lastSavedSnapshot();

    if (saved) {
      return current !== JSON.stringify(this.snapshotForCompare(saved));
    }

    return current !== JSON.stringify(this.defaultDraftSnapshot());
  }

  private defaultDraftSnapshot(): Partial<WorkflowDefinitionPayload> {
    return this.snapshotForCompare({
      name: "New Workflow",
      description: "",
      nodes: [
        {
          id: "start",
          type: "start",
          label: "Start",
          x: 140,
          y: 90,
          config: {},
        },
        { id: "end", type: "end", label: "End", x: 420, y: 90, config: {} },
      ],
      edges: [{ id: "conn_start_end", from: "start", to: "end" }],
      uiLayout: {
        nodes: [
          { id: "start", x: 140, y: 90 },
          { id: "end", x: 420, y: 90 },
        ],
      },
    });
  }

  private snapshotForCompare(
    workflow: Partial<WorkflowDefinitionPayload>,
  ): Partial<WorkflowDefinitionPayload> {
    const nodes = Array.isArray(workflow.nodes)
      ? workflow.nodes as WorkflowNodeDraft[]
      : [];
    const edges = Array.isArray(workflow.edges)
      ? workflow.edges as WorkflowEdgeDraft[]
      : [];

    const layoutNodesRaw =
      (workflow.uiLayout as { nodes?: unknown[] } | undefined)?.nodes;
    const layoutNodes = Array.isArray(layoutNodesRaw) ? layoutNodesRaw : [];
    const layoutById = new Map<string, { x?: number; y?: number }>();

    for (const rawNode of layoutNodes) {
      if (!rawNode || typeof rawNode !== "object") continue;
      const candidate = rawNode as Record<string, unknown>;
      const nodeId = typeof candidate.id === "string" ? candidate.id : "";
      if (!nodeId) continue;
      layoutById.set(nodeId, {
        x: typeof candidate.x === "number" ? candidate.x : undefined,
        y: typeof candidate.y === "number" ? candidate.y : undefined,
      });
    }

    const normalizedNodes = nodes
      .map((node, index) => {
        const id = typeof node.id === "string" && node.id.trim()
          ? node.id
          : `node_${index + 1}`;
        const layout = layoutById.get(id);
        const x = typeof node.x === "number" ? node.x : layout?.x ?? 0;
        const y = typeof node.y === "number" ? node.y : layout?.y ?? 0;
        return {
          id,
          type: this.safeNodeType(node.type) || "task",
          label: typeof node.label === "string" ? node.label : "",
          x,
          y,
          config: (node.config && typeof node.config === "object")
            ? node.config
            : {},
        };
      })
      .sort((a, b) => a.id.localeCompare(b.id));

    const normalizedEdges = edges
      .map((edge, index) => {
        const source = typeof edge.source === "string" && edge.source
          ? edge.source
          : typeof edge.from === "string"
          ? edge.from
          : "";
        const target = typeof edge.target === "string" && edge.target
          ? edge.target
          : typeof edge.to === "string"
          ? edge.to
          : "";
        return {
          id: (typeof edge.id === "string" && edge.id)
            ? edge.id
            : `edge_${index + 1}`,
          source,
          target,
          condition: typeof edge.condition === "string"
            ? edge.condition
            : undefined,
        };
      })
      .filter((edge) => edge.source && edge.target)
      .sort((a, b) => a.id.localeCompare(b.id));

    return {
      name: typeof workflow.name === "string" ? workflow.name.trim() : "",
      description: typeof workflow.description === "string"
        ? workflow.description.trim()
        : "",
      nodes: normalizedNodes,
      edges: normalizedEdges,
      uiLayout: {
        nodes: normalizedNodes.map((node) => ({
          id: node.id,
          x: node.x,
          y: node.y,
        })),
      },
      config: {},
    };
  }
  private currentWorkflowPayload(): Partial<WorkflowDefinitionPayload> {
    return {
      name: this.workflowName.trim(),
      description: this.workflowDescription.trim(),
      nodes: this.nodes().map((node) => ({
        id: node.id,
        type: node.type,
        label: node.label,
        config: node.config,
      })),
      edges: this.connections().map((conn) => ({
        id: conn.id,
        from: conn.source,
        to: conn.target,
        condition: conn.condition,
      })),
      uiLayout: {
        nodes: this.nodes().map((node) => ({
          id: node.id,
          x: node.x,
          y: node.y,
        })),
      },
      config: {},
    };
  }

  private loadWorkflowDefinition(workflow: Partial<WorkflowDefinitionPayload>) {
    this.workflowName = workflow.name || "Workflow";
    this.workflowDescription = workflow.description || "";

    const nodes = Array.isArray(workflow.nodes)
      ? workflow.nodes as WorkflowNodeDraft[]
      : [];
    const edges = Array.isArray(workflow.edges)
      ? workflow.edges as WorkflowEdgeDraft[]
      : [];

    const layoutNodesRaw =
      (workflow.uiLayout as { nodes?: unknown[] } | undefined)?.nodes;
    const layoutNodes = Array.isArray(layoutNodesRaw) ? layoutNodesRaw : [];
    const layoutById = new Map<string, { x?: number; y?: number }>();

    for (const rawNode of layoutNodes) {
      if (!rawNode || typeof rawNode !== "object") continue;
      const candidate = rawNode as Record<string, unknown>;
      const nodeId = candidate.id;
      if (typeof nodeId !== "string") continue;

      layoutById.set(nodeId, {
        x: typeof candidate.x === "number" ? candidate.x : undefined,
        y: typeof candidate.y === "number" ? candidate.y : undefined,
      });
    }

    const normalizedNodes = nodes.map((node, index) => {
      const id = typeof node.id === "string" && node.id.trim()
        ? node.id
        : `node_${index + 1}`;
      const type = this.safeNodeType(node.type) || "task";
      const label = typeof node.label === "string" && node.label.trim()
        ? node.label
        : typeof node.name === "string" && node.name.trim()
        ? node.name
        : `Node ${index + 1}`;

      const layout = layoutById.get(id);
      const x = typeof node.x === "number"
        ? node.x
        : layout?.x ?? 120 + (index % 4) * 220;
      const y = typeof node.y === "number"
        ? node.y
        : layout?.y ?? 90 + Math.floor(index / 4) * 130;
      const config = (node.config && typeof node.config === "object")
        ? node.config
        : {};

      return { id, type, x, y, label, config };
    });

    const normalizedConnections = edges
      .map((edge, index) => {
        const source = typeof edge.source === "string" && edge.source
          ? edge.source
          : typeof edge.from === "string"
          ? edge.from
          : "";
        const target = typeof edge.target === "string" && edge.target
          ? edge.target
          : typeof edge.to === "string"
          ? edge.to
          : "";

        return {
          id: (typeof edge.id === "string" && edge.id)
            ? edge.id
            : `conn_${index + 1}`,
          source,
          target,
          condition: typeof edge.condition === "string"
            ? edge.condition
            : undefined,
        };
      })
      .filter((edge) => edge.source && edge.target);

    if (normalizedNodes.length > 0) {
      this.nodes.set(normalizedNodes);
    }
    this.connections.set(normalizedConnections);
    this.selectedNodeId.set(null);
    this.selectedNodeConfig.set("{}");
    this.revalidateWorkflow();
  }

  private parseExecutionInput(
    raw: string,
  ): {
    input: Record<string, unknown>;
    message: string | null;
    isError: boolean;
  } {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { input: {}, message: null, isError: false };
    }

    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return {
          input: parsed as Record<string, unknown>,
          message: null,
          isError: false,
        };
      }

      return {
        input: { value: parsed },
        message: "Execution input JSON is not an object; wrapped in { value }",
        isError: false,
      };
    } catch {
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        return {
          input: {},
          message: "Execution input JSON is malformed",
          isError: true,
        };
      }

      return {
        input: { task: raw },
        message: "Execution input treated as plain task string",
        isError: false,
      };
    }
  }

  private extractApprovals(
    status: WorkflowStatusResponse | null,
  ): WorkflowApprovalView[] {
    if (!status || !Array.isArray(status.approvals)) return [];

    return status.approvals.map((approval, index) => {
      const candidate = approval as Record<string, unknown>;
      const id = typeof candidate.id === "string" && candidate.id
        ? candidate.id
        : `approval_${index + 1}`;
      const stepId = typeof candidate.stepId === "string" && candidate.stepId
        ? candidate.stepId
        : "unknown";
      const approvalStatus =
        typeof candidate.status === "string" && candidate.status
          ? candidate.status
          : "pending";
      return { id, stepId, status: approvalStatus };
    });
  }

  private revalidateWorkflow() {
    const result = this.validateWorkflow(this.currentWorkflowPayload());
    this.workflowErrors.set(result.errors);
    this.workflowWarnings.set(result.warnings);
  }

  private validateWorkflow(
    workflow: Partial<WorkflowDefinitionPayload>,
  ): WorkflowValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!workflow.name || !workflow.name.trim()) {
      errors.push("Workflow name is required");
    }

    const nodes = Array.isArray(workflow.nodes)
      ? workflow.nodes as WorkflowNodeDraft[]
      : null;
    const edges = Array.isArray(workflow.edges)
      ? workflow.edges as WorkflowEdgeDraft[]
      : null;

    if (!nodes) errors.push("Workflow requires nodes[] array");
    if (!edges) errors.push("Workflow requires edges[] array");
    if (!nodes || !edges) return { errors, warnings };

    const nodeIds = new Set<string>();
    const startIds: string[] = [];
    const endIds: string[] = [];

    for (const [index, node] of nodes.entries()) {
      const id = typeof node.id === "string" ? node.id.trim() : "";
      if (!id) {
        errors.push(`Node ${index + 1} is missing id`);
        continue;
      }
      if (nodeIds.has(id)) {
        errors.push(`Duplicate node id: ${id}`);
        continue;
      }
      nodeIds.add(id);

      const typeRaw = typeof node.type === "string"
        ? node.type.toLowerCase()
        : "task";
      if (
        !(typeRaw === "start" || typeRaw === "task" || typeRaw === "agent" ||
          typeRaw === "decision" || typeRaw === "approval" || typeRaw === "end")
      ) {
        errors.push(`Node ${id} has invalid type: ${typeRaw}`);
      }
      if (typeRaw === "start") startIds.push(id);
      if (typeRaw === "end") endIds.push(id);
    }

    if (startIds.length !== 1) {
      errors.push("Workflow must contain exactly one start node");
    }
    if (endIds.length !== 1) {
      errors.push("Workflow must contain exactly one end node");
    }

    for (const [index, edge] of edges.entries()) {
      const from = typeof edge.from === "string"
        ? edge.from
        : typeof edge.source === "string"
        ? edge.source
        : "";
      const to = typeof edge.to === "string"
        ? edge.to
        : typeof edge.target === "string"
        ? edge.target
        : "";

      if (!from || !to) {
        errors.push(`Edge ${index + 1} must include from/to or source/target`);
        continue;
      }

      if (!nodeIds.has(from)) {
        errors.push(`Edge ${index + 1} has unknown source node: ${from}`);
      }
      if (!nodeIds.has(to)) {
        errors.push(`Edge ${index + 1} has unknown target node: ${to}`);
      }
      if (from === to) {
        errors.push(`Edge ${index + 1} cannot be self-referential`);
      }
    }

    if (edges.length === 0) {
      warnings.push("Workflow has no edges; execution order may be ambiguous");
    }

    return { errors, warnings };
  }

  private safeNodeType(type: unknown): NodeType | null {
    if (
      type === "start" || type === "task" || type === "agent" ||
      type === "decision" || type === "approval" || type === "end"
    ) {
      return type;
    }
    return null;
  }

  private buildContextCreateWorkflow(): Partial<WorkflowDefinitionPayload> {
    return {
      name: "Task Workflow - Context Aware Create",
      description: "Context-driven creation workflow",
      nodes: [
        { id: "start", type: "start", label: "Start" },
        {
          id: "contextData",
          type: "task",
          label: "Fetch Context Data",
          config: {
            agentName: "research",
            promptTemplate: "Gather data for {{input.contextType}}",
          },
        },
        {
          id: "relevantInfo",
          type: "agent",
          label: "Fetch Relevant Info",
          config: {
            agentName: "research",
            orchestration: "group_chat",
            promptTemplate: "Collect info for {{input.contextType}}",
          },
        },
        {
          id: "analysis",
          type: "agent",
          label: "Design Task",
          config: {
            agentName: "analyst",
            promptTemplate:
              "Design using {{nodes.contextData}} and {{nodes.relevantInfo}}",
          },
        },
        {
          id: "review",
          type: "agent",
          label: "Review",
          config: {
            agentName: "reviewer",
            promptTemplate: "Review task {{nodes.analysis}}",
          },
        },
        { id: "approval", type: "approval", label: "Context Task Approval" },
        { id: "end", type: "end", label: "End" },
      ],
      edges: [
        { from: "start", to: "contextData" },
        { from: "start", to: "relevantInfo" },
        { from: "contextData", to: "analysis" },
        { from: "relevantInfo", to: "analysis" },
        { from: "analysis", to: "review" },
        { from: "review", to: "approval" },
        { from: "approval", to: "end" },
      ],
      uiLayout: {
        nodes: [
          { id: "start", x: 120, y: 100 },
          { id: "contextData", x: 360, y: 50 },
          { id: "relevantInfo", x: 360, y: 200 },
          { id: "analysis", x: 620, y: 125 },
          { id: "review", x: 860, y: 125 },
          { id: "approval", x: 620, y: 280 },
          { id: "end", x: 360, y: 280 },
        ],
      },
      config: {},
    };
  }
}
