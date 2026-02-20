import { inject, Injectable, signal, WritableSignal } from "@angular/core";
import { ModelInfo } from "@shared/schemas";
import { UserService } from "./user.service";

export type Model = ModelInfo;

export interface AudioData {
  data: string; // base64 encoded audio
  format: string; // audio format (e.g., 'wav', 'mp3')
  transcript?: string; // optional transcript of the audio
}

export interface VideoData {
  url: string; // blob URL or base64 data URL for the video
  jobId: string; // video job ID
  status: "queued" | "in_progress" | "completed" | "failed";
  progress: number; // 0-100
  model: string; // sora-2 or sora-2-pro
  prompt: string; // original prompt
  seconds: number; // duration
  size: string; // resolution
  error?: string; // error message if failed
}

export interface Message {
  role: "user" | "model" | "system" | "tool";
  text: string;
  attachments?: string[];
  toolResults?: { name: string; result: unknown }[];
  generatedImages?: {
    url: string;
    prompt?: string;
    model?: string;
    tokens?: number;
  }[];
  audio?: AudioData; // audio output from audio-capable models
  video?: VideoData; // video output from video generation models
}

export interface ChatThread {
  id: string;
  title: string;
  updatedAt: number;
  preview: string;
  modelId?: string;
}

export interface ToolCatalogItem {
  id: string;
  name: string;
  description: string;
  requiresConfirmation: boolean;
  enabled: boolean;
  parameters?: Record<string, unknown>;
  compatibility?: {
    requiredFeatures?: string[];
    requiredInputModalities?: string[];
    requiredOutputModalities?: string[];
  };
  supportedForModel?: boolean;
}

export interface ModelCapabilitiesPayload {
  inputModalities: string[];
  outputModalities: string[];
  features: string[];
  contextWindow?: number;
  maxOutputTokens?: number;
}

export interface SystemServiceCard {
  id: string;
  label: string;
  status: "healthy" | "degraded" | "down" | "disabled";
  details: string;
  checkedAt: number;
  latencyMs?: number;
}

export interface SystemOverviewPayload {
  checkedAt: number;
  services: SystemServiceCard[];
}

export interface SystemProviderStatus {
  id: string;
  label: string;
  configured: boolean;
  status: "healthy" | "degraded" | "down" | "disabled";
  details: string;
  baseUrl?: string;
  hasApiKey: boolean;
  apiKeyMasked?: string;
  savedConfig?: Record<string, unknown>;
  checkedAt: number;
}

export interface SystemModelDefaults {
  chat: string;
  reasoning: string;
  embedding: string;
  memory: string;
  image: string;
  video: string;
  tts: string;
  audio: string;
  realtime: string;
  looplm_reasoning: string;
  dgm_default: string;
}

export interface SystemDataStats {
  checkedAt: number;
  refreshedAt?: string;
  connectivity: {
    postgres: { ok: boolean; latencyMs: number; error?: string };
  };
  vectorStore: {
    dimensions: number;
    embeddingModel?: string;
    provider?: string;
    vectors: number;
  };
  memory: {
    total: number;
    ragChunks: number;
    ragSources: number;
    byType: Record<string, number>;
    storageBytes?: number;
    storageHuman?: string;
  };
  database: {
    connected: boolean;
    sizeBytes: number;
    sizeHuman: string;
    tableSizes: { table: string; sizeBytes: number; sizeHuman: string }[];
  };
  cache?: {
    providers: number;
    modelsCached: number;
    estimatedBytes: number;
    estimatedHuman: string;
  };
  runtimeMemory?: {
    rssBytes: number;
    rssHuman: string;
    heapUsedBytes: number;
    heapUsedHuman: string;
    heapTotalBytes: number;
    externalBytes: number;
  };
  metricStatus?: {
    vectorStore: {
      ok: boolean;
      source: "live" | "unavailable";
      error?: string;
    };
    database: { ok: boolean; source: "live" | "unavailable"; error?: string };
    memory: { ok: boolean; source: "live" | "unavailable"; error?: string };
    cache: { ok: boolean; source: "live" | "unavailable"; error?: string };
  };
  components: {
    rlm: boolean;
    looplm: boolean;
    dgm: boolean;
    rag: boolean;
    webmcp: boolean;
  };
}

export interface AgentDefinitionPayload {
  id: string;
  name: string;
  displayName: string;
  description?: string;
  systemPrompt?: string;
  defaultModel?: string;
  tools?: string[];
  orchestrationRoles?: string[];
  capabilities?: string[];
  isActive?: boolean;
  isBuiltin?: boolean;
  type?: string;
  status?: string;
}

export interface AgentsCatalogPayload {
  updatedAt?: number;
  models: Model[];
  tools: ToolCatalogItem[];
  orchestrationRoles: string[];
  capabilities: string[];
}

export interface WorkflowDefinitionPayload {
  id: string;
  name: string;
  description?: string;
  nodes: unknown[];
  edges: unknown[];
  uiLayout?: Record<string, unknown>;
  orchestrationType?: string;
  config?: Record<string, unknown>;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface WorkflowStartResponse {
  id?: string;
  executionId?: string;
  agents?: string[];
  [key: string]: unknown;
}

export interface WorkflowStatusResponse {
  id?: string;
  status?: string;
  currentNode?: string | null;
  approvals?: Record<string, unknown>[];
  nodes?: unknown[];
  edges?: unknown[];
  timeline?: unknown[];
  [key: string]: unknown;
}

export interface WorkflowEventResponse {
  id?: string;
  eventType?: string;
  nodeId?: string | null;
  createdAt?: string;
  payload?: Record<string, unknown>;
  [key: string]: unknown;
}
export const DISABLED_MODEL_VALUE = "__disabled__";

export interface MemoryEntryPayload {
  id: string;
  content: string;
  memoryType: string;
  importance: number;
  accessCount: number;
  metadata?: Record<string, unknown>;
  sourceThreadId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryStatsPayload {
  totalMemories: number;
  byType: Record<string, number>;
  avgImportance: number;
  totalAccessCount: number;
  recent24h: number;
  storageBytes: number;
  storageHuman: string;
  oldestMemory?: string;
  newestMemory?: string;
}

export interface DGMRunPayload {
  id: string;
  status: string;
  baseAgentPath: string;
  totalIterations: number;
  currentIteration: number;
  bestAgentId?: string | null;
  bestFitness?: number;
  totalCostUsd: number;
  budgetLimitUsd?: number;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface DGMStageProgress {
  stage: string;
  total: number;
  passed: number;
  avgScore: number;
}

export interface DGMAgentPayload {
  id: string;
  parentId: string | null;
  generation: number;
  codebasePath: string;
  fitness: number;
  isValid: boolean;
  createdAt: string;
  metadata?: Record<string, unknown>;
}

export interface DGMConfigPayload {
  model?: string;
  selfModifyModel?: string;
  temperature?: number;
  maxIterations?: number;
  parallelWorkers?: number;
  selectionStrategy?: string;
  stageSizes?: number[];
  promotionThreshold?: number;
  topNForFullEval?: number;
  sandboxConfig?: {
    timeoutMs?: number;
    memoryLimitMb?: number;
    networkEnabled?: boolean;
  };
  archiveBasePath?: string;
  maxArchiveSize?: number;
  storeDiffs?: boolean;
  storeEvalLogs?: boolean;
  maxCostUsd?: number;
  costPerEvalEstimate?: number;
  populationSize?: number;
  budgetMaxDollars?: number;
}

export interface DGMIterationPayload {
  id: string;
  iteration_number?: number;
  status?: string;
  parent_agent_id?: string;
  child_agent_id?: string;
  proposal?: unknown;
  diff?: string;
  error?: string;
  created_at?: string;
  cost_usd?: number;
  tokens_used?: number;
  duration_ms?: number;
}

export interface DGMBaseAgentPayload {
  id: string;
  name: string;
  path: string;
  hasEntryPoint: boolean;
}
export interface DGMRunSummaryPayload {
  run: DGMRunPayload;
  stageProgress: DGMStageProgress[];
}

export interface ApiLogEntry {
  timestamp: string;
  level: "info" | "warn" | "error";
  message: string;
}

@Injectable({ providedIn: "root" })
export class LlmService {
  private userService = inject(UserService);

