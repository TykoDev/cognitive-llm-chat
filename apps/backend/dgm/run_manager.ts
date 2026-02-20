import { DGMService } from "./core.ts";
import type { DGMConfig } from "./types.ts";

interface RunControlState {
  paused: boolean;
  stopRequested: boolean;
  waiters: Array<() => void>;
}

export class DGMRunManager {
  private static instance: DGMRunManager | null = null;

  private controls = new Map<string, RunControlState>();
  private workers = new Map<string, Promise<void>>();

  static getInstance(): DGMRunManager {
    if (!DGMRunManager.instance) {
      DGMRunManager.instance = new DGMRunManager();
    }
    return DGMRunManager.instance;
  }

  async startRun(baseAgentPath: string, config: Partial<DGMConfig> = {}): Promise<{ runId: string }> {
    const runId = crypto.randomUUID();
    this.controls.set(runId, {
      paused: false,
      stopRequested: false,
      waiters: [],
    });

    const worker = this.runInBackground(runId, baseAgentPath, config);
    this.workers.set(runId, worker);

    return { runId };
  }

  private async runInBackground(
    runId: string,
    baseAgentPath: string,
    config: Partial<DGMConfig>,
  ): Promise<void> {
    try {
      const dgm = new DGMService(config);

      await dgm.evolve(baseAgentPath, {
        runId,
        control: {
          waitIfPaused: async () => {
            while (this.isPaused(runId)) {
              await new Promise<void>((resolve) => {
                const state = this.controls.get(runId);
                if (!state) {
                  resolve();
                  return;
                }
                state.waiters.push(resolve);
              });
            }
          },
          shouldStop: () => this.controls.get(runId)?.stopRequested === true,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[DGM] Run ${runId} failed: ${message}`);
      await DGMService.setRunStatus(runId, "failed");
    } finally {
      this.releaseRun(runId);
    }
  }

  private releaseRun(runId: string): void {
    const state = this.controls.get(runId);
    if (state) {
      for (const waiter of state.waiters) {
        waiter();
      }
    }
    this.controls.delete(runId);
    this.workers.delete(runId);
  }

  isActive(runId: string): boolean {
    return this.workers.has(runId);
  }

  isPaused(runId: string): boolean {
    return this.controls.get(runId)?.paused === true;
  }

  async pauseRun(runId: string): Promise<void> {
    const run = await DGMService.getRun(runId);
    if (!run) {
      throw new Error("Run not found");
    }
    if (["completed", "failed", "budget_exceeded", "stopped"].includes(run.status)) {
      throw new Error(`Cannot pause run in status: ${run.status}`);
    }

    const state = this.controls.get(runId);
    if (state) {
      state.paused = true;
    }
    await DGMService.setRunStatus(runId, "paused");
  }

  async resumeRun(runId: string): Promise<void> {
    const run = await DGMService.getRun(runId);
    if (!run) {
      throw new Error("Run not found");
    }
    if (["completed", "failed", "budget_exceeded", "stopped"].includes(run.status)) {
      throw new Error(`Cannot resume run in status: ${run.status}`);
    }

    const state = this.controls.get(runId);
    if (state) {
      state.paused = false;
      const waiters = [...state.waiters];
      state.waiters = [];
      for (const waiter of waiters) {
        waiter();
      }
    }
    await DGMService.setRunStatus(runId, "running");
  }

  async stopRun(runId: string): Promise<void> {
    const run = await DGMService.getRun(runId);
    if (!run) {
      throw new Error("Run not found");
    }
    if (["completed", "failed", "budget_exceeded", "stopped"].includes(run.status)) {
      return;
    }

    const state = this.controls.get(runId);
    if (state) {
      state.stopRequested = true;
      state.paused = false;
      const waiters = [...state.waiters];
      state.waiters = [];
      for (const waiter of waiters) {
        waiter();
      }
    }

    await DGMService.setRunStatus(runId, "stopped");
  }
}

export function getDGMRunManager(): DGMRunManager {
  return DGMRunManager.getInstance();
}