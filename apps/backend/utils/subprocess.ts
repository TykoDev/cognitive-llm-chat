import { getEnv } from "./security.ts";

// SubprocessStatus shape is kept for API compatibility with server.ts
export interface SubprocessStatus {
  running: boolean;
  restartCount: number;
  currentBackoffMs: number;
  logFileIndex: number;
}

/**
 * Monitors the remote OpenAI-compatible inference endpoint configured via
 * LOOPLM_LLM_ENDPOINT.  No local subprocess is started or managed.
 */
export class SubprocessManager {
  private endpointUrl: string;
  private apiKey: string;
  private healthTimer: number | null = null;
  private _healthy = false;

  constructor() {
    const base = getEnv("LOOPLM_LLM_ENDPOINT") || "http://localhost:1234/v1";
    this.endpointUrl = base.replace(/\/$/, "");
    this.apiKey = getEnv("LOOPLM_LLM_API_KEY") || "";
  }

  /** Probe the endpoint once and start a periodic recheck. */
  async start(): Promise<void> {
    console.log(`[InferenceManager] Monitoring remote endpoint: ${this.endpointUrl}`);
    this._healthy = await this.probe();
    if (this._healthy) {
      console.log("[InferenceManager] Remote inference endpoint is reachable.");
    } else {
      console.warn("[InferenceManager] Remote inference endpoint unreachable — will recheck every 30 s.");
    }
    this.healthTimer = setInterval(async () => {
      const was = this._healthy;
      this._healthy = await this.probe();
      if (was !== this._healthy) {
        console.log(`[InferenceManager] Endpoint is now ${this._healthy ? "reachable" : "unreachable"}.`);
      }
    }, 30_000);
  }

  private async probe(): Promise<boolean> {
    try {
      const headers: Record<string, string> = {};
      if (this.apiKey) headers["Authorization"] = `Bearer ${this.apiKey}`;
      const res = await fetch(`${this.endpointUrl}/models`, {
        headers,
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async shutdown(): Promise<void> {
    if (this.healthTimer !== null) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    console.log("[InferenceManager] Stopped.");
  }

  /** Returns true when the last probe succeeded. */
  isHealthy(): boolean {
    return this._healthy;
  }

  /** Kept for API compatibility — no subprocess so restartCount is always 0. */
  getStatus(): SubprocessStatus {
    return {
      running: true,
      restartCount: 0,
      currentBackoffMs: 0,
      logFileIndex: 0,
    };
  }
}