  // Default model
  readonly disabledModelValue = DISABLED_MODEL_VALUE;

  private readonly defaultModel: Model = {
    id: "gemini-2.5-flash",
    name: "Gemini 2.5 Flash",
    provider: "gemini",
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["streaming"],
  };

  messages: WritableSignal<Message[]> = signal([]);
  isLoading = signal(false);
  apiError = signal<string | null>(null);

  // Model Loading State
  isLoadingModels = signal(false);
  modelsError = signal<string | null>(null);

  selectedModel = signal<Model>(this.defaultModel);
  availableModels = signal<Model[]>([]);
  systemModelDefaults = signal<SystemModelDefaults | null>(null);
  selectedTools = signal<string[]>([]);
  toolsCatalog = signal<ToolCatalogItem[]>([]);
  toolsPolicy = signal<Record<string, boolean>>({});
  selectedModelCapabilities = signal<ModelCapabilitiesPayload | null>(null);
  isLoadingTools = signal(false);
  toolsError = signal<string | null>(null);
  // History State
  history = signal<ChatThread[]>([]);
  currentThreadId = signal<string | null>(null);
  streamStatus = signal<string | null>(null);
  isSettingsOpen = signal(false);
  isSystemOpen = signal(false);
  isMemoryOpen = signal(false);
  isDgmOpen = signal(false);
  apiLog = signal<ApiLogEntry | null>(null);

  // RAG State
  ragUploadStatus = signal<{ uploading: boolean; error?: string } | null>(null);
  ragDocuments = signal<number>(0);

  constructor() {
    this.loadModels();
    this.loadSystemModelDefaults();
    this.loadToolsCatalog();
    this.loadHistory();
  }
  private modelsLastFetchedAt = 0;
  private readonly MODELS_TTL_MS = 60 * 60 * 1000; // 60 minutes

  /** Reload models, respecting the 15-min TTL unless forceRefresh is true. */
  async loadModels(forceRefresh = false) {
    const age = Date.now() - this.modelsLastFetchedAt;
    if (
      !forceRefresh && this.availableModels().length > 0 &&
      age < this.MODELS_TTL_MS
    ) {
      return; // still fresh
    }
    this.isLoadingModels.set(true);
    this.modelsError.set(null);
    try {
      const response = await fetch("http://localhost:8000/api/models");
      if (response.ok) {
        const rawModels = await response.json();
        // Map backend models to frontend Model interface with new schema
        const mappedModels: Model[] = rawModels
          .map((m: Record<string, unknown>) => {
            const inputModalities = (Array.isArray(m.inputModalities)
              ? m.inputModalities
              : ["text"]) as Model["inputModalities"];

            const outputModalities = (Array.isArray(m.outputModalities)
              ? m.outputModalities
              : ["text"]) as Model["outputModalities"];

            const features =
              (Array.isArray(m.features) ? m.features : []) as Model[
                "features"
              ];

            if (!inputModalities.includes("text")) {
              inputModalities.unshift("text");
            }
            if (!outputModalities.includes("text")) {
              outputModalities.unshift("text");
            }

            const tags = (Array.isArray(m.tags) ? m.tags : []) as (
              | "pro"
              | "free"
              | "beta"
            )[];

            if (typeof m.id !== "string" || typeof m.name !== "string") {
              return null;
            }

            return {
              id: m.id,
              name: m.name,
              provider: String(m.provider || "openai") as Model["provider"],
              inputModalities,
              outputModalities,
              features,
              tags,
              apiSource: typeof m.apiSource === "string"
                ? m.apiSource
                : undefined,
              contextWindow: typeof m.contextWindow === "number"
                ? m.contextWindow
                : undefined,
              maxOutputTokens: typeof m.maxOutputTokens === "number"
                ? m.maxOutputTokens
                : undefined,
            };
          })
          .filter((m): m is Model => m !== null);

        this.availableModels.set(mappedModels);
        this.modelsLastFetchedAt = Date.now();

        const defaults = this.systemModelDefaults();
        const preferredChat = defaults?.chat;
        if (preferredChat && preferredChat !== DISABLED_MODEL_VALUE) {
          const preferred = mappedModels.find((m) => m.id === preferredChat);
          if (preferred) {
            this.selectedModel.set(preferred);
            return;
          }
        }

        if (
          mappedModels.length > 0 &&
          !mappedModels.find((m) => m.id === this.selectedModel().id) &&
          preferredChat !== DISABLED_MODEL_VALUE
        ) {
          this.selectedModel.set(mappedModels[0]);
        }
      } else {
        this.modelsError.set(`Failed to load models: ${response.statusText}`);
      }
    } catch (error) {
      console.warn("Failed to load models from backend", error);
      this.modelsError.set("Failed to connect to model service");
    } finally {
      this.isLoadingModels.set(false);
    }
  }

  /** Force-refresh model list: busts the backend cache too via /api/models/refresh. */
  async refreshModels(): Promise<void> {
    this.isLoadingModels.set(true);
    this.modelsError.set(null);
    try {
      await fetch("http://localhost:8000/api/models/refresh", {
        method: "POST",
      });
    } catch { /* ignore network errors — loadModels will surface them */ }
    this.modelsLastFetchedAt = 0; // invalidate frontend TTL
    await this.loadModels(true);
  }

  async loadSystemModelDefaults() {
    try {
      const defaults = await this.getSystemModelDefaults();
      this.systemModelDefaults.set(defaults);

      if (defaults.chat !== DISABLED_MODEL_VALUE) {
        const preferred = this.availableModels().find((m) =>
          m.id === defaults.chat
        );
        if (preferred) {
          this.selectedModel.set(preferred);
        }
      }
    } catch (error) {
      console.warn("Failed to load system model defaults", error);
    }
  }

