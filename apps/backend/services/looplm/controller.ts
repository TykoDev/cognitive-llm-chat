import { getEnv } from "../../utils/security.ts";

export interface LoopLMInferenceRequest {
  prompt: string;
  maxLoops?: number;
  temperature?: number;
}

export interface PonderStats {
  total_loops: number;
  effective_depth: number;
  converged: boolean;
  converged_at_loop: number | null;
  jsd_values: number[];
  nan_detected: boolean;
  latency: {
    prelude_ms: number;
    recurrent_ms: number;
    coda_ms: number;
    total_ms: number;
  };
}

export interface LoopLMResult {
  output: string;
  thought_trace: string[];
  ponder_stats: PonderStats;
}

/**
 * LoopLMController routes inference to a remote OpenAI-compatible endpoint.
 *
 * Configuration (from environment):
 *   LOOPLM_LLM_ENDPOINT   Base URL, e.g. http://192.168.1.98:1234/v1
 *   LOOPLM_LLM_API_KEY    Bearer token (e.g. "lmstudio", can be empty)
 *   LOOPLM_MODEL_NAME     Model name served at that endpoint
 *   LOOPLM_MAX_LOOPS      Max refinement rounds for inferWithBlocks (default: 5)
 *   LOOPLM_JSD_THRESHOLD  Text-JSD convergence threshold (default: 0.01)
 *   LOOPLM_BETA           EMA blend factor for convergence smoothing (default: 0.35)
 */
export class LoopLMController {
  private endpointUrl: string;
  private apiKey: string;
  private modelName: string;
  private maxLoops: number;
  private jsdThreshold: number;
  private beta: number;

  constructor() {
    const base = getEnv("LOOPLM_LLM_ENDPOINT") || "http://localhost:1234/v1";
    this.endpointUrl = base.replace(/\/$/, "");
    this.apiKey = getEnv("LOOPLM_LLM_API_KEY") || "";
    this.modelName = getEnv("LOOPLM_MODEL_NAME") || "default";
    this.maxLoops = parseInt(getEnv("LOOPLM_MAX_LOOPS") || "5", 10);
    this.jsdThreshold = parseFloat(getEnv("LOOPLM_JSD_THRESHOLD") || "0.01");
    this.beta = parseFloat(getEnv("LOOPLM_BETA") || "0.35");
  }

