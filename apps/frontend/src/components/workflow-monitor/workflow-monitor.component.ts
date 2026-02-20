import { Component, ChangeDetectionStrategy, signal, inject, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LlmService } from '../../services/llm.service';

interface WorkflowNode {
  id: string;
  label: string;
  type: 'start' | 'task' | 'decision' | 'approval' | 'end';
  status: 'pending' | 'running' | 'completed' | 'failed' | 'waiting_approval';
  x: number;
  y: number;
  result?: string;
}

interface WorkflowEdge {
  from: string;
  to: string;
  label?: string;
}

interface ApprovalItem {
  id: string;
  workflowId: string;
  nodeId: string;
  description: string;
  requestedAt: number;
  requestedBy: string;
  context?: string;
}

interface ExecutionEvent {
  timestamp: number;
  nodeId: string;
  event: string;
  details?: string;
}

@Component({
  selector: 'app-workflow-monitor',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule],
  template: `
    <div class="min-h-screen bg-gray-950 text-gray-100 p-6">
      <div class="max-w-6xl mx-auto">
        <!-- Header -->
        <div class="flex items-center justify-between mb-8">
          <div>
            <h1 class="text-2xl font-bold text-white">Workflow Monitor</h1>
            <p class="text-gray-400 mt-1">Visualize DAG execution, manage approvals, and track workflow history.</p>
          </div>
          <div class="flex gap-2">
            <button
              (click)="refreshWorkflow()"
              class="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium transition-colors"
            >
              Refresh
            </button>
          </div>
        </div>

        <!-- Error -->
        <div *ngIf="error()" class="mb-6 p-4 bg-red-900/30 border border-red-700 rounded-lg text-red-300 text-sm">
          {{ error() }}
        </div>

        <!-- DAG Visualization -->
        <section class="mb-10">
          <h2 class="text-lg font-semibold text-white mb-4">Workflow DAG</h2>
          <div
            class="bg-gray-900 border border-gray-800 rounded-lg p-6 relative overflow-auto"
            [style.minHeight.px]="dagHeight()"
          >
            <div *ngIf="nodes().length === 0" class="text-gray-600 text-sm text-center py-8">
              No active workflow. Start one from the Agent Dashboard.
            </div>

            <!-- Edges (CSS arrows) -->
            <svg
              *ngIf="nodes().length > 0"
              class="absolute inset-0 w-full h-full pointer-events-none"
              [attr.viewBox]="'0 0 ' + dagWidth() + ' ' + dagHeight()"
            >
              <defs>
                <marker id="arrowhead" markerWidth="10" markerHeight="7" refX="10" refY="3.5" orient="auto">
                  <polygon points="0 0, 10 3.5, 0 7" fill="#6b7280" />
                </marker>
              </defs>
              <line
                *ngFor="let edge of edges()"
                [attr.x1]="getNodeCenter(edge.from).x"
                [attr.y1]="getNodeCenter(edge.from).y + 20"
                [attr.x2]="getNodeCenter(edge.to).x"
                [attr.y2]="getNodeCenter(edge.to).y - 20"
                stroke="#4b5563"
                stroke-width="2"
                marker-end="url(#arrowhead)"
              />
            </svg>

            <!-- Nodes -->
            <div
              *ngFor="let node of nodes(); trackBy: trackNodeById"
              class="absolute rounded-lg border-2 px-4 py-2 text-center text-sm font-medium min-w-[120px] cursor-default"
              [style.left.px]="node.x"
              [style.top.px]="node.y"
              [ngClass]="getNodeClass(node)"
            >
              <div class="text-[10px] uppercase tracking-wider opacity-60 mb-0.5">{{ node.type }}</div>
              <div>{{ node.label }}</div>
              <div *ngIf="node.status === 'running'" class="mt-1">
                <div class="w-full h-1 bg-gray-700 rounded-full overflow-hidden">
                  <div class="h-full bg-blue-500 rounded-full animate-pulse" style="width: 60%"></div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Approval Queue -->
        <section class="mb-10">
          <h2 class="text-lg font-semibold text-white mb-4">
            Approval Queue
            <span *ngIf="approvals().length > 0" class="ml-2 px-2 py-0.5 bg-amber-900/50 text-amber-300 rounded-full text-xs">
              {{ approvals().length }}
            </span>
          </h2>
          <div *ngIf="approvals().length === 0" class="text-gray-600 text-sm">
            No pending approvals.
          </div>
          <div class="space-y-3">
            <div
              *ngFor="let approval of approvals(); trackBy: trackApprovalById"
              class="bg-gray-900 border border-amber-800/50 rounded-lg p-4"
            >
              <div class="flex items-start justify-between gap-4">
                <div class="flex-1">
                  <div class="text-xs font-mono text-gray-500 mb-1">{{ approval.workflowId }} / {{ approval.nodeId }}</div>
                  <p class="text-white font-medium">{{ approval.description }}</p>
                  <p *ngIf="approval.context" class="text-sm text-gray-400 mt-1">{{ approval.context }}</p>
                  <div class="text-xs text-gray-500 mt-2">
                    Requested by {{ approval.requestedBy }} at {{ formatDate(approval.requestedAt) }}
                  </div>
                </div>
                <div class="flex gap-2 shrink-0">
                  <button
                    (click)="handleApproval(approval.id, true)"
                    class="px-4 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded text-sm font-medium transition-colors"
                  >
                    Approve
                  </button>
                  <button
                    (click)="handleApproval(approval.id, false)"
                    class="px-4 py-2 bg-red-800 hover:bg-red-700 text-white rounded text-sm font-medium transition-colors"
                  >
                    Reject
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Execution Timeline -->
        <section>
          <h2 class="text-lg font-semibold text-white mb-4">Execution Timeline</h2>
          <div *ngIf="timeline().length === 0" class="text-gray-600 text-sm">
            No execution events yet.
          </div>
          <div class="relative">
            <div class="absolute left-4 top-0 bottom-0 w-0.5 bg-gray-800"></div>
            <div class="space-y-3 pl-10">
              <div
                *ngFor="let event of timeline()"
                class="relative"
              >
                <div class="absolute -left-[26px] top-1 w-3 h-3 rounded-full border-2 border-gray-700 bg-gray-900"></div>
                <div class="bg-gray-900 border border-gray-800 rounded-lg p-3">
                  <div class="flex items-center justify-between">
                    <span class="text-sm text-white font-medium">{{ event.event }}</span>
                    <span class="text-xs text-gray-500">{{ formatTime(event.timestamp) }}</span>
                  </div>
                  <div class="text-xs text-gray-400 mt-1">
                    Node: <span class="text-gray-300">{{ event.nodeId }}</span>
                  </div>
                  <div *ngIf="event.details" class="text-xs text-gray-500 mt-1">{{ event.details }}</div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; }
  `]
})
export class WorkflowMonitorComponent implements OnInit, OnDestroy {
  private llmService = inject(LlmService);
  private pollInterval: ReturnType<typeof setInterval> | null = null;