  async loadToolsCatalog(modelId?: string) {
    this.isLoadingTools.set(true);
    this.toolsError.set(null);

    try {
      const modelQuery = modelId && modelId.trim().length > 0
        ? `?model=${encodeURIComponent(modelId.trim())}`
        : "";
      const response = await fetch(
        `http://localhost:8000/api/tools${modelQuery}`,
      );
      if (!response.ok) {
        this.toolsError.set(`Failed to load tools: ${response.statusText}`);
        return;
      }

      const payload = await response.json();
      const tools = Array.isArray(payload.tools) ? payload.tools : [];
      const mapped: ToolCatalogItem[] = tools.map((
        t: Record<string, unknown>,
      ) => ({
        id: String(t.id || t.name || ""),
        name: String(t.name || t.id || "unknown"),
        description: String(t.description || ""),
        requiresConfirmation: t.requiresConfirmation === true,
        enabled: t.enabled !== false,
        parameters: typeof t.parameters === "object" && t.parameters !== null
          ? t.parameters as Record<string, unknown>
          : undefined,
        compatibility:
          typeof t.compatibility === "object" && t.compatibility !== null
            ? t.compatibility as {
              requiredFeatures?: string[];
              requiredInputModalities?: string[];
              requiredOutputModalities?: string[];
            }
            : undefined,
        supportedForModel: t.supportedForModel !== false,
      }));

      this.toolsCatalog.set(mapped);
      this.toolsPolicy.set(
        typeof payload.policy === "object" && payload.policy !== null
          ? payload.policy as Record<string, boolean>
          : {},
      );

      this.selectedModelCapabilities.set(
        payload.modelCapabilities &&
          typeof payload.modelCapabilities === "object"
          ? payload.modelCapabilities as ModelCapabilitiesPayload
          : null,
      );
    } catch (error) {
      console.warn("Failed to load tools catalog", error);
      this.toolsError.set("Failed to connect to tools service");
    } finally {
      this.isLoadingTools.set(false);
    }
  }

  async loadHistory() {
    try {
      const token = this.userService.getToken();
      const headers: Record<string, string> = {};
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const res = await fetch("http://localhost:8000/api/history", { headers });
      if (res.status === 401 || res.status === 403) {
        this.userService.handleAuthError(res.status);
        return;
      }
      if (res.ok) {
        const threads = await res.json();
        this.history.set(threads);
      }
    } catch (e) {
      console.error("Failed to load history", e);
    }
  }

  async loadThread(id: string) {
    try {
      this.isLoading.set(true);
      const token = this.userService.getToken();
      const headers: Record<string, string> = {};
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const res = await fetch(`http://localhost:8000/api/history/${id}`, {
        headers,
      });
      if (res.status === 401 || res.status === 403) {
        this.userService.handleAuthError(res.status);
        return;
      }
      if (res.ok) {
        const data = await res.json(); // ThreadDetails
        this.currentThreadId.set(id);

        // Map stored messages to frontend messages
        // Backend stores: assistant with tool_calls, then tool messages with results
        // Frontend expects: model with toolResults array
        const mappedMessages: Message[] = [];
        const rawMessages = data.messages as {
          role: string;
          content?: string | {
            type?: string;
            text?: string;
            image_url?: { url: string };
          }[];
          tool_calls?: {
            id: string;
            function: { name: string; arguments: string };
          }[];
          tool_call_id?: string;
          name?: string;
        }[];

        for (let i = 0; i < rawMessages.length; i++) {
          const m = rawMessages[i];

          // Skip tool messages - they get merged into the preceding assistant message
          if (m.role === "tool") continue;

          // Parse message content
          let text = "";
          const attachments: string[] = [];

          if (Array.isArray(m.content)) {
            m.content.forEach((part) => {
              if (part.type === "text") text += part.text;
              if (part.type === "image_url" && part.image_url) {
                attachments.push(part.image_url.url);
              }
            });
          } else {
            text = m.content || "";
          }

          // Build the frontend message
          const message: Message = {
            role: m.role === "assistant" ? "model" : m.role as "user" | "model",
            text,
            attachments: attachments.length > 0 ? attachments : undefined,
          };

          // If this is an assistant message with tool_calls, gather the tool results
          if (
            m.role === "assistant" && m.tool_calls && m.tool_calls.length > 0
          ) {
            const toolResults: { name: string; result: unknown }[] = [];

            // Look at subsequent 'tool' messages and collect their results
            for (let j = i + 1; j < rawMessages.length; j++) {
              const nextMsg = rawMessages[j];
              if (nextMsg.role === "tool") {
                // Try to parse the content as JSON
                let result: unknown = nextMsg.content;
                try {
                  if (typeof nextMsg.content === "string") {
                    result = JSON.parse(nextMsg.content);
                  }
                } catch {
                  // Keep as string if not valid JSON
                }
                toolResults.push({
                  name: nextMsg.name || "unknown",
                  result,
                });
              } else {
                // Stop when we hit a non-tool message
                break;
              }
            }

            if (toolResults.length > 0) {
              message.toolResults = toolResults;
            }
          }

          mappedMessages.push(message);
        }

        this.messages.set(mappedMessages);
      }
    } catch (e) {
      console.error("Failed to load thread", e);
      this.apiError.set("Failed to load chat history");
    } finally {
      this.isLoading.set(false);
    }
  }

  async deleteThread(id: string) {
    try {
      const token = this.userService.getToken();
      const headers: Record<string, string> = {};
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const res = await fetch(`http://localhost:8000/api/history/${id}`, {
        method: "DELETE",
        headers,
      });
      if (res.status === 401 || res.status === 403) {
        this.userService.handleAuthError(res.status);
        return;
      }
      if (res.ok) {
        // Remove from history list
        this.history.update((threads) => threads.filter((t) => t.id !== id));

        // If current thread is deleted, clear chat
        if (this.currentThreadId() === id) {
          this.startNewChat();
        }
      }
    } catch (e) {
      console.error("Failed to delete thread", e);
    }
  }

  isModelDefaultDisabled(modality: keyof SystemModelDefaults): boolean {
    const defaults = this.systemModelDefaults();
    return defaults?.[modality] === DISABLED_MODEL_VALUE;
  }

  assertModalityEnabled(modality: keyof SystemModelDefaults): void {
    if (this.isModelDefaultDisabled(modality)) {
      throw new Error(`${String(modality)} model default is globally disabled`);
    }
  }

  startNewChat() {
    this.messages.set([]);
    this.apiError.set(null);
    this.currentThreadId.set(null);
    this.selectedTools.set([]);

    const defaults = this.systemModelDefaults();
    if (defaults?.chat && defaults.chat !== DISABLED_MODEL_VALUE) {
      const preferred = this.availableModels().find((m) =>
        m.id === defaults.chat
      );
      if (preferred) {
        this.selectedModel.set(preferred);
        return;
      }
    }

    if (defaults?.chat !== DISABLED_MODEL_VALUE) {
      this.selectedModel.set(this.defaultModel);
    }
  }

  async sendMessage(text: string, attachments: string[] = []) {
    try {
      this.assertModalityEnabled("chat");
    } catch (error) {
      this.apiError.set(error instanceof Error ? error.message : String(error));
      return;
    }

    this.isLoading.set(true);
    this.apiError.set(null);
    this.streamStatus.set("Thinking...");

    // Add user message immediately
    this.messages.update(
      (msgs) => [...msgs, { role: "user", text, attachments }],
    );

    try {
      const token = this.userService.getToken();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }

      const response = await fetch("http://localhost:8000/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: this.selectedModel().id,
          messages: this.messages().map((m) => ({
            role: m.role === "model" ? "assistant" : m.role,
            content: m.attachments && m.attachments.length > 0
              ? [
                { type: "text", text: m.text },
                ...m.attachments.map((a) => ({
                  type: "image_url",
                  image_url: { url: a },
                })),
              ]
              : m.text,
          })),
          tools: this.selectedTools(),
          threadId: this.currentThreadId(), // Send current thread ID if exists
        }),
      });