  private get authHeaders(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) h["Authorization"] = `Bearer ${this.apiKey}`;
    return h;
  }

  /** Returns true when the remote endpoint responds to /models. */
  async isAvailable(): Promise<boolean> {
    try {
      const res = await fetch(`${this.endpointUrl}/models`, {
        headers: this.authHeaders,
        signal: AbortSignal.timeout(2000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Returns the effective configuration used by this controller. */
  async getConfig(): Promise<Record<string, unknown> | null> {
    return {
      endpoint: this.endpointUrl,
      model: this.modelName,
      max_loops: this.maxLoops,
      jsd_threshold: this.jsdThreshold,
      beta: this.beta,
    };
  }

  /**
   * Single-shot inference: one chat completion call to the remote endpoint.
   */
  async infer(request: LoopLMInferenceRequest): Promise<LoopLMResult> {
    const t0 = performance.now();
    const output = await this.chatCompletion(
      [
        { role: "system", content: "Reason carefully and step by step." },
        { role: "user", content: request.prompt },
      ],
      request.temperature ?? 0.7,
    );
    const totalMs = Math.round(performance.now() - t0);

    return {
      output,
      thought_trace: [],
      ponder_stats: {
        total_loops: 1,
        effective_depth: 1,
        converged: true,
        converged_at_loop: 1,
        jsd_values: [],
        nan_detected: false,
        latency: { prelude_ms: 0, recurrent_ms: totalMs, coda_ms: 0, total_ms: totalMs },
      },
    };
  }

  /**
   * Multi-round refinement: iteratively feeds the previous response back to
   * the model and stops early when token-distribution JSD drops below threshold.
   *
   * Each "loop" is one additional chat-completion round that asks the model to
   * refine its previous answer. This approximates the recurrent-depth behaviour
   * of the original GGUF-sidecar design using an API-compatible endpoint.
   */
  async inferWithBlocks(
    prompt: string,
    maxLoops = this.maxLoops,
    jsdThreshold = this.jsdThreshold,
    onThought?: (thought: string, loopIndex: number) => void,
  ): Promise<LoopLMResult> {
    const thoughtTrace: string[] = [];
    const jsdValues: number[] = [];
    const startTime = performance.now();

    const messages: Array<{ role: string; content: string }> = [
      { role: "system", content: "Reason carefully and step by step." },
      { role: "user", content: prompt },
    ];

    let currentResponse = "";
    let prevTokens: string[] = [];
    let smoothedJsd = 1.0;           // EMA of JSD, starts high
    let converged = false;
    let convergedAtLoop: number | null = null;
    let totalLoops = 0;
    let recurrentMs = 0;

    for (let t = 0; t < maxLoops; t++) {
      const t0 = performance.now();
      currentResponse = await this.chatCompletion(messages, 0.7);
      recurrentMs += Math.round(performance.now() - t0);
      totalLoops = t + 1;

      const snippet = currentResponse.slice(0, 100).replace(/\n/g, " ");
      const thought = `Loop ${t + 1}: ${snippet}${currentResponse.length > 100 ? "…" : ""}`;
      thoughtTrace.push(thought);
      onThought?.(thought, t);

      // Compute text-level JSD after the first loop
      const currentTokens = tokenise(currentResponse);
      if (prevTokens.length > 0) {
        const rawJsd = this.computeJSD(
          wordFrequencies(prevTokens),
          wordFrequencies(currentTokens),
        );
        // EMA smoothing (same β as original)
        smoothedJsd = this.beta * rawJsd + (1 - this.beta) * smoothedJsd;
        jsdValues.push(smoothedJsd);
        thoughtTrace.push(`  JSD: ${smoothedJsd.toFixed(6)} (threshold: ${jsdThreshold})`);

        if (smoothedJsd < jsdThreshold) {
          converged = true;
          convergedAtLoop = t + 1;
          thoughtTrace.push(`  Converged at loop ${t + 1}!`);
          onThought?.(`Converged at loop ${t + 1}!`, t);
          break;
        }
      }

      prevTokens = currentTokens;

      // Feed response back so the next round can refine it
      messages.push({ role: "assistant", content: currentResponse });
      messages.push({ role: "user", content: "Refine your reasoning further." });
    }

    const totalMs = Math.round(performance.now() - startTime);

    return {
      output: currentResponse,
      thought_trace: thoughtTrace,
      ponder_stats: {
        total_loops: totalLoops,
        effective_depth: totalLoops,
        converged,
        converged_at_loop: convergedAtLoop,
        jsd_values: jsdValues,
        nan_detected: false,
        latency: { prelude_ms: 0, recurrent_ms: recurrentMs, coda_ms: 0, total_ms: totalMs },
      },
    };
  }

  // ── Private helpers ──────────────────────────────────────────────────────

  private async chatCompletion(
    messages: Array<{ role: string; content: string }>,
    temperature = 0.7,
  ): Promise<string> {
    const res = await fetch(`${this.endpointUrl}/chat/completions`, {
      method: "POST",
      headers: this.authHeaders,
      body: JSON.stringify({
        model: this.modelName,
        messages,
        temperature,
      }),
    });

    if (!res.ok) {
      throw new Error(`LoopLM chat completion failed (${res.status}): ${await res.text()}`);
    }

    const data = await res.json();
    return data.choices?.[0]?.message?.content ?? "";
  }

  /**
   * Jensen-Shannon divergence between two probability maps.
   * Keys are word tokens; values are normalised frequencies.
   */
  private computeJSD(p: Map<string, number>, q: Map<string, number>): number {
    const eps = 1e-10;
    const vocab = new Set([...p.keys(), ...q.keys()]);
    let jsd = 0;
    for (const w of vocab) {
      const pi = Math.max(p.get(w) ?? 0, eps);
      const qi = Math.max(q.get(w) ?? 0, eps);
      const mi = 0.5 * (pi + qi);
      jsd += 0.5 * (pi * Math.log(pi / mi) + qi * Math.log(qi / mi));
    }
    return Math.min(jsd, 1); // clamp to [0, 1]
  }
}

// ── Module-level helpers ─────────────────────────────────────────────────────

function tokenise(text: string): string[] {
  return text.toLowerCase().split(/\W+/).filter(Boolean);
}

function wordFrequencies(tokens: string[]): Map<string, number> {
  const freq = new Map<string, number>();
  for (const t of tokens) freq.set(t, (freq.get(t) ?? 0) + 1);
  const total = tokens.length || 1;
  for (const [k, v] of freq) freq.set(k, v / total);
  return freq;
}

// Singleton
let controller: LoopLMController | null = null;

export function getLoopLMController(): LoopLMController {
  if (!controller) {
    controller = new LoopLMController();
  }
  return controller;
}
