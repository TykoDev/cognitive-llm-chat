import { Component, ChangeDetectionStrategy, Input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';

export interface LoopIteration {
  iteration: number;
  hiddenState: string;  // summary of hidden state
  output: string;       // intermediate output text
  jsd: number;          // Jensen-Shannon Divergence
  confidence: number;   // model confidence at this step
  tokensUsed: number;
  durationMs: number;
}

export interface ThoughtTrace {
  id: string;
  totalIterations: number;
  converged: boolean;
  finalJsd: number;
  convergenceThreshold: number;
  iterations: LoopIteration[];
}

@Component({
  selector: 'app-thought-trace',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule],
  template: `
    <!-- Inline mode (for chat bubbles) -->
    <div *ngIf="inline; else fullView" class="mt-2">
      <button
        (click)="expanded.set(!expanded())"
        class="flex items-center gap-1.5 text-xs text-indigo-400 hover:text-indigo-300 transition-colors"
      >
        <span class="font-mono">{{ trace.totalIterations }} loops</span>
        <span *ngIf="trace.converged" class="text-emerald-400">converged</span>
        <span *ngIf="!trace.converged" class="text-amber-400">max iterations</span>
        <span class="text-gray-600">JSD: {{ trace.finalJsd | number:'1.4-4' }}</span>
        <span class="text-gray-500">{{ expanded() ? 'Hide' : 'Show' }}</span>
      </button>

      <div *ngIf="expanded()" class="mt-2 space-y-1.5 border-l-2 border-indigo-900/50 pl-3">
        <div
          *ngFor="let iter of trace.iterations; trackBy: trackByIteration"
          class="text-xs"
        >
          <div class="flex items-center gap-2">
            <span class="font-mono text-gray-500 w-6">L{{ iter.iteration }}</span>
            <div class="flex-1 h-1 bg-gray-800 rounded-full overflow-hidden">
              <div
                class="h-full rounded-full transition-all"
                [ngClass]="getJsdBarClass(iter.jsd)"
                [style.width.%]="(1 - iter.jsd) * 100"
              ></div>
            </div>
            <span class="font-mono text-gray-500 w-12 text-right">{{ iter.jsd | number:'1.4-4' }}</span>
            <span class="font-mono text-gray-600 w-10 text-right">{{ iter.durationMs }}ms</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Full view (standalone page) -->
    <ng-template #fullView>
      <div class="min-h-screen bg-gray-950 text-gray-100 p-6">
        <div class="max-w-4xl mx-auto">
          <!-- Header -->
          <div class="mb-8">
            <h1 class="text-2xl font-bold text-white">Thought Trace</h1>
            <p class="text-gray-400 mt-1">LoopLM recurrent inference visualization and JSD convergence tracking.</p>
          </div>

          <!-- Overview -->
          <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
            <div class="bg-gray-900 border border-gray-800 rounded-lg p-4 text-center">
              <div class="text-2xl font-bold text-indigo-400">{{ trace.totalIterations }}</div>
              <div class="text-xs text-gray-500 mt-1">Total Iterations</div>
            </div>
            <div class="bg-gray-900 border border-gray-800 rounded-lg p-4 text-center">
              <div class="text-2xl font-bold" [ngClass]="trace.converged ? 'text-emerald-400' : 'text-amber-400'">
                {{ trace.converged ? 'Yes' : 'No' }}
              </div>
              <div class="text-xs text-gray-500 mt-1">Converged</div>
            </div>
            <div class="bg-gray-900 border border-gray-800 rounded-lg p-4 text-center">
              <div class="text-2xl font-bold text-cyan-400 font-mono">{{ trace.finalJsd | number:'1.4-4' }}</div>
              <div class="text-xs text-gray-500 mt-1">Final JSD</div>
            </div>
            <div class="bg-gray-900 border border-gray-800 rounded-lg p-4 text-center">
              <div class="text-2xl font-bold text-gray-300 font-mono">{{ trace.convergenceThreshold | number:'1.4-4' }}</div>
              <div class="text-xs text-gray-500 mt-1">Threshold</div>
            </div>
          </div>

          <!-- JSD Convergence Chart (text-based) -->
          <section class="mb-8">
            <h2 class="text-lg font-semibold text-white mb-4">JSD Convergence</h2>
            <div class="bg-gray-900 border border-gray-800 rounded-lg p-4">
              <div class="space-y-2">
                <div
                  *ngFor="let iter of trace.iterations; trackBy: trackByIteration"
                  class="flex items-center gap-3"
                >
                  <span class="font-mono text-gray-500 w-8 text-right text-sm">L{{ iter.iteration }}</span>
                  <div class="flex-1 h-4 bg-gray-800 rounded-full overflow-hidden relative">
                    <div
                      class="h-full rounded-full transition-all"
                      [ngClass]="getJsdBarClass(iter.jsd)"
                      [style.width.%]="iter.jsd * 100"
                    ></div>
                    <!-- Threshold line -->
                    <div
                      class="absolute top-0 bottom-0 w-0.5 bg-red-500/50"
                      [style.left.%]="trace.convergenceThreshold * 100"
                    ></div>
                  </div>
                  <span class="font-mono text-sm w-16 text-right" [ngClass]="getJsdTextClass(iter.jsd)">
                    {{ iter.jsd | number:'1.4-4' }}
                  </span>
                  <span class="font-mono text-xs text-gray-600 w-14 text-right">
                    {{ iter.confidence * 100 | number:'1.0-0' }}% conf
                  </span>
                </div>
              </div>
            </div>
          </section>

          <!-- Iteration Details -->
          <section>
            <h2 class="text-lg font-semibold text-white mb-4">Iteration Details</h2>
            <div class="space-y-3">
              <div
                *ngFor="let iter of trace.iterations; trackBy: trackByIteration"
                class="bg-gray-900 border border-gray-800 rounded-lg p-4"
                [ngClass]="isLastIteration(iter) ? 'border-indigo-700/50' : ''"
              >
                <div class="flex items-center justify-between mb-2">
                  <div class="flex items-center gap-2">
                    <span class="font-mono text-sm font-bold text-white">Loop {{ iter.iteration }}</span>
                    <span *ngIf="isLastIteration(iter)" class="px-2 py-0.5 bg-indigo-900/50 text-indigo-300 rounded text-[10px] font-semibold">
                      FINAL
                    </span>
                  </div>
                  <div class="flex items-center gap-3 text-xs text-gray-500">
                    <span>{{ iter.tokensUsed }} tokens</span>
                    <span>{{ iter.durationMs }}ms</span>
                  </div>
                </div>

                <!-- Hidden state summary -->
                <div class="text-xs text-gray-500 mb-2">
                  Hidden State: <span class="text-gray-400">{{ iter.hiddenState }}</span>
                </div>

                <!-- Output -->
                <div class="bg-gray-800 rounded p-3 text-sm text-gray-300 leading-relaxed">
                  {{ iter.output }}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </ng-template>
  `,
  styles: [`
    :host { display: block; }
  `]
})
export class ThoughtTraceComponent {
  @Input() inline = false;
  @Input() trace: ThoughtTrace = {
    id: '',
    totalIterations: 0,
    converged: false,
    finalJsd: 0,
    convergenceThreshold: 0.01,
    iterations: [],
  };

  expanded = signal(false);

  trackByIteration(_index: number, iter: LoopIteration): number {
    return iter.iteration;
  }

  isLastIteration(iter: LoopIteration): boolean {
    return iter.iteration === this.trace.totalIterations;
  }

  getJsdBarClass(jsd: number): string {
    if (jsd <= this.trace.convergenceThreshold) return 'bg-emerald-500';
    if (jsd <= 0.1) return 'bg-amber-500';
    return 'bg-red-500';
  }

  getJsdTextClass(jsd: number): string {
    if (jsd <= this.trace.convergenceThreshold) return 'text-emerald-400';
    if (jsd <= 0.1) return 'text-amber-400';
    return 'text-red-400';
  }
}