      // Check for auth errors first
      if (response.status === 401 || response.status === 403) {
        this.userService.handleAuthError(response.status);
        throw new Error("Authentication failed");
      }

      if (!response.ok) throw new Error("API request failed");
      if (!response.body) throw new Error("No response body");

      // Get Thread ID from header if it was a new chat
      const threadId = response.headers.get("X-Thread-ID");
      if (threadId && !this.currentThreadId()) {
        this.currentThreadId.set(threadId);
        // Refresh history to show new thread
        this.loadHistory();
      } else if (threadId) {
        // Refresh history to update preview/timestamp
        this.loadHistory();
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let assistantMessage = "";
      let reasoningMessage = "";
      let buffer = "";

      this.messages.update((msgs) => [...msgs, { role: "model", text: "" }]);

      const processPayload = (dataStr: string) => {
        try {
          const data = JSON.parse(dataStr);

          // Handle Tool Status
          if (data.type === "status") {
            this.streamStatus.set(data.status);
            return;
          }

          // Handle Tool Results
          if (data.type === "tool_result") {
            this.messages.update((msgs) => {
              const last = msgs[msgs.length - 1];
              if (last && last.role === "model") {
                const currentResults = last.toolResults || [];
                return [...msgs.slice(0, -1), {
                  ...last,
                  toolResults: [...currentResults, {
                    name: data.tool,
                    result: data.result,
                  }],
                }];
              }
              return msgs;
            });
            return;
          }

          // Handle Image Generation
          if (data.type === "image_generated") {
            this.messages.update((msgs) => {
              const last = msgs[msgs.length - 1];
              if (last && last.role === "model") {
                const currentImages = last.generatedImages || [];
                return [...msgs.slice(0, -1), {
                  ...last,
                  generatedImages: [...currentImages, {
                    url: data.imageUrl,
                    prompt: data.prompt,
                    model: data.model,
                    tokens: data.tokens,
                  }],
                }];
              }
              return msgs;
            });
            return;
          }

          // Handle audio output from audio models (streaming)
          if (data.choices?.[0]?.delta?.audio) {
            const audioChunk = data.choices[0].delta.audio;
            this.streamStatus.set("Generating audio...");

            this.messages.update((msgs) => {
              const newMsgs = [...msgs];
              const last = newMsgs[newMsgs.length - 1];
              if (last && last.role === "model") {
                // Accumulate audio data
                const existingAudio = last.audio ||
                  { data: "", format: "wav" };
                newMsgs[newMsgs.length - 1] = {
                  ...last,
                  audio: {
                    data: existingAudio.data + (audioChunk.data || ""),
                    format: audioChunk.format || existingAudio.format,
                    transcript: audioChunk.transcript ||
                      existingAudio.transcript,
                  },
                };
              }
              return newMsgs;
            });
            return;
          }

          // Handle non-streaming audio response (full message)
          if (data.choices?.[0]?.message?.audio) {
            const audioData = data.choices[0].message.audio;
            const textContent = data.choices[0].message.content || "";

            this.messages.update((msgs) => {
              const newMsgs = [...msgs];
              newMsgs[newMsgs.length - 1] = {
                ...newMsgs[newMsgs.length - 1],
                text: textContent,
                audio: {
                  data: audioData.data,
                  format: audioData.format || "wav",
                  transcript: audioData.transcript,
                },
              };
              return newMsgs;
            });
            return;
          }

          // Handle text content (standard response)
          const delta = data.choices?.[0]?.delta;
          const contentDelta = this.extractDeltaText(delta);
          if (contentDelta) {
            assistantMessage += contentDelta;
            this.streamStatus.set("Typing...");

            this.messages.update((msgs) => {
              const newMsgs = [...msgs];
              newMsgs[newMsgs.length - 1] = {
                ...newMsgs[newMsgs.length - 1],
                text: assistantMessage,
              };
              return newMsgs;
            });
            return;
          }

          const reasoningDelta = this.extractDeltaReasoning(delta);
          if (reasoningDelta) {
            reasoningMessage += reasoningDelta;
            if (!assistantMessage) {
              this.streamStatus.set("Reasoning...");
              this.messages.update((msgs) => {
                const newMsgs = [...msgs];
                newMsgs[newMsgs.length - 1] = {
                  ...newMsgs[newMsgs.length - 1],
                  text: reasoningMessage,
                };
                return newMsgs;
              });
            }
            return;
          }

          const fullMessageContent = this.extractMessageContent(
            data.choices?.[0]?.message?.content,
          );
          if (fullMessageContent && !assistantMessage) {
            assistantMessage = fullMessageContent;
            this.messages.update((msgs) => {
              const newMsgs = [...msgs];
              newMsgs[newMsgs.length - 1] = {
                ...newMsgs[newMsgs.length - 1],
                text: assistantMessage,
              };
              return newMsgs;
            });
          }
        } catch (e) {
          console.warn("Failed to parse SSE JSON", e);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        buffer += chunk;

        const consumed = this.consumeSsePayloads(buffer);
        buffer = consumed.remainder;

        for (const dataStr of consumed.payloads) {
          if (dataStr === "[DONE]") continue;
          processPayload(dataStr);
        }
      }

      const trailing = this.consumeSsePayloads(buffer, true);
      for (const dataStr of trailing.payloads) {
        if (dataStr === "[DONE]") continue;
        processPayload(dataStr);
      }

      this.apiLog.set({
        timestamp: new Date().toISOString(),
        level: "info",
        message: `Chat request completed (${this.selectedModel().id})`,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.apiLog.set({
        timestamp: new Date().toISOString(),
        level: "error",
        message: `Chat request failed: ${msg}`,
      });
      this.apiError.set("Failed to send message. Please try again.");
      console.error(error);
    } finally {
      this.isLoading.set(false);
      this.streamStatus.set(null);
    }
  }

  /**
   * Check if RAG Search tool is enabled
   */
  isRAGSearchEnabled(): boolean {
    return this.selectedTools().includes("search_knowledge_base");
  }

  /**
   * Upload document content to RAG knowledge base
   * Auto-creates a thread if one doesn't exist
   */
  async uploadToRAG(
    content: string,
    filename?: string,
  ): Promise<{ sourceId: string; chunksIndexed: number } | null> {
    this.ragUploadStatus.set({ uploading: true });

    try {
      // If no thread exists, we need one for scoped storage
      let threadId = this.currentThreadId();
      if (!threadId) {
        // Create a placeholder thread by making a minimal request
        // The thread will be created when the user sends their first message
        // For now, generate a temporary ID client-side that will be used
        threadId = `rag-${Date.now()}-${
          Math.random().toString(36).slice(2, 9)
        }`;
        this.currentThreadId.set(threadId);
      }

      const token = this.userService.getToken();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const response = await fetch("http://localhost:8000/api/rag/upload", {
        method: "POST",
        headers,
        body: JSON.stringify({
          content,
          threadId,
          metadata: filename
            ? { filename, uploadedAt: Date.now() }
            : { uploadedAt: Date.now() },
        }),
      });

      if (response.status === 401 || response.status === 403) {
        this.userService.handleAuthError(response.status);
        throw new Error("Authentication failed");
      }

      if (!response.ok) {
        const error = await response.json().catch(() => ({
          error: response.statusText,
        }));
        throw new Error(error.error || "Upload failed");
      }

      const result = await response.json();

      this.ragUploadStatus.set(null);

      // Update document count
      this.ragDocuments.update((count) => count + result.chunksIndexed);

      return { sourceId: result.sourceId, chunksIndexed: result.chunksIndexed };
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : "Failed to upload to RAG";
      this.ragUploadStatus.set({ uploading: false, error: message });
      console.error("[RAG Upload]", error);
      return null;
    }
  }

  /**
   * Get RAG stats for the current thread
   */
  async refreshRAGStats(): Promise<void> {
    const threadId = this.currentThreadId();

    try {
      const token = this.userService.getToken();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const response = await fetch("http://localhost:8000/api/rag/stats", {
        method: "POST",
        headers,
        body: JSON.stringify({ threadId: threadId || "" }),
      });

      if (response.status === 401 || response.status === 403) {
        this.userService.handleAuthError(response.status);
        return;
      }

      if (response.ok) {
        const stats = await response.json();
        this.ragDocuments.set(stats.documentCount || 0);
      }
    } catch (error) {
      console.error("[RAG Stats]", error);
    }
  }

  // TTS State
  isTTSLoading = signal(false);
  ttsError = signal<string | null>(null);

  /**
   * Convert text to speech using TTS endpoint
   * Works with mini models: gpt-4o-mini-tts, tts-1, tts-1-hd
   */
  async textToSpeech(text: string, options?: {
    model?: "gpt-4o-mini-tts" | "tts-1" | "tts-1-hd";
    voice?:
      | "alloy"
      | "ash"
      | "ballad"
      | "coral"
      | "echo"
      | "fable"
      | "onyx"
      | "nova"
      | "sage"
      | "shimmer"
      | "verse";
    format?: "mp3" | "opus" | "aac" | "flac" | "wav";
    speed?: number;
    instructions?: string;
  }): Promise<AudioData | null> {
    if (!text.trim()) {
      this.ttsError.set("No text to convert");
      return null;
    }

    // Limit text to 4096 characters (API limit)
    const truncatedText = text.slice(0, 4096);

    this.isTTSLoading.set(true);
    this.ttsError.set(null);

    try {
      const token = this.userService.getToken();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const response = await fetch("http://localhost:8000/api/tts", {
        method: "POST",
        headers,
        body: JSON.stringify({
          input: truncatedText,
          model: options?.model || "gpt-4o-mini-tts",
          voice: options?.voice || "alloy",
          format: options?.format || "mp3",
          speed: options?.speed || 1.0,
          instructions: options?.instructions,
        }),
      });

      if (response.status === 401 || response.status === 403) {
        this.userService.handleAuthError(response.status);
        return null;
      }

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({
          error: "TTS request failed",
        }));
        this.ttsError.set(errorData.error || `TTS failed: ${response.status}`);
        return null;
      }

      // Convert ArrayBuffer to base64
      const audioBuffer = await response.arrayBuffer();
      const base64 = btoa(
        new Uint8Array(audioBuffer)
          .reduce((data, byte) => data + String.fromCharCode(byte), ""),
      );

      const format = options?.format || "mp3";
      return {
        data: base64,
        format,
        transcript: truncatedText,
      };
    } catch (error) {
      console.error("[TTS Error]", error);
      this.ttsError.set("Failed to generate speech");
      return null;
    } finally {
      this.isTTSLoading.set(false);
    }
  }

