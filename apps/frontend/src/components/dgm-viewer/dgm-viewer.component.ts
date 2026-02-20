import {
  ChangeDetectionStrategy,
  Component,
  computed,
  HostListener,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import {
  DGMAgentPayload,
  DGMBaseAgentPayload,
  DGMIterationPayload,
  DGMRunPayload,
  DGMRunSummaryPayload,
  LlmService,
} from "../../services/llm.service";
import {
  registerWebMCPTools,
  type WebMCPToolDescriptor,
} from "../../services/webmcp-hook";

@Component({
  selector: "app-dgm-viewer",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="fixed inset-0 bg-black/60 z-50 flex items-center justify-center backdrop-blur-sm" (click)="close()">
      <div
        class="bg-[--bg-secondary] w-[1240px] h-[760px] rounded-xl shadow-2xl overflow-hidden border border-[--border-color] flex flex-col"
        (click)="$event.stopPropagation()"
      >
        <div class="h-16 border-b border-[--border-color] flex items-center justify-between px-6 bg-[--bg-secondary]">
          <div>
            <h3 class="text-lg font-semibold text-[--text-primary]">Darwin Godel Machine</h3>
            <p class="text-xs text-[--text-tertiary]">Self-evolution control plane</p>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <button (click)="refresh()" class="text-xs px-3 py-1.5 rounded border border-[--border-color] text-[--text-secondary] hover:bg-[--subtle-bg]" [disabled]="isBusy()">Refresh</button>
            <button (click)="toggleAutoRefresh()" class="text-xs px-3 py-1.5 rounded border flex items-center gap-1.5"
              [class.border-emerald-500]="autoRefresh()" [class.text-emerald-300]="autoRefresh()"
              [class.border-[--border-color]]="!autoRefresh()" [class.text-[--text-secondary]]="!autoRefresh()"
              title="Auto-refresh every 5s when run is active">
              @if (autoRefresh()) { <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span> } Live
            </button>
            @if (selectedRunId) {
              <button (click)="exportJson()" class="text-xs px-3 py-1.5 rounded border border-[--border-color] text-[--text-secondary] hover:bg-[--subtle-bg]">Export JSON</button>
              <button (click)="exportCsv()" class="text-xs px-3 py-1.5 rounded border border-[--border-color] text-[--text-secondary] hover:bg-[--subtle-bg]">Export CSV</button>
            }
            <button (click)="startBatchRun()" [disabled]="isBusy() || !newRunBaseAgentPath.trim()" class="text-xs px-3 py-1.5 rounded border border-[--border-color] text-[--text-secondary] hover:bg-[--subtle-bg] disabled:opacity-40" [title]="'Start ' + batchRunCount + ' parallel runs'">
              Batch ({{ batchRunCount }})
            </button>
            @if (currentRun()) {
              @if (currentRun()?.status === 'paused') {
                <button (click)="resume()" class="text-xs px-3 py-1.5 rounded bg-[--button-primary-bg] hover:bg-[--button-primary-hover-bg] text-[--text-on-primary]" [disabled]="isBusy()">Resume Evolution</button>
              } @else if (currentRun()?.status === 'running' || currentRun()?.status === 'pending') {
                <button (click)="pause()" class="text-xs px-3 py-1.5 rounded border border-[--border-color] text-[--text-secondary] hover:bg-[--subtle-bg]" [disabled]="isBusy()">Pause Evolution</button>
              }
              @if (currentRun()?.status === 'running' || currentRun()?.status === 'pending' || currentRun()?.status === 'paused') {
                <button (click)="stop()" class="text-xs px-3 py-1.5 rounded border border-rose-500/50 text-rose-300 hover:bg-rose-500/10" [disabled]="isBusy()">Stop</button>
              }
            }
            <button (click)="close()" class="text-[--text-tertiary] hover:text-[--text-primary] transition-colors p-2 rounded-lg hover:bg-[--subtle-bg]">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
              </svg>
            </button>
          </div>
        </div>

        <div class="flex-1 overflow-y-auto p-6 bg-[--body-bg]">
          <div class="space-y-4">
            @if (error()) {
              <div class="bg-rose-500/10 border border-rose-500/30 rounded-md px-3 py-2 text-sm text-rose-300">{{ error() }}</div>
            }

            <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-4 space-y-3">
              <div class="grid grid-cols-1 md:grid-cols-[2fr,1fr,1fr,1fr,1fr] gap-3">
                <div>
                  <label class="text-xs text-[--text-secondary] block mb-1">Base Agent Path</label>
                  <input [(ngModel)]="newRunBaseAgentPath" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm" placeholder="agents/base_agent" />
                </div>
                <div>
                  <label class="text-xs text-[--text-secondary] block mb-1">Iterations</label>
                  <input [(ngModel)]="newRunIterations" type="number" min="1" max="500" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm" />
                </div>
                <div>
                  <label class="text-xs text-[--text-secondary] block mb-1">Population</label>
                  <input [(ngModel)]="newRunPopulation" type="number" min="1" max="100" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm" />
                </div>
                <div>
                  <label class="text-xs text-[--text-secondary] block mb-1">Budget (USD)</label>
                  <input [(ngModel)]="newRunBudget" type="number" min="1" step="1" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm" />
                </div>
                <div class="flex items-end">
                  <button (click)="startRun()" [disabled]="isBusy() || !newRunBaseAgentPath.trim()" class="w-full px-3 py-2 rounded bg-[--button-primary-bg] hover:bg-[--button-primary-hover-bg] disabled:opacity-50 text-[--text-on-primary] text-sm font-semibold">
                    Start Run
                  </button>
                </div>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-[1.3fr,1fr,1fr,1fr] gap-3">
                <div>
                  <label class="text-xs text-[--text-secondary] block mb-1">Seed Agents Root</label>
                  <div class="flex gap-2">
                    <input [(ngModel)]="baseAgentRoot" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm" placeholder="agents" />
                    <button (click)="loadBaseAgents()" class="px-3 py-2 rounded border border-[--border-color] text-xs">Scan</button>
                  </div>
                </div>
                <div>
                  <label class="text-xs text-[--text-secondary] block mb-1">Seed Agent</label>
                  <select [(ngModel)]="selectedBaseAgentPath" (ngModelChange)="onSelectBaseAgent($event)" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm">
                    <option value="">Custom path</option>
                    @for (seed of baseAgents(); track seed.path) {
                      <option [value]="seed.path">{{ seed.name }}{{ seed.hasEntryPoint ? '' : ' (no entrypoint)' }}</option>
                    }
                  </select>
                </div>
                <div>
                  <label class="text-xs text-[--text-secondary] block mb-1">Selection Strategy</label>
                  <select [(ngModel)]="newRunSelectionStrategy" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm">
                    <option value="fitness_proportional">fitness_proportional</option>
                    <option value="uniform">uniform</option>
                    <option value="tournament">tournament</option>
                    <option value="novelty_weighted">novelty_weighted</option>
                  </select>
                </div>
                <div>
                  <label class="text-xs text-[--text-secondary] block mb-1">Stage Sizes</label>
                  <input [(ngModel)]="newRunStageSizes" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm" placeholder="2,10,30" />
                </div>
              </div>

              <div class="flex items-center justify-between gap-2">
                <button (click)="showAdvancedConfig.set(!showAdvancedConfig())" class="text-xs px-3 py-1.5 rounded border border-[--border-color]">
                  {{ showAdvancedConfig() ? 'Hide' : 'Show' }} Advanced Config
                </button>
                <div class="text-[11px] text-[--text-tertiary]" *ngIf="currentRun() as run">
                  Budget: {{ run.totalCostUsd | number:'1.2-2' }} / {{ run.budgetLimitUsd || newRunBudget | number:'1.2-2' }}
                </div>
              </div>

              @if (showAdvancedConfig()) {
                <div class="grid grid-cols-1 md:grid-cols-4 xl:grid-cols-6 gap-3 pt-2 border-t border-[--border-color]">
                  <div>
                    <label class="text-xs text-[--text-secondary] block mb-1">Model</label>
                    <input [(ngModel)]="newRunModel" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                  </div>
                  <div>
                    <label class="text-xs text-[--text-secondary] block mb-1">Self Modify Model</label>
                    <input [(ngModel)]="newRunSelfModifyModel" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                  </div>
                  <div>
                    <label class="text-xs text-[--text-secondary] block mb-1">Temperature</label>
                    <input [(ngModel)]="newRunTemperature" type="number" min="0" max="2" step="0.1" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                  </div>
                  <div>
                    <label class="text-xs text-[--text-secondary] block mb-1">Parallel Workers</label>
                    <input [(ngModel)]="newRunParallelWorkers" type="number" min="1" max="64" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                  </div>
                  <div>
                    <label class="text-xs text-[--text-secondary] block mb-1">Promotion Threshold</label>
                    <input [(ngModel)]="newRunPromotionThreshold" type="number" min="0" max="1" step="0.05" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                  </div>
                  <div>
                    <label class="text-xs text-[--text-secondary] block mb-1">TopN Full Eval</label>
                    <input [(ngModel)]="newRunTopNForFullEval" type="number" min="1" max="100" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                  </div>
                  <div>
                    <label class="text-xs text-[--text-secondary] block mb-1">Sandbox Timeout</label>
                    <input [(ngModel)]="newRunSandboxTimeoutMs" type="number" min="1000" step="1000" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                  </div>
                  <div>
                    <label class="text-xs text-[--text-secondary] block mb-1">Sandbox Memory</label>
                    <input [(ngModel)]="newRunSandboxMemoryMb" type="number" min="128" step="64" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                  </div>
                  <div>
                    <label class="text-xs text-[--text-secondary] block mb-1">Archive Path</label>
                    <input [(ngModel)]="newRunArchiveBasePath" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                  </div>
                  <div>
                    <label class="text-xs text-[--text-secondary] block mb-1">Max Archive Size</label>
                    <input [(ngModel)]="newRunMaxArchiveSize" type="number" min="10" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                  </div>
                  <div>
                    <label class="text-xs text-[--text-secondary] block mb-1">Cost/Eval</label>
                    <input [(ngModel)]="newRunCostPerEvalEstimate" type="number" min="0" step="0.001" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                  </div>
                  <div class="flex flex-col justify-center gap-1 text-xs text-[--text-secondary]">
                    <label><input type="checkbox" [(ngModel)]="newRunStoreDiffs" class="mr-1" />Store diffs</label>
                    <label><input type="checkbox" [(ngModel)]="newRunStoreEvalLogs" class="mr-1" />Store eval logs</label>
                    <label><input type="checkbox" [(ngModel)]="newRunSandboxNetworkEnabled" class="mr-1" />Network</label>
                  </div>
                </div>
              }
            </div>

            <div class="grid grid-cols-1 xl:grid-cols-[300px,1fr] gap-4">
              <aside class="bg-[--card-bg] border border-[--border-color] rounded-lg overflow-hidden">
                <div class="p-3 border-b border-[--border-color] space-y-2">
                  <select [(ngModel)]="selectedRunId" (ngModelChange)="onSelectRun($event)" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm">
                    <option value="">Select run</option>
                    @for (run of runs(); track run.id) {
                      <option [value]="run.id">{{ run.id }} • {{ run.status }}</option>
                    }
                  </select>
                  <input [(ngModel)]="agentFilter" class="w-full px-2 py-2 rounded bg-[--search-input-bg] border border-[--border-color] text-sm" placeholder="Filter agents..." />
                </div>

                <div class="max-h-[560px] overflow-y-auto">
                  @for (agent of filteredAgents(); track agent.id) {
                    <button (click)="selectedAgentId.set(agent.id)" class="w-full text-left px-3 py-3 border-b border-[--border-color]/60 hover:bg-[--subtle-bg]" [class.bg-[--subtle-bg]]="selectedAgentId() === agent.id">
                      <div class="flex items-center justify-between">
                        <div class="font-medium text-sm">{{ shortId(agent.id) }}</div>
                        <span class="text-[10px] px-1.5 py-0.5 rounded border" [class]="agent.isValid ? 'border-emerald-500/50 text-emerald-300' : 'border-rose-500/50 text-rose-300'">
                          {{ agent.isValid ? 'valid' : 'invalid' }}
                        </span>
                      </div>
                      <div class="text-xs text-[--text-tertiary] mt-1">Gen {{ agent.generation }} • {{ (agent.fitness * 100) | number:'1.1-1' }}%</div>
                      <div class="text-xs text-[--text-secondary] mt-1 truncate">{{ proposalSummary(agent) }}</div>
                    </button>
                  }
                </div>
              </aside>

                <section class="space-y-4 h-full flex flex-col overflow-hidden">
                  <!-- DASHBOARD VIEW -->
                  @if (viewMode() === 'dashboard') {
                    <div class="grid grid-cols-1 md:grid-cols-5 gap-3 shrink-0" *ngIf="currentRun() as run">
                      <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-3">
                        <div class="text-xs text-[--text-tertiary] uppercase">Status</div>
                        <div class="text-xl mt-1">{{ run.status }}</div>
                      </div>
                      <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-3">
                        <div class="text-xs text-[--text-tertiary] uppercase">Population</div>
                        <div class="text-xl mt-1">{{ agents().length }}</div>
                      </div>
                      <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-3">
                        <div class="text-xs text-[--text-tertiary] uppercase">Cost (USD)</div>
                        <div class="text-xl mt-1">{{ run.totalCostUsd | number:'1.2-2' }}</div>
                      </div>
                      <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-3">
                        <div class="text-xs text-[--text-tertiary] uppercase">Iteration</div>
                        <div class="text-xl mt-1">{{ run.currentIteration }} / {{ run.totalIterations || newRunIterations }}</div>
                      </div>
                      <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-3">
                        <div class="text-xs text-[--text-tertiary] uppercase">Budget Left</div>
                        <div class="text-xl mt-1">{{ budgetRemaining() | number:'1.2-2' }}</div>
                      </div>
                    </div>

                    <!-- Fitness Sparkline Chart -->
                    @if (fitnessHistory().length > 1) {
                      <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-3 shrink-0">
                        <div class="text-xs text-[--text-tertiary] uppercase mb-2">Fitness Timeline</div>
                        <svg [attr.viewBox]="'0 0 ' + fitnessHistory().length * 12 + ' 48'" class="w-full h-12" preserveAspectRatio="none">
                          <polyline
                            [attr.points]="fitnessSvgPoints()"
                            fill="none" stroke="var(--accent-color)" stroke-width="1.5" stroke-linejoin="round"
                          />
                          @for (pt of fitnessSvgDots(); track $index) {
                            <circle [attr.cx]="pt.x" [attr.cy]="pt.y" r="2" fill="var(--accent-color)" />
                          }
                        </svg>
                        <div class="flex justify-between text-[10px] text-[--text-tertiary] mt-1">
                          <span>Gen 0</span>
                          <span>Best: {{ (bestFitnessScore() * 100) | number:'1.1-1' }}%</span>
                          <span>Gen {{ fitnessHistory().length - 1 }}</span>
                        </div>
                      </div>
                    }

                    <div class="flex-1 bg-[--card-bg] border border-[--border-color] rounded-lg p-4 flex flex-col items-center justify-center text-[--text-tertiary]">
                      <div class="text-lg font-medium mb-2">Select an agent to view details</div>
                      <p class="text-sm">Choose an agent from the sidebar list to inspect its code, iterations, and lineage.</p>
                    </div>
                  }

                  <!-- AGENT VIEW -->
                  <div class="bg-[--card-bg] border border-[--border-color] rounded-lg p-4 flex-1 flex flex-col overflow-hidden" *ngIf="viewMode() === 'agent' && selectedAgent() as agent">
                    <div class="flex items-center gap-3 mb-4 border-b border-[--border-color] pb-3">
                      <button (click)="selectedAgentId.set(null)" class="p-1.5 rounded hover:bg-[--subtle-bg] text-[--text-secondary]">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18"></path></svg>
                      </button>
                      <div class="flex-1">
                        <div class="flex items-center gap-2">
                          <h2 class="text-xl font-bold">{{ shortId(agent.id) }}</h2>
                          <span class="text-[10px] px-1.5 py-0.5 rounded border" [class]="agent.isValid ? 'border-emerald-500/50 text-emerald-300' : 'border-rose-500/50 text-rose-300'">
                            {{ agent.isValid ? 'valid' : 'invalid' }}
                          </span>
                        </div>
                        <div class="text-xs text-[--text-tertiary] flex items-center gap-3 mt-0.5">
                          <span>Parent: {{ agent.parentId ? shortId(agent.parentId) : 'root' }}</span>
                          <span>Gen: {{ agent.generation }}</span>
                          <span>Fitness: {{ (agent.fitness * 100) | number:'1.1-1' }}%</span>
                          <span *ngIf="agent.parentId === null" class="italic text-[--accent-color]">Seed Agent</span>
                        </div>
                      </div>
                    </div>
                    <div class="flex items-center gap-1 text-xs mb-3 border-b border-[--border-color]">
                      <button (click)="activeTab.set('overview')" class="px-3 py-2 border-b-2 transition-colors" [class.border-[--accent-color]]="activeTab()==='overview'" [class.text-[--text-primary]]="activeTab()==='overview'" [class.border-transparent]="activeTab()!=='overview'" [class.text-[--text-secondary]]="activeTab()!=='overview'">Overview</button>
                      <button (click)="activeTab.set('lineage')" class="px-3 py-2 border-b-2 transition-colors" [class.border-[--accent-color]]="activeTab()==='lineage'" [class.text-[--text-primary]]="activeTab()==='lineage'" [class.border-transparent]="activeTab()!=='lineage'" [class.text-[--text-secondary]]="activeTab()!=='lineage'">Lineage</button>
                      <button (click)="activeTab.set('iterations')" class="px-3 py-2 border-b-2 transition-colors" [class.border-[--accent-color]]="activeTab()==='iterations'" [class.text-[--text-primary]]="activeTab()==='iterations'" [class.border-transparent]="activeTab()!=='iterations'" [class.text-[--text-secondary]]="activeTab()!=='iterations'">Iterations</button>
                      <button (click)="activeTab.set('diff')" class="px-3 py-2 border-b-2 transition-colors" [class.border-[--accent-color]]="activeTab()==='diff'" [class.text-[--text-primary]]="activeTab()==='diff'" [class.border-transparent]="activeTab()!=='diff'" [class.text-[--text-secondary]]="activeTab()!=='diff'">Code Diff</button>
                      <button (click)="activeTab.set('logs')" class="px-3 py-2 border-b-2 transition-colors" [class.border-[--accent-color]]="activeTab()==='logs'" [class.text-[--text-primary]]="activeTab()==='logs'" [class.border-transparent]="activeTab()!=='logs'" [class.text-[--text-secondary]]="activeTab()!=='logs'">Logs</button>
                      <button (click)="activeTab.set('test')" class="px-3 py-2 border-b-2 transition-colors" [class.border-[--accent-color]]="activeTab()==='test'" [class.text-[--text-primary]]="activeTab()==='test'" [class.border-transparent]="activeTab()!=='test'" [class.text-[--text-secondary]]="activeTab()!=='test'">Test Agents</button>
                    </div>

                    <div class="flex-1 overflow-y-auto min-h-0">

                  @if (activeTab() === 'overview') {
                    <div class="space-y-3">
                      <div class="text-sm text-[--text-secondary]">{{ proposalSummary(agent) }}</div>
                      <div class="space-y-2" *ngIf="runSummary()?.stageProgress?.length">
                        @for (stage of runSummary()?.stageProgress || []; track stage.stage) {
                          <div>
                            <div class="flex justify-between text-xs mb-1 text-[--text-secondary]"><span>{{ stage.stage }}</span><span>{{ stage.passed }}/{{ stage.total }}</span></div>
                            <div class="h-2 rounded bg-[--search-input-bg] overflow-hidden">
                              <div class="h-full bg-[--accent-color]" [style.width.%]="stage.total ? (stage.passed / stage.total) * 100 : 0"></div>
                            </div>
                          </div>
                        }
                      </div>
                    </div>
                  }

                  @if (activeTab() === 'lineage') {
                    <div class="max-h-[340px] overflow-y-auto space-y-2">
                      @for (lineageAgent of lineageAgents(); track lineageAgent.id) {
                        <div class="border border-[--border-color] rounded p-2 text-xs">
                          <div class="flex items-center justify-between">
                            <span class="font-medium">{{ shortId(lineageAgent.id) }}</span>
                            <span class="text-[--text-tertiary]">Gen {{ lineageAgent.generation }}</span>
                          </div>
                          <div class="text-[--text-secondary] mt-1">Parent {{ lineageAgent.parentId ? shortId(lineageAgent.parentId) : 'root' }}</div>
                        </div>
                      }
                    </div>
                  }

                  @if (activeTab() === 'iterations') {
                    <div class="space-y-2">
                      <div class="flex items-center gap-2">
                        <label class="text-xs text-[--text-secondary]">Limit</label>
                        <input [(ngModel)]="iterationLimit" type="number" min="1" max="1000" class="w-20 px-2 py-1 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                        <button (click)="reloadIterations()" class="text-xs px-2 py-1 rounded border border-[--border-color]">Reload</button>
                      </div>
                      <div class="max-h-[300px] overflow-y-auto border border-[--border-color] rounded">
                        @for (row of iterations(); track row.id) {
                          <div class="px-2 py-1.5 border-b border-[--border-color]/60 text-xs">
                            <div class="flex items-center justify-between cursor-pointer hover:bg-[--subtle-bg] rounded p-1 -mx-1" (click)="toggleIteration(row.id)">
                              <div class="flex items-center gap-2">
                                <span class="text-[--text-secondary]">{{ expandedIterationId() === row.id ? '▼' : '▶' }}</span>
                                <span>#{{ row.iteration_number || '-' }} • {{ row.status || 'unknown' }}</span>
                              </div>
                              <span class="text-[--text-tertiary]">{{ formatDate(row.created_at || '') }}</span>
                            </div>
                            <div class="text-[--text-secondary] mt-1 truncate pl-6">{{ iterationSummary(row) }}</div>
                            
                            @if (expandedIterationId() === row.id) {
                              <div class="mt-2 pl-6 space-y-2 border-l-2 border-[--border-color] ml-2">
                                @if (row.error) {
                                  <div class="text-rose-300 bg-rose-500/10 p-2 rounded whitespace-pre-wrap font-mono">{{ row.error }}</div>
                                }
                                @if (row.proposal) {
                                  <div class="bg-[--search-input-bg] p-2 rounded">
                                    <div class="text-[--text-tertiary] mb-1">Proposal</div>
                                    <pre class="whitespace-pre-wrap font-mono text-[10px]">{{ row.proposal | json }}</pre>
                                  </div>
                                }
                                @if (row.diff) {
                                  <div class="bg-[--search-input-bg] p-2 rounded">
                                    <div class="text-[--text-tertiary] mb-1">Diff</div>
                                    <pre class="whitespace-pre-wrap font-mono text-[10px] overflow-x-auto">{{ row.diff }}</pre>
                                  </div>
                                }
                              </div>
                            }
                          </div>
                        }
                      </div>
                    </div>
                  }

                  @if (activeTab() === 'diff') {
                    <div class="max-h-[340px] overflow-y-auto bg-[--search-input-bg] border border-[--border-color] rounded">
                      @if (selectedAgentDiff()) {
                        @for (line of diffLines(); track $index) {
                          <div class="px-3 py-0.5 font-mono text-xs whitespace-pre leading-relaxed"
                            [class.bg-emerald-950]="line.startsWith('+')"
                            [class.text-emerald-300]="line.startsWith('+')"
                            [class.bg-rose-950]="line.startsWith('-')"
                            [class.text-rose-300]="line.startsWith('-')"
                            [class.text-[--text-tertiary]]="line.startsWith('@@')"
                            [class.text-[--text-secondary]]="!line.startsWith('+') && !line.startsWith('-') && !line.startsWith('@@')"
                          >{{ line }}</div>
                        }
                      } @else {
                        <div class="p-3 text-xs text-[--text-tertiary]">No diff captured for this agent yet.</div>
                      }
                    </div>
                  }

                  @if (activeTab() === 'test') {
                    <div class="space-y-3">
                      <div class="grid grid-cols-[140px,1fr] gap-2">
                        <div>
                          <label class="text-xs text-[--text-secondary] block mb-1">Agent Type</label>
                          <select [(ngModel)]="agentTestType" class="w-full px-2 py-1.5 rounded bg-[--search-input-bg] border border-[--border-color] text-sm">
                            <option value="web_search">WebSearch</option>
                            <option value="deep_search">DeepSearch</option>
                            <option value="research">Research</option>
                            <option value="architect">Architect</option>
                            <option value="analyst">Analyst</option>
                            <option value="executor">Executor</option>
                            <option value="reviewer">Reviewer</option>
                          </select>
                        </div>
                        <div>
                          <label class="text-xs text-[--text-secondary] block mb-1">Task</label>
                          <input [(ngModel)]="agentTestTask" class="w-full px-2 py-1.5 rounded bg-[--search-input-bg] border border-[--border-color] text-sm" placeholder="Describe the task for the agent..." />
                        </div>
                      </div>
                      <button (click)="executeAgentTest()" [disabled]="agentTestBusy() || !agentTestTask.trim()" class="text-xs px-4 py-2 rounded bg-[--button-primary-bg] hover:bg-[--button-primary-hover-bg] text-[--text-on-primary] disabled:opacity-40">
                        {{ agentTestBusy() ? 'Running...' : 'Run Agent' }}
                      </button>
                      @if (agentTestError()) {
                        <div class="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded px-3 py-2">{{ agentTestError() }}</div>
                      }
                      @if (agentTestResult()) {
                        <div class="border border-[--border-color] rounded bg-[--search-input-bg] max-h-[240px] overflow-y-auto">
                          <pre class="text-xs p-3 whitespace-pre-wrap text-[--text-secondary]">{{ agentTestResult() | json }}</pre>
                        </div>
                      }
                    </div>
                  }

                  @if (activeTab() === 'logs') {
                    <div class="space-y-2">
                      <div class="flex items-center gap-2 flex-wrap">
                        <select [(ngModel)]="logKindFilter" class="px-2 py-1 rounded bg-[--search-input-bg] border border-[--border-color] text-xs">
                          <option value="all">all</option>
                          <option value="iterations">iterations</option>
                          <option value="evaluations">evaluations</option>
                        </select>
                        <input [(ngModel)]="logQuery" class="px-2 py-1 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" placeholder="Filter text" />
                        <label class="text-xs text-[--text-secondary]">Limit</label>
                        <input [(ngModel)]="logLimit" type="number" min="1" max="500" class="w-20 px-2 py-1 rounded bg-[--search-input-bg] border border-[--border-color] text-xs" />
                        <button (click)="reloadLogs()" class="text-xs px-2 py-1 rounded border border-[--border-color]">Reload</button>
                      </div>

                      <div class="max-h-[300px] overflow-y-auto space-y-2">
                        @for (row of filteredLogRows(); track row.id) {
                          <div class="border border-[--border-color] rounded p-2 text-xs">
                            <div class="flex justify-between text-[--text-secondary]"><span>{{ row.kind }}</span><span>{{ formatDate(row.createdAt) }}</span></div>
                            <div class="text-[--text-primary] mt-1">{{ row.message }}</div>
                          </div>
                        }
                      </div>
                    </div>
                  }
                  </div> <!-- End scrollable content -->
                  </div> <!-- End Agent View -->
                </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class DgmViewerComponent implements OnInit, OnDestroy {
  private llmService = inject(LlmService);

  runs = signal<DGMRunPayload[]>([]);
  runSummary = signal<DGMRunSummaryPayload | null>(null);
  agents = signal<DGMAgentPayload[]>([]);
  lineage = signal<DGMAgentPayload[]>([]);
  iterations = signal<DGMIterationPayload[]>([]);
  baseAgents = signal<DGMBaseAgentPayload[]>([]);
  logs = signal<
    {
      iterations: Record<string, unknown>[];
      evaluations: Record<string, unknown>[];
    }
  >({ iterations: [], evaluations: [] });

  selectedRunId = "";
  selectedAgentId = signal<string | null>(null);
  viewMode = computed(() => this.selectedAgentId() ? "agent" : "dashboard");
  activeTab = signal<
    "overview" | "lineage" | "iterations" | "diff" | "logs" | "test"
  >("overview");
  expandedIterationId = signal<string | null>(null);

  agentFilter = "";
  logQuery = "";
  logKindFilter: "all" | "iterations" | "evaluations" = "all";
  logLimit = 200;
  iterationLimit = 200;

  baseAgentRoot = "agents";
  selectedBaseAgentPath = "";

  newRunBaseAgentPath = "agents/base_agent";
  newRunIterations = 50;
  newRunPopulation = 10;
  newRunBudget = 10;

  showAdvancedConfig = signal(false);
  newRunModel = "";
  newRunSelfModifyModel = "";
  newRunTemperature = 1.0;
  newRunParallelWorkers = 1;
  newRunSelectionStrategy:
    | "fitness_proportional"
    | "uniform"
    | "tournament"
    | "novelty_weighted" = "fitness_proportional";
  newRunStageSizes = "2,10,30";
  newRunPromotionThreshold = 0.4;
  newRunTopNForFullEval = 2;
  newRunSandboxTimeoutMs = 120000;
  newRunSandboxMemoryMb = 512;
  newRunSandboxNetworkEnabled = false;
  newRunArchiveBasePath = "agents/archive";
  newRunMaxArchiveSize = 500;
  newRunStoreDiffs = true;
  newRunStoreEvalLogs = true;
  newRunCostPerEvalEstimate = 0;

  isBusy = signal(false);
  error = signal<string | null>(null);
  private webmcpCleanup: (() => void) | null = null;
  currentRun = computed(() => this.runSummary()?.run || null);

  // Auto-refresh
  autoRefresh = signal(false);
  private autoRefreshTimer: ReturnType<typeof setInterval> | null = null;

  // Batch run
  batchRunCount = 2;

  // Agent testing
  agentTestType = "analyst";
  agentTestTask = "";
  agentTestResult = signal<unknown | null>(null);
  agentTestBusy = signal(false);
  agentTestError = signal<string | null>(null);

  budgetRemaining = computed(() => {
    const run = this.currentRun();
    if (!run) return 0;
    const limit = Number(run.budgetLimitUsd ?? this.newRunBudget);
    return Math.max(0, limit - Number(run.totalCostUsd || 0));
  });

  // Fitness timeline — one point per generation (max fitness per generation)
  fitnessHistory = computed(() => {
    const agentList = this.agents();
    if (agentList.length === 0) return [];
    const byGen = new Map<number, number>();
    for (const a of agentList) {
      const gen = a.generation ?? 0;
      const prev = byGen.get(gen) ?? 0;
      if (a.fitness > prev) byGen.set(gen, a.fitness);
    }
    const gens = [...byGen.keys()].sort((a, b) => a - b);
    return gens.map((g) => byGen.get(g) ?? 0);
  });

  bestFitnessScore = computed(() => {
    const h = this.fitnessHistory();
    return h.length > 0 ? Math.max(...h) : 0;
  });

  fitnessSvgPoints = computed(() => {
    const h = this.fitnessHistory();
    if (h.length === 0) return "";
    const w = h.length * 12;
    return h
      .map((v, i) => `${(i / (h.length - 1 || 1)) * w},${48 - v * 44}`)
      .join(" ");
  });

  fitnessSvgDots = computed(() => {
    const h = this.fitnessHistory();
    if (h.length === 0) return [];
    const w = h.length * 12;
    return h.map((v, i) => ({
      x: (i / (h.length - 1 || 1)) * w,
      y: 48 - v * 44,
    }));
  });

  // Diff lines for color-coded view
  diffLines = computed(() => {
    const diff = this.selectedAgentDiff();
    return diff ? diff.split("\n") : [];
  });

  filteredAgents = computed(() => {
    const q = this.agentFilter.trim().toLowerCase();
    const all = [...this.agents()].sort((a, b) => b.fitness - a.fitness);
    if (!q) return all;
    return all.filter((agent) =>
      agent.id.toLowerCase().includes(q) ||
      this.proposalSummary(agent).toLowerCase().includes(q)
    );
  });

  lineageAgents = computed(() => {
    const source = this.lineage().length > 0 ? this.lineage() : this.agents();
    return [...source].sort((a, b) => {
      if (a.generation !== b.generation) return a.generation - b.generation;
      return b.fitness - a.fitness;
    });
  });

  filteredLogRows = computed(() => {
    const query = this.logQuery.trim().toLowerCase();
    return this.combinedLogRows().filter((row) => {
      if (this.logKindFilter !== "all") {
        const prefix = this.logKindFilter === "iterations"
          ? "iteration:"
          : "eval:";
        if (!row.kind.startsWith(prefix)) return false;
      }

      if (!query) return true;
      return row.kind.toLowerCase().includes(query) ||
        row.message.toLowerCase().includes(query);
    });
  });

  selectedAgent = computed(() => {
    const id = this.selectedAgentId();
    if (!id) return null;
    return this.agents().find((agent) => agent.id === id) || null;
  });
  constructor() {
    const tools: WebMCPToolDescriptor[] = [
      {
        name: "dgm_viewer_get_state",
        description: "Get DGM viewer state and selected run metadata.",
        handler: () => ({
          selectedRunId: this.selectedRunId,
          runsCount: this.runs().length,
          agentsCount: this.agents().length,
          isBusy: this.isBusy(),
          activeTab: this.activeTab(),
          currentRunStatus: this.currentRun()?.status || null,
          budgetRemaining: this.budgetRemaining(),
        }),
      },
      {
        name: "dgm_viewer_refresh",
        description: "Refresh DGM runs and selected run details.",
        handler: async () => {
          await this.refresh();
          return {
            success: true,
            selectedRunId: this.selectedRunId,
            runsCount: this.runs().length,
          };
        },
      },
      {
        name: "dgm_viewer_select_run",
        description: "Select and load a DGM run by id.",
        inputSchema: {
          type: "object",
          properties: { runId: { type: "string" } },
          required: ["runId"],
        },
        handler: async (args) => {
          const runId = String(args?.["runId"] ?? "").trim();
          if (!runId) return { error: "runId is required" };
          await this.onSelectRun(runId);
          return { success: true, runId };
        },
      },
      {
        name: "dgm_viewer_start_run",
        description: "Start a DGM run with optional base agent path override.",
        inputSchema: {
          type: "object",
          properties: { baseAgentPath: { type: "string" } },
        },
        handler: async (args) => {
          const baseAgentPath = String(args?.["baseAgentPath"] ?? "").trim();
          if (baseAgentPath) {
            this.newRunBaseAgentPath = baseAgentPath;
          }
          await this.startRun();
          return { success: true, selectedRunId: this.selectedRunId };
        },
      },
      {
        name: "dgm_viewer_pause",
        description: "Pause selected DGM run.",
        handler: async () => {
          await this.pause();
          return { success: true, selectedRunId: this.selectedRunId };
        },
      },
      {
        name: "dgm_viewer_resume",
        description: "Resume selected DGM run.",
        handler: async () => {
          await this.resume();
          return { success: true, selectedRunId: this.selectedRunId };
        },
      },
      {
        name: "dgm_viewer_stop",
        description: "Stop selected DGM run.",
        handler: async () => {
          await this.stop();
          return { success: true, selectedRunId: this.selectedRunId };
        },
      },
      {
        name: "dgm_viewer_load_base_agents",
        description: "Scan and load base agents from configured root path.",
        handler: async () => {
          await this.loadBaseAgents();
          return {
            success: true,
            baseAgents: this.baseAgents().map((row) => ({
              path: row.path,
              name: row.name,
            })),
          };
        },
      },
    ];

    this.webmcpCleanup = registerWebMCPTools(tools);
  }

  ngOnDestroy(): void {
    this.webmcpCleanup?.();
    this.webmcpCleanup = null;
    if (this.autoRefreshTimer !== null) {
      clearInterval(this.autoRefreshTimer);
      this.autoRefreshTimer = null;
    }
  }

  @HostListener("document:keydown.escape")
  onEscapeKey() {
    this.close();
  }

  ngOnInit(): void {
    this.refresh();
  }

  close(): void {
    this.llmService.isDgmOpen.set(false);
  }

  toggleIteration(id: string): void {
    if (this.expandedIterationId() === id) {
      this.expandedIterationId.set(null);
    } else {
      this.expandedIterationId.set(id);
    }
  }

  async loadBaseAgents(): Promise<void> {
    try {
      const basePath = this.baseAgentRoot.trim().length > 0
        ? this.baseAgentRoot.trim()
        : undefined;
      const agents = await this.llmService.getDGMBaseAgents(basePath);
      this.baseAgents.set(agents);

      if (agents.length > 0 && !this.selectedBaseAgentPath) {
        const defaultSeed = agents.find((item) => item.hasEntryPoint) ||
          agents[0];
        this.selectedBaseAgentPath = defaultSeed.path;
        this.newRunBaseAgentPath = defaultSeed.path;
      }
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  onSelectBaseAgent(path: string): void {
    this.selectedBaseAgentPath = path || "";
    if (this.selectedBaseAgentPath) {
      this.newRunBaseAgentPath = this.selectedBaseAgentPath;
    }
  }

  async refresh(): Promise<void> {
    this.isBusy.set(true);
    this.error.set(null);

    try {
      const runs = await this.llmService.listDGMRuns(30);
      this.runs.set(runs);

      if (!this.selectedRunId && runs.length > 0) {
        this.selectedRunId = runs[0].id;
      }

      if (this.selectedRunId) {
        await this.loadRun(this.selectedRunId);
      } else {
        this.resetRunData();
      }
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isBusy.set(false);
    }
  }

  async onSelectRun(runId: string): Promise<void> {
    this.selectedRunId = runId;
    if (!runId) {
      this.resetRunData();
      return;
    }

    this.isBusy.set(true);
    this.error.set(null);
    try {
      await this.loadRun(runId);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isBusy.set(false);
    }
  }

  private async loadRun(runId: string): Promise<void> {
    const [summary, agents, logs, lineage, iterations] = await Promise.all([
      this.llmService.getDGMRun(runId),
      this.llmService.listDGMAgents(runId),
      this.llmService.getDGMLogs(runId, this.logLimit),
      this.llmService.getDGMTree(runId),
      this.llmService.getDGMIterations(runId, this.iterationLimit),
    ]);

    this.runSummary.set(summary);
    this.agents.set(agents);
    this.logs.set(logs);
    this.lineage.set(lineage);
    this.iterations.set(iterations);

    if (!this.selectedAgentId() && agents.length > 0) {
      this.selectedAgentId.set(agents[0].id);
    }
  }

  private resetRunData(): void {
    this.runSummary.set(null);
    this.agents.set([]);
    this.logs.set({ iterations: [], evaluations: [] });
    this.lineage.set([]);
    this.iterations.set([]);
    this.selectedAgentId.set(null);
  }

  async reloadLogs(): Promise<void> {
    if (!this.selectedRunId) return;
    try {
      const logs = await this.llmService.getDGMLogs(
        this.selectedRunId,
        Math.max(1, Math.min(this.logLimit, 500)),
      );
      this.logs.set(logs);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  async reloadIterations(): Promise<void> {
    if (!this.selectedRunId) return;
    try {
      const iterations = await this.llmService.getDGMIterations(
        this.selectedRunId,
        Math.max(1, Math.min(this.iterationLimit, 1000)),
      );
      this.iterations.set(iterations);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }
  async startRun(): Promise<void> {
    this.isBusy.set(true);
    this.error.set(null);
    try {
      const started = await this.llmService.startDGMRun(
        this.newRunBaseAgentPath,
        {
          model: this.newRunModel.trim() || undefined,
          selfModifyModel: this.newRunSelfModifyModel.trim() || undefined,
          temperature: this.newRunTemperature,
          maxIterations: this.newRunIterations,
          populationSize: this.newRunPopulation,
          budgetMaxDollars: this.newRunBudget,
          maxCostUsd: this.newRunBudget,
          parallelWorkers: this.newRunParallelWorkers,
          selectionStrategy: this.newRunSelectionStrategy,
          stageSizes: this.parseStageSizes(),
          promotionThreshold: this.newRunPromotionThreshold,
          topNForFullEval: this.newRunTopNForFullEval,
          sandboxConfig: {
            timeoutMs: this.newRunSandboxTimeoutMs,
            memoryLimitMb: this.newRunSandboxMemoryMb,
            networkEnabled: this.newRunSandboxNetworkEnabled,
          },
          archiveBasePath: this.newRunArchiveBasePath.trim() || undefined,
          maxArchiveSize: this.newRunMaxArchiveSize,
          storeDiffs: this.newRunStoreDiffs,
          storeEvalLogs: this.newRunStoreEvalLogs,
          costPerEvalEstimate: this.newRunCostPerEvalEstimate,
        },
      );
      this.selectedRunId = started.runId;
      await this.refresh();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isBusy.set(false);
    }
  }
  async pause(): Promise<void> {
    if (!this.selectedRunId) return;
    this.isBusy.set(true);
    this.error.set(null);
    try {
      await this.llmService.pauseDGMRun(this.selectedRunId);
      await this.refresh();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isBusy.set(false);
    }
  }

  async resume(): Promise<void> {
    if (!this.selectedRunId) return;
    this.isBusy.set(true);
    this.error.set(null);
    try {
      await this.llmService.resumeDGMRun(this.selectedRunId);
      await this.refresh();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isBusy.set(false);
    }
  }

  async stop(): Promise<void> {
    if (!this.selectedRunId) return;
    this.isBusy.set(true);
    this.error.set(null);
    try {
      await this.llmService.stopDGMRun(this.selectedRunId);
      await this.refresh();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.isBusy.set(false);
    }
  }
  toggleAutoRefresh(): void {
    const next = !this.autoRefresh();
    this.autoRefresh.set(next);
    if (next) {
      this.autoRefreshTimer = setInterval(async () => {
        const status = this.currentRun()?.status;
        if (status === "running" || status === "pending") {
          await this.refresh();
        }
      }, 5000);
    } else {
      if (this.autoRefreshTimer !== null) {
        clearInterval(this.autoRefreshTimer);
        this.autoRefreshTimer = null;
      }
    }
  }

  exportJson(): void {
    const summary = this.runSummary();
    if (!summary) return;
    const data = {
      run: this.currentRun(),
      agents: this.agents(),
      iterations: this.iterations(),
      logs: this.logs(),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dgm-run-${this.selectedRunId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  exportCsv(): void {
    const agents = this.agents();
    if (agents.length === 0) return;
    const headers = ["id", "generation", "fitness", "isValid", "parentId"];
    const rows = agents.map((a) =>
      [
        a.id,
        a.generation,
        a.fitness.toFixed(4),
        a.isValid ? "true" : "false",
        a.parentId ?? "",
      ].join(",")
    );
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dgm-agents-${this.selectedRunId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async startBatchRun(): Promise<void> {
    const count = Math.max(1, Math.min(10, this.batchRunCount));
    this.isBusy.set(true);
    this.error.set(null);
    try {
      const promises = Array.from(
        { length: count },
        () =>
          this.llmService.startDGMRun(this.newRunBaseAgentPath, {
            maxIterations: this.newRunIterations,
            populationSize: this.newRunPopulation,
            budgetMaxDollars: this.newRunBudget,
            selectionStrategy: this.newRunSelectionStrategy,
          }),
      );
      const results = await Promise.allSettled(promises);
      const succeeded = results.filter((r) => r.status === "fulfilled").length;
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed > 0) {
        this.error.set(`Batch: ${succeeded} started, ${failed} failed`);
      }
      await this.refresh();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.isBusy.set(false);
    }
  }

  async executeAgentTest(): Promise<void> {
    if (!this.agentTestTask.trim()) return;
    this.agentTestBusy.set(true);
    this.agentTestError.set(null);
    this.agentTestResult.set(null);
    try {
      const result = await this.llmService.executeAgent(
        this.agentTestType,
        this.agentTestTask.trim(),
      );
      this.agentTestResult.set(result);
    } catch (err) {
      this.agentTestError.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.agentTestBusy.set(false);
    }
  }

  selectedAgentDiff(): string {
    const agent = this.selectedAgent();
    if (!agent) return "";

    const row = this.logs().iterations.find((entry) =>
      String(entry["child_agent_id"] || "") === agent.id &&
      typeof entry["diff"] === "string"
    );

    return row?.["diff"] ? String(row["diff"]) : "";
  }

  private combinedLogRows(): Array<
    { id: string; kind: string; message: string; createdAt: string }
  > {
    const iterationRows = this.logs().iterations
      .slice(0, this.logLimit)
      .map((entry) => ({
        id: String(entry["id"]),
        kind: `iteration:${String(entry["status"] || "unknown")}`,
        message: String(
          entry["error"] || entry["proposal"] || "Iteration event",
        ),
        createdAt: String(entry["created_at"] || new Date().toISOString()),
      }));

    const evaluationRows = this.logs().evaluations
      .slice(0, this.logLimit)
      .map((entry) => ({
        id: String(entry["id"]),
        kind: `eval:${String(entry["stage"] || "unknown")}`,
        message: `task ${String(entry["task_id"] || "?")} • score ${
          Number(entry["score"] || 0).toFixed(2)
        } • ${entry["success"] ? "pass" : "fail"}`,
        createdAt: String(entry["created_at"] || new Date().toISOString()),
      }));

    return [...iterationRows, ...evaluationRows]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  iterationSummary(iteration: DGMIterationPayload): string {
    const proposal = iteration.proposal;
    if (proposal && typeof proposal === "object") {
      const summary = (proposal as Record<string, unknown>)["summary"];
      if (typeof summary === "string" && summary.trim().length > 0) {
        return summary;
      }
    }

    if (typeof iteration.error === "string" && iteration.error.trim()) {
      return iteration.error;
    }

    if (typeof iteration.diff === "string" && iteration.diff.trim()) {
      return "Diff captured";
    }

    return "Iteration event";
  }

  private parseStageSizes(): number[] {
    const values = this.newRunStageSizes
      .split(",")
      .map((item) => Number(item.trim()))
      .filter((item) => Number.isFinite(item) && item > 0)
      .map((item) => Math.floor(item));

    return values.length > 0 ? values : [10, 50, 200];
  }
  proposalSummary(agent: DGMAgentPayload): string {
    const metadata = agent.metadata || {};
    const proposal = metadata["proposal"];
    if (proposal && typeof proposal === "object") {
      const summary = (proposal as Record<string, unknown>)["summary"];
      if (typeof summary === "string" && summary.trim().length > 0) {
        return summary;
      }
    }
    return `Agent generation ${agent.generation}`;
  }

  shortId(value: string): string {
    if (!value) return "-";
    return value.length > 12 ? `${value.slice(0, 12)}...` : value;
  }

  formatDate(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "-";
    return date.toLocaleString();
  }
}
