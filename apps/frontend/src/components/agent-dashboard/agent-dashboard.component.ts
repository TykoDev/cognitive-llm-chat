import { Component, ChangeDetectionStrategy, signal, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AgentDefinitionPayload, LlmService } from '../../services/llm.service';

interface Agent {
  id: string;
  name: string;
  type: string;
  description: string;
  status: 'idle' | 'busy' | 'error';
  capabilities: string[];
}

interface Orchestration {
  id: string;
  type: 'group_chat' | 'magnetic_one' | 'custom';
  status: 'running' | 'completed' | 'failed' | 'paused';
  agents: string[];
  startedAt: number;
  completedAt?: number;
  task: string;
  result?: string;
}

@Component({
  selector: 'app-agent-dashboard',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="min-h-screen bg-gray-950 text-gray-100 p-6">
      <div class="max-w-6xl mx-auto">
        <!-- Header -->
        <div class="flex items-center justify-between mb-8">
          <div>
            <h1 class="text-2xl font-bold text-white">Agent Dashboard</h1>
            <p class="text-gray-400 mt-1">Manage AI agents and multi-agent orchestrations.</p>
          </div>
          <button
            (click)="refreshAgents()"
            class="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium transition-colors"
          >
            Refresh
          </button>
        </div>

        <!-- Error -->
        <div *ngIf="error()" class="mb-6 p-4 bg-red-900/30 border border-red-700 rounded-lg text-red-300 text-sm">
          {{ error() }}
        </div>

        <!-- Available Agents -->
        <section class="mb-10">
          <h2 class="text-lg font-semibold text-white mb-4">Available Agents</h2>
          <div *ngIf="isLoading()" class="text-gray-500 text-sm">Loading agents...</div>
          <div *ngIf="!isLoading() && agents().length === 0" class="text-gray-600 text-sm">
            No agents registered. Configure agents in the backend.
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div
              *ngFor="let agent of agents(); trackBy: trackAgentById"
              class="bg-gray-900 border border-gray-800 rounded-lg p-5 hover:border-gray-700 transition-colors"
            >
              <div class="flex items-start justify-between mb-3">
                <h3 class="font-semibold text-white">{{ agent.name }}</h3>
                <span
                  class="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider"
                  [ngClass]="getStatusClass(agent.status)"
                >
                  {{ agent.status }}
                </span>
              </div>
              <p class="text-sm text-gray-400 mb-3">{{ agent.description }}</p>
              <div class="text-xs text-gray-500 mb-2">Type: <span class="text-gray-300">{{ agent.type }}</span></div>
              <div class="flex flex-wrap gap-1">
                <span
                  *ngFor="let cap of agent.capabilities"
                  class="px-2 py-0.5 bg-gray-800 text-gray-400 rounded text-[10px]"
                >
                  {{ cap }}
                </span>
              </div>
              <div class="mt-4 flex gap-2">
                <button
                  (click)="executeAgentTask(agent)"
                  [disabled]="agent.status === 'busy'"
                  class="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 disabled:bg-gray-700 disabled:cursor-not-allowed text-white rounded text-xs font-medium transition-colors"
                >
                  Execute Task
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- Quick Workflow Launchers -->
        <section class="mb-10">
          <h2 class="text-lg font-semibold text-white mb-4">Start Workflow</h2>
          <div class="flex flex-wrap gap-4">
            <div class="bg-gray-900 border border-gray-800 rounded-lg p-5 flex-1 min-w-[280px]">
              <h3 class="font-semibold text-white mb-2">GroupChat</h3>
              <p class="text-sm text-gray-400 mb-4">
                Start a multi-agent group chat where agents collaborate through structured conversation.
              </p>
              <input
                type="text"
                [(ngModel)]="groupChatTask"
                placeholder="Describe the task..."
                class="w-full bg-gray-800 border border-gray-700 rounded px-3 py-2 text-sm text-white placeholder-gray-500 mb-3 focus:outline-none focus:border-indigo-500"
              />
              <button
                (click)="startGroupChat()"
                [disabled]="!groupChatTask.trim() || isStarting()"
                class="px-4 py-2 bg-blue-700 hover:bg-blue-600 disabled:bg-gray-700 disabled:cursor-not-allowed text-white rounded text-sm font-medium transition-colors"
              >
                {{ isStarting() ? 'Starting...' : 'Start GroupChat' }}
              </button>
            </div>

            <div class="bg-gray-900 border border-gray-800 rounded-lg p-5 flex-1 min-w-[280px]">
              <h3 class="font-semibold text-white mb-2">MagneticOne</h3>
              <p class="text-sm text-gray-400 mb-4">
                Launch a MagneticOne orchestration with dynamic agent coordination and task decomposition.
              </p>
              <input
                type="text"
                [(ngModel)]="magneticOneTask"
                placeholder="Describe the task..."
                class="w-full bg-gray-800 border border-gray-700 rounded px-3 py-2 text-sm text-white placeholder-gray-500 mb-3 focus:outline-none focus:border-indigo-500"
              />
              <button
                (click)="startMagneticOne()"
                [disabled]="!magneticOneTask.trim() || isStarting()"
                class="px-4 py-2 bg-purple-700 hover:bg-purple-600 disabled:bg-gray-700 disabled:cursor-not-allowed text-white rounded text-sm font-medium transition-colors"
              >
                {{ isStarting() ? 'Starting...' : 'Start MagneticOne' }}
              </button>
            </div>
          </div>
        </section>

        <!-- Active Orchestrations -->
        <section class="mb-10">
          <h2 class="text-lg font-semibold text-white mb-4">Orchestrations</h2>
          <div *ngIf="orchestrations().length === 0" class="text-gray-600 text-sm">
            No active orchestrations.
          </div>
          <div class="space-y-3">
            <div
              *ngFor="let orch of orchestrations(); trackBy: trackOrchById"
              class="bg-gray-900 border border-gray-800 rounded-lg p-4"
            >
              <div class="flex items-start justify-between mb-2">
                <div>
                  <span class="text-xs font-mono text-gray-500">{{ orch.id }}</span>
                  <h3 class="font-medium text-white">{{ orch.task }}</h3>
                </div>
                <span
                  class="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider"
                  [ngClass]="getOrchStatusClass(orch.status)"
                >
                  {{ orch.status }}
                </span>
              </div>
              <div class="flex items-center gap-4 text-xs text-gray-500">
                <span>Type: <span class="text-gray-300">{{ orch.type }}</span></span>
                <span>Agents: <span class="text-gray-300">{{ orch.agents.join(', ') }}</span></span>
                <span>Started {{ formatDate(orch.startedAt) }}</span>
              </div>
              <div *ngIf="orch.result" class="mt-3 p-3 bg-gray-800 rounded text-sm text-gray-300">
                {{ orch.result }}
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
export class AgentDashboardComponent implements OnInit {
  private llmService = inject(LlmService);

  agents = signal<Agent[]>([]);
  orchestrations = signal<Orchestration[]>([]);
  isLoading = signal(false);
  isStarting = signal(false);
  error = signal<string | null>(null);

  groupChatTask = '';
  magneticOneTask = '';

  ngOnInit() {
    this.refreshAgents();
  }

  async refreshAgents() {
    this.isLoading.set(true);
    this.error.set(null);
    try {
      const agents = await this.llmService.getAgents();
      this.agents.set((agents || []).map((agent) => this.toAgentView(agent)));
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load agents');
    } finally {
      this.isLoading.set(false);
    }
  }

  async executeAgentTask(agent: Agent) {
    const task = prompt(`Enter task for ${agent.name}:`);
    if (!task) return;

    try {
      const result = await this.llmService.executeAgent(agent.name, task);
      if (result) {
        const executionId = typeof result.executionId === 'string' ? result.executionId : crypto.randomUUID();
        const output = result.output;
        this.orchestrations.update(list => [{
          id: executionId,
          type: 'custom',
          status: 'completed',
          agents: [agent.name],
          startedAt: Date.now(),
          completedAt: Date.now(),
          task,
          result: typeof output === 'string' ? output : JSON.stringify(output),
        }, ...list]);
      }
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'Agent execution failed');
    }
  }

  async startGroupChat() {
    if (!this.groupChatTask.trim()) return;
    this.isStarting.set(true);
    this.error.set(null);
    try {
      const result = await this.llmService.startWorkflow('group_chat', { task: this.groupChatTask });
      if (result) {
        this.orchestrations.update(list => [{
          id: result.executionId || result.id || crypto.randomUUID(),
          type: 'group_chat',
          status: 'running',
          agents: result.agents || [],
          startedAt: Date.now(),
          task: this.groupChatTask,
        }, ...list]);
        this.groupChatTask = '';
      }
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'Failed to start GroupChat');
    } finally {
      this.isStarting.set(false);
    }
  }

  async startMagneticOne() {
    if (!this.magneticOneTask.trim()) return;
    this.isStarting.set(true);
    this.error.set(null);
    try {
      const result = await this.llmService.startWorkflow('magnetic_one', { task: this.magneticOneTask });
      if (result) {
        this.orchestrations.update(list => [{
          id: result.executionId || result.id || crypto.randomUUID(),
          type: 'magnetic_one',
          status: 'running',
          agents: result.agents || [],
          startedAt: Date.now(),
          task: this.magneticOneTask,
        }, ...list]);
        this.magneticOneTask = '';
      }
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'Failed to start MagneticOne');
    } finally {
      this.isStarting.set(false);
    }
  }
  private toAgentView(agent: AgentDefinitionPayload): Agent {
    return {
      id: agent.id,
      name: agent.displayName || agent.name || agent.id,
      type: agent.type || 'specialist',
      description: agent.description || 'No description provided.',
      status: agent.status === 'busy' || agent.status === 'error' ? agent.status : 'idle',
      capabilities: Array.isArray(agent.capabilities) ? agent.capabilities : [],
    };
  }

  trackAgentById(_index: number, agent: Agent): string {
    return agent.id;
  }

  trackOrchById(_index: number, orch: Orchestration): string {
    return orch.id;
  }

  getStatusClass(status: string): string {
    switch (status) {
      case 'idle': return 'bg-gray-700 text-gray-300';
      case 'busy': return 'bg-amber-900/50 text-amber-300';
      case 'error': return 'bg-red-900/50 text-red-300';
      default: return 'bg-gray-700 text-gray-300';
    }
  }

  getOrchStatusClass(status: string): string {
    switch (status) {
      case 'running': return 'bg-blue-900/50 text-blue-300';
      case 'completed': return 'bg-emerald-900/50 text-emerald-300';
      case 'failed': return 'bg-red-900/50 text-red-300';
      case 'paused': return 'bg-amber-900/50 text-amber-300';
      default: return 'bg-gray-700 text-gray-300';
    }
  }

  formatDate(timestamp: number): string {
    if (!timestamp) return 'N/A';
    return new Date(timestamp).toLocaleTimeString('en-US', {
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  }
}