  // Video Generation State
  isVideoGenerating = signal(false);
  videoProgress = signal(0);
  videoError = signal<string | null>(null);

  /**
   * Check if a model is a video generation model (Sora)
   */
  isVideoModel(model: Model): boolean {
    return model.outputModalities?.includes("video") ||
      model.features?.includes("video_generation") ||
      model.id.includes("sora");
  }

  /**
   * Generate a video using Sora
   */
  async generateVideo(prompt: string, options?: {
    model?: "sora-2" | "sora-2-pro";
    seconds?: 4 | 8 | 12;
    size?: "720x1280" | "1280x720" | "1024x1792" | "1792x1024";
  }): Promise<VideoData | null> {
    if (!prompt.trim()) {
      this.videoError.set("No prompt provided");
      return null;
    }

    this.isVideoGenerating.set(true);
    this.videoProgress.set(0);
    this.videoError.set(null);

    try {
      const token = this.userService.getToken();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      // Step 1: Create the video generation job
      const createResponse = await fetch("http://localhost:8000/api/video", {
        method: "POST",
        headers,
        body: JSON.stringify({
          prompt,
          model: options?.model || "sora-2",
          seconds: options?.seconds || 4,
          size: options?.size || "1280x720",
        }),
      });

      if (!createResponse.ok) {
        const errorData = await createResponse.json().catch(() => ({
          error: "Video creation failed",
        }));
        this.videoError.set(
          errorData.error || `Video creation failed: ${createResponse.status}`,
        );
        return null;
      }

      const job = await createResponse.json();
      console.log("[Video] Job created:", job.id);

      // Step 2: Poll for completion
      const videoData = await this.pollVideoStatus(job.id, headers);
      return videoData;
    } catch (error) {
      console.error("[Video Error]", error);
      this.videoError.set("Failed to generate video");
      return null;
    } finally {
      this.isVideoGenerating.set(false);
    }
  }

  /**
   * Poll video job status until completion
   */
  private async pollVideoStatus(
    jobId: string,
    headers: Record<string, string>,
  ): Promise<VideoData | null> {
    const maxAttempts = 360; // 30 minutes at 5 second intervals (Sora can take a long time)
    const pollInterval = 5000; // 5 seconds

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const statusResponse = await fetch(
        `http://localhost:8000/api/video/${jobId}`,
        {
          method: "GET",
          headers,
        },
      );

      if (!statusResponse.ok) {
        this.videoError.set("Failed to check video status");
        return null;
      }

      const job = await statusResponse.json();
      this.videoProgress.set(job.progress || 0);

      console.log(
        `[Video] Poll ${
          attempt + 1
        }: status=${job.status}, progress=${job.progress}%`,
      );

      if (job.status === "completed") {
        // Download the video
        const videoUrl = await this.downloadVideo(jobId, headers);
        if (videoUrl) {
          return {
            url: videoUrl,
            jobId: job.id,
            status: "completed",
            progress: 100,
            model: job.model,
            prompt: job.prompt,
            seconds: parseInt(job.seconds),
            size: job.size,
          };
        }
        return null;
      }

      if (job.status === "failed") {
        this.videoError.set(job.error?.message || "Video generation failed");
        return null;
      }

      // Wait before next poll
      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }

    this.videoError.set("Video generation timed out");
    return null;
  }