  nodes = signal<WorkflowNode[]>([]);
  edges = signal<WorkflowEdge[]>([]);
  approvals = signal<ApprovalItem[]>([]);
  timeline = signal<ExecutionEvent[]>([]);
  error = signal<string | null>(null);

  dagWidth = signal(800);
  dagHeight = signal(400);

  // Active workflow tracking
  activeWorkflowId = signal<string | null>(null);

  ngOnInit() {
    this.refreshWorkflow();
    // Poll for updates every 5 seconds
    this.pollInterval = setInterval(() => {
      if (this.activeWorkflowId()) {
        this.pollStatus();
      }
    }, 5000);
  }

  ngOnDestroy() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
    }
  }

  async refreshWorkflow() {
    this.error.set(null);
    // If we have an active workflow, poll its status
    const wfId = this.activeWorkflowId();
    if (wfId) {
      await this.pollStatus();
    }
  }

  private async pollStatus() {
    const wfId = this.activeWorkflowId();
    if (!wfId) return;

    try {
      const status = await this.llmService.getWorkflowStatus(wfId);
      if (status) {
        const nodes = this.parseNodes(status.nodes);
        if (nodes.length > 0 || Array.isArray(status.nodes)) this.nodes.set(nodes);

        const edges = this.parseEdges(status.edges);
        if (edges.length > 0 || Array.isArray(status.edges)) this.edges.set(edges);

        const approvals = this.parseApprovals(status.approvals);
        if (approvals.length > 0 || Array.isArray(status.approvals)) this.approvals.set(approvals);

        const timeline = this.parseTimeline(status.timeline);
        if (timeline.length > 0 || Array.isArray(status.timeline)) this.timeline.set(timeline);
        this.recalcDagDimensions();
      }
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'Failed to fetch workflow status');
    }
  }

  async handleApproval(approvalId: string, approved: boolean) {
    try {
      await this.llmService.approveWorkflow(approvalId, approved);
      // Remove from local list
      this.approvals.update(list => list.filter(a => a.id !== approvalId));
      // Add timeline event
      this.timeline.update(list => [{
        timestamp: Date.now(),
        nodeId: approvalId,
        event: approved ? 'Approved' : 'Rejected',
      }, ...list]);
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'Failed to process approval');
    }
  }

  getNodeCenter(nodeId: string): { x: number; y: number } {
    const node = this.nodes().find(n => n.id === nodeId);
    if (!node) return { x: 0, y: 0 };
    return { x: node.x + 60, y: node.y + 20 };
  }

  getNodeClass(node: WorkflowNode): string {
    const base = 'bg-gray-900 ';
    switch (node.status) {
      case 'running': return base + 'border-blue-500 text-blue-300';
      case 'completed': return base + 'border-emerald-600 text-emerald-300';
      case 'failed': return base + 'border-red-600 text-red-300';
      case 'waiting_approval': return base + 'border-amber-500 text-amber-300';
      default: return base + 'border-gray-700 text-gray-400';
    }
  }


  private parseNodes(nodes: unknown): WorkflowNode[] {
    if (!Array.isArray(nodes)) return [];

    return nodes
      .map((node, index) => {
        if (!node || typeof node !== 'object') return null;
        const value = node as Record<string, unknown>;

        const id = typeof value.id === 'string' && value.id ? value.id : `node_${index + 1}`;
        const label = typeof value.label === 'string' && value.label
          ? value.label
          : typeof value.name === 'string' && value.name
            ? value.name
            : id;

        const typeValue = value.type;
        const type: WorkflowNode['type'] =
          typeValue === 'start' || typeValue === 'task' || typeValue === 'decision' ||
          typeValue === 'approval' || typeValue === 'end'
            ? typeValue
            : 'task';

        const statusValue = value.status;
        const status: WorkflowNode['status'] =
          statusValue === 'pending' || statusValue === 'running' || statusValue === 'completed' ||
          statusValue === 'failed' || statusValue === 'waiting_approval'
            ? statusValue
            : 'pending';

        const x = typeof value.x === 'number' ? value.x : 80 + (index % 4) * 180;
        const y = typeof value.y === 'number' ? value.y : 80 + Math.floor(index / 4) * 120;
        const result = typeof value.result === 'string' ? value.result : undefined;

        return { id, label, type, status, x, y, result };
      })
      .filter((node) => node !== null) as WorkflowNode[];
  }

  private parseEdges(edges: unknown): WorkflowEdge[] {
    if (!Array.isArray(edges)) return [];

    return edges
      .map((edge) => {
        if (!edge || typeof edge !== 'object') return null;
        const value = edge as Record<string, unknown>;
        const from = typeof value.from === 'string'
          ? value.from
          : typeof value.source === 'string'
            ? value.source
            : '';
        const to = typeof value.to === 'string'
          ? value.to
          : typeof value.target === 'string'
            ? value.target
            : '';
        if (!from || !to) return null;

        return {
          from,
          to,
          label: typeof value.label === 'string' ? value.label : undefined,
        };
      })
      .filter((edge) => edge !== null) as WorkflowEdge[];
  }

  private parseApprovals(approvals: unknown): ApprovalItem[] {
    if (!Array.isArray(approvals)) return [];

    return approvals
      .map((approval, index) => {
        if (!approval || typeof approval !== 'object') return null;
        const value = approval as Record<string, unknown>;
        const id = typeof value.id === 'string' && value.id ? value.id : `approval_${index + 1}`;

        return {
          id,
          workflowId: typeof value.workflowId === 'string' ? value.workflowId : this.activeWorkflowId() || '',
          nodeId: typeof value.nodeId === 'string' ? value.nodeId : id,
          description: typeof value.description === 'string' ? value.description : 'Approval required',
          requestedAt: typeof value.requestedAt === 'number' ? value.requestedAt : Date.now(),
          requestedBy: typeof value.requestedBy === 'string' ? value.requestedBy : 'system',
          context: typeof value.context === 'string' ? value.context : undefined,
        };
      })
      .filter((approval) => approval !== null) as ApprovalItem[];
  }

  private parseTimeline(timeline: unknown): ExecutionEvent[] {
    if (!Array.isArray(timeline)) return [];

    return timeline
      .map((event, index) => {
        if (!event || typeof event !== 'object') return null;
        const value = event as Record<string, unknown>;
        return {
          timestamp: typeof value.timestamp === 'number' ? value.timestamp : Date.now() + index,
          nodeId: typeof value.nodeId === 'string' ? value.nodeId : 'unknown',
          event: typeof value.event === 'string'
            ? value.event
            : typeof value.eventType === 'string'
              ? value.eventType
              : 'event',
          details: typeof value.details === 'string' ? value.details : undefined,
        };
      })
      .filter((event) => event !== null) as ExecutionEvent[];
  }
  private recalcDagDimensions() {
    const ns = this.nodes();
    if (ns.length === 0) return;
    const maxX = Math.max(...ns.map(n => n.x)) + 180;
    const maxY = Math.max(...ns.map(n => n.y)) + 80;
    this.dagWidth.set(Math.max(800, maxX));
    this.dagHeight.set(Math.max(300, maxY));
  }

  trackNodeById(_index: number, node: WorkflowNode): string {
    return node.id;
  }

  trackApprovalById(_index: number, approval: ApprovalItem): string {
    return approval.id;
  }

  formatDate(timestamp: number): string {
    if (!timestamp) return 'N/A';
    return new Date(timestamp).toLocaleString('en-US', {
      month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  }

  formatTime(timestamp: number): string {
    if (!timestamp) return '';
    return new Date(timestamp).toLocaleTimeString('en-US', {
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  }
}