  /**
   * Download video content and return blob URL
   */
  private async downloadVideo(
    jobId: string,
    headers: Record<string, string>,
  ): Promise<string | null> {
    try {
      const response = await fetch(
        `http://localhost:8000/api/video/${jobId}/content`,
        {
          method: "GET",
          headers,
        },
      );

      if (!response.ok) {
        this.videoError.set("Failed to download video");
        return null;
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      console.log(`[Video] Downloaded ${blob.size} bytes, URL: ${url}`);
      return url;
    } catch (error) {
      console.error("[Video Download Error]", error);
      return null;
    }
  }

  // ─── Memory API (RLM) ─────────────────────────────────────────────

  async listMemories(
    options: { limit?: number; offset?: number; query?: string } = {},
  ): Promise<MemoryEntryPayload[]> {
    const params = new URLSearchParams();
    if (options.limit) params.set("limit", String(options.limit));
    if (options.offset) params.set("offset", String(options.offset));
    if (options.query) params.set("q", options.query);

    const suffix = params.toString() ? `?${params.toString()}` : "";
    const payload = await this.requestJson<{ memories?: unknown[] }>(
      `http://localhost:8000/api/memory${suffix}`,
    );

    const list = Array.isArray(payload.memories) ? payload.memories : [];
    return list
      .map((item) => this.normalizeMemoryEntry(item))
      .filter((item): item is MemoryEntryPayload => item !== null);
  }

  async searchMemories(
    query: string,
    limit = 25,
  ): Promise<MemoryEntryPayload[]> {
    const payload = await this.requestJson<{ results?: unknown[] }>(
      "http://localhost:8000/api/memory/search",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, limit }),
      },
    );

    const rows = Array.isArray(payload.results) ? payload.results : [];
    const extracted = rows.map((row) => {
      if (
        row && typeof row === "object" &&
        "memory" in (row as Record<string, unknown>)
      ) {
        return (row as Record<string, unknown>).memory;
      }
      return row;
    });

    return extracted
      .map((item) => this.normalizeMemoryEntry(item))
      .filter((item): item is MemoryEntryPayload => item !== null);
  }

  async createMemory(input: {
    content: string;
    memoryType?: string;
    importance?: number;
    tags?: string[];
    metadata?: Record<string, unknown>;
    sourceThreadId?: string;
  }): Promise<MemoryEntryPayload> {
    const metadata = {
      ...(input.metadata || {}),
      tags: Array.isArray(input.tags)
        ? input.tags.map((tag) => String(tag).trim()).filter((tag) =>
          tag.length > 0
        )
        : undefined,
    };

    const payload = await this.requestJson<unknown>(
      "http://localhost:8000/api/memory",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: input.content,
          memoryType: input.memoryType || "general",
          importance: input.importance ?? 0.5,
          sourceThreadId: input.sourceThreadId,
          metadata,
        }),
      },
    );

    const normalized = this.normalizeMemoryEntry(payload);
    if (!normalized) {
      throw new Error("Invalid memory payload returned by server");
    }

    return normalized;
  }

  async deleteMemory(memoryId: string): Promise<void> {
    await this.requestJson(
      `http://localhost:8000/api/memory/${
        encodeURIComponent(this.normalizePathId(memoryId))
      }`,
      { method: "DELETE" },
    );
  }

  async getMemoryStats(): Promise<MemoryStatsPayload> {
    const payload = await this.requestJson<Partial<MemoryStatsPayload>>(
      "http://localhost:8000/api/memory/stats",
    );

    return {
      totalMemories: Number(payload.totalMemories || 0),
      byType: payload.byType && typeof payload.byType === "object"
        ? payload.byType as Record<string, number>
        : {},
      avgImportance: Number(payload.avgImportance || 0),
      totalAccessCount: Number(payload.totalAccessCount || 0),
      recent24h: Number(payload.recent24h || 0),
      storageBytes: Number(payload.storageBytes || 0),
      storageHuman: String(payload.storageHuman || "0 B"),
      oldestMemory: payload.oldestMemory,
      newestMemory: payload.newestMemory,
    };
  }
  // ─── Agent API ─────────────────────────────────────────────────────

  /**
   * Get available agents via GET /api/agents
   */
  async getAgents(): Promise<AgentDefinitionPayload[]> {
    const token = this.userService.getToken();
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const response = await fetch("http://localhost:8000/api/agents", {
      headers,
    });

    if (response.status === 401 || response.status === 403) {
      this.userService.handleAuthError(response.status);
      throw new Error("Authentication failed");
    }

    if (!response.ok) {
      throw new Error("Failed to fetch agents");
    }

    const data = await response.json();
    const agents = data.agents || data || [];
    return Array.isArray(agents) ? agents as AgentDefinitionPayload[] : [];
  }

  /**
   * Execute a task on a specific agent via POST /api/agents/:name/execute
   */
  async executeAgent(
    agentName: string,
    task: string,
  ): Promise<Record<string, unknown>> {
    const token = this.userService.getToken();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const response = await fetch(
      `http://localhost:8000/api/agents/${
        encodeURIComponent(agentName)
      }/execute`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ task }),
      },
    );

    if (response.status === 401 || response.status === 403) {
      this.userService.handleAuthError(response.status);
      throw new Error("Authentication failed");
    }

    if (!response.ok) {
      const err = await response.json().catch(() => ({
        error: "Execution failed",
      }));
      throw new Error(err.error || "Agent execution failed");
    }

    return await response.json();
  }

  // ─── Workflow API ──────────────────────────────────────────────────

  /**
   * Start a workflow via POST /api/workflows/:workflowId/start
   */
  async startWorkflow(
    workflowId: string,
    input: Record<string, unknown>,
  ): Promise<WorkflowStartResponse> {
    const token = this.userService.getToken();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const response = await fetch(
      `http://localhost:8000/api/workflows/${
        encodeURIComponent(workflowId)
      }/start`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ input }),
      },
    );

    if (response.status === 401 || response.status === 403) {
      this.userService.handleAuthError(response.status);
      throw new Error("Authentication failed");
    }

    if (!response.ok) {
      const err = await response.json().catch(() => ({
        error: "Workflow start failed",
      }));
      throw new Error(err.error || "Failed to start workflow");
    }

    return await response.json();
  }

  /**
   * Get workflow execution status via GET /api/workflows/executions/:executionId
   */
  async getWorkflowStatus(
    executionId: string,
  ): Promise<WorkflowStatusResponse> {
    const token = this.userService.getToken();
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const response = await fetch(
      `http://localhost:8000/api/workflows/executions/${
        encodeURIComponent(executionId)
      }`,
      {
        headers,
      },
    );

    if (response.status === 401 || response.status === 403) {
      this.userService.handleAuthError(response.status);
      throw new Error("Authentication failed");
    }

    if (!response.ok) {
      throw new Error("Failed to fetch workflow status");
    }

    return await response.json();
  }

  /**
   * Approve or reject a workflow approval request via POST /api/workflows/approvals/:approvalId
   */
  async approveWorkflow(
    approvalId: string,
    approved: boolean,
  ): Promise<Record<string, unknown>> {
    const token = this.userService.getToken();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const response = await fetch(
      `http://localhost:8000/api/workflows/approvals/${
        encodeURIComponent(approvalId)
      }`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ approved }),
      },
    );

    if (response.status === 401 || response.status === 403) {
      this.userService.handleAuthError(response.status);
      throw new Error("Authentication failed");
    }

    if (!response.ok) {
      const err = await response.json().catch(() => ({
        error: "Approval failed",
      }));
      throw new Error(err.error || "Failed to process approval");
    }

    return await response.json();
  }

  // ─── Workflow Management API ───────────────────────────────────────

  async listWorkflows(): Promise<WorkflowDefinitionPayload[]> {
    const token = this.userService.getToken();
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await fetch("http://localhost:8000/api/workflows", { headers });
    if (!res.ok) return [];
    const payload = await res.json();
    return Array.isArray(payload) ? payload as WorkflowDefinitionPayload[] : [];
  }

  async createWorkflow(
    workflow: Partial<WorkflowDefinitionPayload>,
  ): Promise<WorkflowDefinitionPayload> {
    const token = this.userService.getToken();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await fetch("http://localhost:8000/api/workflows", {
      method: "POST",
      headers,
      body: JSON.stringify(workflow),
    });
    if (!res.ok) throw new Error("Failed to create workflow");
    return res.json();
  }

  async updateWorkflow(
    id: string,
    workflow: Partial<WorkflowDefinitionPayload>,
  ): Promise<WorkflowDefinitionPayload> {
    const token = this.userService.getToken();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await fetch(`http://localhost:8000/api/workflows/${id}`, {
      method: "PUT",
      headers,
      body: JSON.stringify(workflow),
    });
    if (!res.ok) throw new Error("Failed to update workflow");
    return res.json();
  }

  async deleteWorkflow(id: string): Promise<void> {
    const token = this.userService.getToken();
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await fetch(`http://localhost:8000/api/workflows/${id}`, {
      method: "DELETE",
      headers,
    });
    if (!res.ok) throw new Error("Failed to delete workflow");
  }

  async getWorkflowDefinition(id: string): Promise<WorkflowDefinitionPayload> {
    return await this.requestJson<WorkflowDefinitionPayload>(
      `http://localhost:8000/api/workflows/${encodeURIComponent(id)}`,
    );
  }

  async getWorkflowEvents(
    executionId: string,
  ): Promise<WorkflowEventResponse[]> {
    const payload = await this.requestJson<
      { events?: WorkflowEventResponse[] }
    >(
      `http://localhost:8000/api/workflows/executions/${
        encodeURIComponent(executionId)
      }/events`,
    );
    return payload.events || [];
  }

  // ─── System Hub API ─────────────────────────────────────────────────

  async getSystemOverview(): Promise<SystemOverviewPayload> {
    return await this.requestJson<SystemOverviewPayload>(
      "http://localhost:8000/api/system/overview",
    );
  }

  async getSystemProviders(): Promise<SystemProviderStatus[]> {
    const payload = await this.requestJson<
      { providers?: SystemProviderStatus[] }
    >(
      "http://localhost:8000/api/system/providers",
    );
    return payload.providers || [];
  }

  async updateSystemProvider(
    providerId: string,
    patch: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const payload = await this.requestJson<
      { config?: Record<string, unknown> }
    >(
      `http://localhost:8000/api/system/providers/${
        encodeURIComponent(providerId)
      }`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      },
    );
    return payload.config || {};
  }

  async testSystemProvider(
    providerId: string,
    payload: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    return await this.requestJson<Record<string, unknown>>(
      `http://localhost:8000/api/system/providers/${
        encodeURIComponent(providerId)
      }/test`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
  }

  async getSystemModelDefaults(): Promise<SystemModelDefaults> {
    return await this.requestJson<SystemModelDefaults>(
      "http://localhost:8000/api/system/model-defaults",
    );
  }

  async updateSystemModelDefaults(
    patch: Partial<SystemModelDefaults>,
  ): Promise<SystemModelDefaults> {
    const updated = await this.requestJson<SystemModelDefaults>(
      "http://localhost:8000/api/system/model-defaults",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      },
    );

    this.systemModelDefaults.set(updated);
    if (updated.chat !== DISABLED_MODEL_VALUE) {
      const preferred = this.availableModels().find((m) =>
        m.id === updated.chat
      );
      if (preferred) {
        this.selectedModel.set(preferred);
      }
    }

    return updated;
  }

  async getSystemDataStats(): Promise<SystemDataStats> {
    return await this.requestJson<SystemDataStats>(
      "http://localhost:8000/api/system/data",
    );
  }

  async getSystemToolsCatalog(): Promise<ToolCatalogItem[]> {
    const payload = await this.requestJson<{ tools?: ToolCatalogItem[] }>(
      "http://localhost:8000/api/system/tools/catalog",
    );
    return payload.tools || [];
  }

  async getSystemToolsPolicy(): Promise<Record<string, boolean>> {
    const payload = await this.requestJson<
      { policy?: Record<string, boolean> }
    >(
      "http://localhost:8000/api/system/tools/policy",
    );
    return payload.policy || {};
  }

  async updateSystemToolsPolicy(
    patch: Record<string, boolean>,
  ): Promise<Record<string, boolean>> {
    const payload = await this.requestJson<
      { policy?: Record<string, boolean> }
    >(
      "http://localhost:8000/api/system/tools/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      },
    );
    return payload.policy || {};
  }

  async getSystemToolsUsage(): Promise<{ name: string; calls: number }[]> {
    const payload = await this.requestJson<
      { usage?: { name: string; calls: number }[] }
    >(
      "http://localhost:8000/api/system/tools/usage",
    );
    return payload.usage || [];
  }

  // ─── Agents CRUD API ───────────────────────────────────────────────

  async createAgent(
    definition: Partial<AgentDefinitionPayload>,
  ): Promise<AgentDefinitionPayload> {
    return await this.requestJson<AgentDefinitionPayload>(
      "http://localhost:8000/api/agents",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(definition),
      },
    );
  }

  async updateAgent(
    id: string,
    patch: Partial<AgentDefinitionPayload>,
  ): Promise<AgentDefinitionPayload> {
    return await this.requestJson<AgentDefinitionPayload>(
      `http://localhost:8000/api/agents/${
        encodeURIComponent(this.normalizePathId(id))
      }`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      },
    );
  }

  async deleteAgent(id: string): Promise<void> {
    await this.requestJson(
      `http://localhost:8000/api/agents/${
        encodeURIComponent(this.normalizePathId(id))
      }`,
      { method: "DELETE" },
    );
  }

  async getAgentsCatalog(): Promise<AgentsCatalogPayload> {
    const payload = await this.requestJson<Partial<AgentsCatalogPayload>>(
      "http://localhost:8000/api/agents/catalog",
    );

    return {
      updatedAt: payload.updatedAt,
      models: Array.isArray(payload.models) ? payload.models as Model[] : [],
      tools: Array.isArray(payload.tools)
        ? payload.tools as ToolCatalogItem[]
        : [],
      orchestrationRoles: Array.isArray(payload.orchestrationRoles)
        ? payload.orchestrationRoles.map((item) => String(item)).filter((
          item,
        ) => item.length > 0)
        : [],
      capabilities: Array.isArray(payload.capabilities)
        ? payload.capabilities.map((item) => String(item)).filter((item) =>
          item.length > 0
        )
        : [],
    };
  }

  // ─── DGM API ──────────────────────────────────────────────────────

  async startDGMRun(
    baseAgentPath: string,
    config: DGMConfigPayload = {},
  ): Promise<{ runId: string }> {
    return await this.requestJson<{ runId: string }>(
      "http://localhost:8000/api/dgm/runs",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseAgentPath, config }),
      },
    );
  }

  async listDGMRuns(limit = 20): Promise<DGMRunPayload[]> {
    const payload = await this.requestJson<{ runs?: DGMRunPayload[] }>(
      `http://localhost:8000/api/dgm/runs?limit=${
        Math.max(1, Math.min(limit, 100))
      }`,
    );
    return Array.isArray(payload.runs) ? payload.runs : [];
  }

  async getDGMRun(runId: string): Promise<DGMRunSummaryPayload> {
    return await this.requestJson<DGMRunSummaryPayload>(
      `http://localhost:8000/api/dgm/runs/${
        encodeURIComponent(this.normalizePathId(runId))
      }`,
    );
  }

  async pauseDGMRun(runId: string): Promise<{ runId: string; status: string }> {
    return await this.requestJson<{ runId: string; status: string }>(
      `http://localhost:8000/api/dgm/runs/${
        encodeURIComponent(this.normalizePathId(runId))
      }/pause`,
      { method: "POST" },
    );
  }

  async resumeDGMRun(
    runId: string,
  ): Promise<{ runId: string; status: string }> {
    return await this.requestJson<{ runId: string; status: string }>(
      `http://localhost:8000/api/dgm/runs/${
        encodeURIComponent(this.normalizePathId(runId))
      }/resume`,
      { method: "POST" },
    );
  }

  async stopDGMRun(runId: string): Promise<{ runId: string; status: string }> {
    return await this.requestJson<{ runId: string; status: string }>(
      `http://localhost:8000/api/dgm/runs/${
        encodeURIComponent(this.normalizePathId(runId))
      }/stop`,
      { method: "POST" },
    );
  }

  async getDGMIterations(
    runId: string,
    limit = 200,
  ): Promise<DGMIterationPayload[]> {
    const payload = await this.requestJson<
      { iterations?: DGMIterationPayload[] }
    >(
      `http://localhost:8000/api/dgm/runs/${
        encodeURIComponent(this.normalizePathId(runId))
      }/iterations?limit=${Math.max(1, Math.min(limit, 1000))}`,
    );
    return Array.isArray(payload.iterations) ? payload.iterations : [];
  }

  async getDGMBaseAgents(basePath?: string): Promise<DGMBaseAgentPayload[]> {
    const query = basePath && basePath.trim().length > 0
      ? `?basePath=${encodeURIComponent(basePath.trim())}`
      : "";
    const payload = await this.requestJson<{ agents?: DGMBaseAgentPayload[] }>(
      `http://localhost:8000/api/dgm/base-agents${query}`,
    );
    return Array.isArray(payload.agents) ? payload.agents : [];
  }

  async listDGMAgents(runId: string): Promise<DGMAgentPayload[]> {
    const payload = await this.requestJson<{ agents?: DGMAgentPayload[] }>(
      `http://localhost:8000/api/dgm/runs/${
        encodeURIComponent(this.normalizePathId(runId))
      }/agents`,
    );
    return Array.isArray(payload.agents) ? payload.agents : [];
  }

  async getDGMAgent(runId: string, agentId: string): Promise<DGMAgentPayload> {
    const payload = await this.requestJson<{ agent: DGMAgentPayload }>(
      `http://localhost:8000/api/dgm/runs/${
        encodeURIComponent(this.normalizePathId(runId))
      }/agents/${encodeURIComponent(this.normalizePathId(agentId))}`,
    );
    return payload.agent;
  }

  async getDGMTree(runId: string): Promise<DGMAgentPayload[]> {
    const payload = await this.requestJson<{ tree?: DGMAgentPayload[] }>(
      `http://localhost:8000/api/dgm/runs/${
        encodeURIComponent(this.normalizePathId(runId))
      }/tree`,
    );
    return Array.isArray(payload.tree) ? payload.tree : [];
  }

  async getDGMLogs(runId: string, limit = 200): Promise<{
    iterations: Record<string, unknown>[];
    evaluations: Record<string, unknown>[];
  }> {
    return await this.requestJson<{
      iterations: Record<string, unknown>[];
      evaluations: Record<string, unknown>[];
    }>(
      `http://localhost:8000/api/dgm/runs/${
        encodeURIComponent(this.normalizePathId(runId))
      }/logs?limit=${Math.max(1, Math.min(limit, 500))}`,
    );
  }

  private extractMessageContent(content: unknown): string {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";

    return content
      .map((part) => {
        if (!part || typeof part !== "object") return "";
        const value = (part as Record<string, unknown>).text;
        return typeof value === "string" ? value : "";
      })
      .join("");
  }

  private extractDeltaText(delta: unknown): string {
    if (!delta || typeof delta !== "object") return "";
    return this.extractMessageContent(
      (delta as Record<string, unknown>).content,
    );
  }

  private extractDeltaReasoning(delta: unknown): string {
    if (!delta || typeof delta !== "object") return "";
    const value = (delta as Record<string, unknown>).reasoning_content;
    if (typeof value === "string") return value;
    return this.extractMessageContent(value);
  }

  private consumeSsePayloads(
    buffer: string,
    flush = false,
  ): { payloads: string[]; remainder: string } {
    const normalized = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const blocks = normalized.split("\n\n");
    let remainder = blocks.pop() ?? "";

    if (flush && remainder.trim()) {
      blocks.push(remainder);
      remainder = "";
    }

    const payloads: string[] = [];
    for (const block of blocks) {
      const dataLines: string[] = [];
      for (const rawLine of block.split("\n")) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        dataLines.push(line.slice(5).trimStart());
      }
      if (dataLines.length > 0) payloads.push(dataLines.join("\n"));
    }

    return { payloads, remainder };
  }

  private normalizePathId(value: string): string {
    let current = String(value || "");
    for (let i = 0; i < 3; i++) {
      try {
        const decoded = decodeURIComponent(current);
        if (decoded === current) break;
        current = decoded;
      } catch {
        break;
      }
    }
    return current;
  }

  private normalizeMemoryEntry(raw: unknown): MemoryEntryPayload | null {
    if (!raw || typeof raw !== "object") return null;
    const value = raw as Record<string, unknown>;
    if (typeof value.id !== "string" || typeof value.content !== "string") {
      return null;
    }

    return {
      id: value.id,
      content: value.content,
      memoryType: String(value.memoryType || value.memory_type || "general"),
      importance: Number(value.importance || 0),
      accessCount: Number(value.accessCount || value.access_count || 0),
      metadata: value.metadata && typeof value.metadata === "object"
        ? value.metadata as Record<string, unknown>
        : {},
      sourceThreadId: typeof value.sourceThreadId === "string"
        ? value.sourceThreadId
        : typeof value.source_thread_id === "string"
        ? value.source_thread_id
        : undefined,
      createdAt: String(
        value.createdAt || value.created_at || new Date().toISOString(),
      ),
      updatedAt: String(
        value.updatedAt || value.updated_at || new Date().toISOString(),
      ),
    };
  }
  private buildAuthHeaders(
    extra: Record<string, string> = {},
  ): Record<string, string> {
    const headers: Record<string, string> = { ...extra };
    const token = this.userService.getToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
    return headers;
  }

  private async requestJson<T = unknown>(
    url: string,
    init: RequestInit = {},
  ): Promise<T> {
    const headers = this.buildAuthHeaders(
      init.headers as Record<string, string> || {},
    );

    const response = await fetch(url, {
      ...init,
      headers,
    });

    if (response.status === 401 || response.status === 403) {
      this.userService.handleAuthError(response.status);
      throw new Error("Authentication failed");
    }

    if (!response.ok) {
      const err = await response.json().catch(() => ({
        error: `${response.status} ${response.statusText}`,
      }));
      throw new Error(err.error || "Request failed");
    }

    return await response.json();
  }
}
