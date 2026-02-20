import { CommonModule } from "@angular/common";
import {
  ChangeDetectorRef,
  Component,
  computed,
  effect,
  inject,
  OnDestroy,
  signal,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import {
  AgentDefinitionPayload,
  AgentsCatalogPayload,
  DISABLED_MODEL_VALUE,
  LlmService,
  Model,
  SystemDataStats,
  SystemModelDefaults,
  SystemOverviewPayload,
  SystemProviderStatus,
  ToolCatalogItem,
} from "../../services/llm.service";
import {
  registerWebMCPTools,
  type WebMCPToolDescriptor,
} from "../../services/webmcp-hook";

interface ProviderDraft {
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
  notes: string;
}

interface AgentFormData {
  name: string;
  displayName: string;
  description: string;
  systemPrompt: string;
  defaultModel: string;
  tools: string[];
  orchestrationRoles: string[];
  capabilities: string[];
  isActive: boolean;
}

@Component({
  selector: "app-system-popup",
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: "./system-popup.component.html",
})
export class SystemPopupComponent implements OnDestroy {
  llmService = inject(LlmService);
  private cdr = inject(ChangeDetectorRef);

  activeTab = signal<
    "system" | "providers" | "models" | "data" | "tools" | "agents"
  >("system");
  isLoading = signal(false);
  isSaving = signal(false);
  error = signal<string | null>(null);

  /* ── Item 2: System-tab activity log ── */
  systemLogs = signal<{ timestamp: string; level: string; message: string }[]>(
    [],
  );

  /* ── Item 5: Tools pagination ── */
  toolsPage = signal(0);
  readonly toolsPageSize = 12;

  systemOverview = signal<SystemOverviewPayload | null>(null);
  providers = signal<SystemProviderStatus[]>([]);
  providerDrafts = signal<Record<string, ProviderDraft>>({});
  providerMessages = signal<Record<string, string>>({});
  providerValidation = signal<Record<string, string | null>>({});
  providerBusy = signal<Record<string, "save" | "test" | null>>({});
  expandedProviders = signal<Set<string>>(new Set());

  modelDefaults = signal<SystemModelDefaults | null>(null);
  modelValidation = signal<string[]>([]);
  modelMessage = signal<string | null>(null);

  dataStats = signal<SystemDataStats | null>(null);

  toolsCatalog = signal<ToolCatalogItem[]>([]);
  toolsPolicy = signal<Record<string, boolean>>({});
  toolsUsage = signal<{ name: string; calls: number }[]>([]);
  toolsMessage = signal<string | null>(null);

  agents = signal<AgentDefinitionPayload[]>([]);
  displayAgents = computed(() => {
    const all = this.agents();
    const configuredNames = new Set(
      all
        .filter((agent) => !agent.isBuiltin)
        .map((agent) => String(agent.name || "").trim().toLowerCase())
        .filter((name) => name.length > 0),
    );

    return all.filter((agent) => {
      if (!agent.isBuiltin) return true;
      const name = String(agent.name || "").trim().toLowerCase();
      return !configuredNames.has(name);
    });
  });
  agentCatalog = signal<AgentsCatalogPayload | null>(null);
  editingAgentId = signal<string | null>(null);
  agentMessage = signal<string | null>(null);
  customTool = "";
  customRole = "";
  customCapability = "";
  customModel = "";
  private webmcpCleanup: (() => void) | null = null;
  readonly disabledModelValue = DISABLED_MODEL_VALUE;
  agentForm: AgentFormData = this.emptyAgentForm();

  readonly tabs = [
    { id: "system", label: "System", icon: "fas fa-server" },
    { id: "providers", label: "Providers", icon: "fas fa-plug" },
    { id: "models", label: "AI Model", icon: "fas fa-brain" },
    { id: "data", label: "Data", icon: "fas fa-database" },
    { id: "tools", label: "Tools", icon: "fas fa-tools" },
    { id: "agents", label: "Agents", icon: "fas fa-robot" },
  ] as const;

  readonly modelRows: {
    key: keyof SystemModelDefaults;
    label: string;
    hint: string;
  }[] = [
    { key: "chat", label: "Chat", hint: "Primary conversational model" },
    {
      key: "reasoning",
      label: "Reasoning",
      hint: "Multi-step reasoning model",
    },
    {
      key: "looplm_reasoning",
      label: "LoopLM Reasoning",
      hint: "LoopLM sidecar reasoning model (GGUF/local compatible)",
    },
    {
      key: "dgm_default",
      label: "DGM Default",
      hint: "Default model for DGM self-improving agents",
    },
    {
      key: "embedding",
      label: "Embeddings",
      hint: "Vector embedding generation",
    },
    { key: "memory", label: "Memory", hint: "RLM memory synthesis model" },
    {
      key: "image",
      label: "Image",
      hint: "Image generation and transformation",
    },
    { key: "video", label: "Video", hint: "Video generation model" },
    { key: "tts", label: "Text to Speech", hint: "Speech synthesis default" },
    { key: "audio", label: "Audio", hint: "Speech/audio understanding" },
    {
      key: "realtime",
      label: "Realtime",
      hint: "Low-latency realtime sessions",
    },
  ];

  readonly coreModelKeys: (keyof SystemModelDefaults)[] = [
    "chat",
    "reasoning",
    "embedding",
    "memory",
  ];

  readonly systemServiceOrder = [
    { id: "rlm", title: "RLM", subtitle: "Memory" },
    { id: "looplm", title: "LoopLM", subtitle: "Reasoning" },
    { id: "dgm", title: "DGM", subtitle: "Self-improvement" },
    { id: "postgresql", title: "PostgreSQL", subtitle: "Database" },
    {
      id: "container-connectivity",
      title: "Container",
      subtitle: "Connectivity",
    },
  ] as const;

  private readonly providersRequiringApiKey = new Set([
    "openai",
    "anthropic",
    "gemini",
    "openrouter",
    "azure",
  ]);
  private readonly providersRequiringBaseUrl = new Set([
    "openai-compatible",
    "local",
    "azure",
  ]);

  usageByTool = computed(() => {
    const map: Record<string, number> = {};
    for (const row of this.toolsUsage()) {
      map[row.name] = row.calls;
    }
    return map;
  });

  systemCards = computed(() => {
    const overview = this.systemOverview();
    const map = new Map<
      string,
      { status: string; details: string; checkedAt: number; latencyMs?: number }
    >();

    for (const service of overview?.services || []) {
      map.set(service.id, {
        status: service.status,
        details: service.details,
        checkedAt: service.checkedAt,
        latencyMs: service.latencyMs,
      });
    }

    return this.systemServiceOrder.map((target) => {
      const found = map.get(target.id);
      return {
        id: target.id,
        title: target.title,
        subtitle: target.subtitle,
        status: found?.status || "disabled",
        details: found?.details || "Not reported",
        checkedAt: found?.checkedAt || overview?.checkedAt || Date.now(),
        latencyMs: found?.latencyMs,
      };
    });
  });

  systemHealthSummary = computed(() => {
    const cards = this.systemCards();
    return {
      total: cards.length,
      healthy: cards.filter((c) => c.status === "healthy").length,
      degraded: cards.filter((c) => c.status === "degraded").length,
      down: cards.filter((c) => c.status === "down").length,
    };
  });

  availableAgentModels = computed(() => {
    const catalogModels = this.agentCatalog()?.models || [];
    const runtimeModels = this.llmService.availableModels();
    const merged = [...catalogModels, ...runtimeModels];
    const seen = new Set<string>();
    const out: Model[] = [];
    for (const model of merged) {
      if (!model?.id || seen.has(model.id)) continue;
      seen.add(model.id);
      out.push(model);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  });

  availableToolTags = computed(() => {
    const fromCatalog = this.agentCatalog()?.tools || [];
    const fromSystemTools = this.toolsCatalog();
    const values = [
      ...fromCatalog.map((t) => t.id),
      ...fromSystemTools.map((t) => t.id),
    ];
    return Array.from(new Set(values.filter((value) => !!value))).sort((a, b) =>
      a.localeCompare(b)
    );
  });

  availableRoleTags = computed(() => {
    const base = this.agentCatalog()?.orchestrationRoles || [];
    const values = [...base, "single", "group_chat", "magnetic_one"];
    return Array.from(new Set(values.filter((value) => !!value))).sort((a, b) =>
      a.localeCompare(b)
    );
  });

  availableCapabilityTags = computed(() => {
    const base = this.agentCatalog()?.capabilities || [];
    return Array.from(new Set(base.filter((value) => !!value))).sort((a, b) =>
      a.localeCompare(b)
    );
  });

  constructor() {
    effect(() => {
      const log = this.llmService.apiLog();
      if (log) {
        this.appendLog(log.level, log.message);
      }
    });

    const tools: WebMCPToolDescriptor[] = [
      {
        name: "system_popup_get_state",
        description: "Get current system popup tab and loading state.",
        handler: () => ({
          activeTab: this.activeTab(),
          isLoading: this.isLoading(),
          isSaving: this.isSaving(),
          hasError: !!this.error(),
          agentsCount: this.displayAgents().length,
          modelsCount: this.llmService.availableModels().length,
          toolsCount: this.toolsCatalog().length,
        }),
      },
      {
        name: "system_popup_set_tab",
        description: "Switch active tab in system popup.",
        inputSchema: {
          type: "object",
          properties: {
            tab: {
              type: "string",
              enum: [
                "system",
                "providers",
                "models",
                "data",
                "tools",
                "agents",
              ],
            },
          },
          required: ["tab"],
        },
        handler: (args) => {
          const tab = String(args?.["tab"] ?? "").trim();
          if (
            !["system", "providers", "models", "data", "tools", "agents"]
              .includes(tab)
          ) {
            return { error: "Invalid tab" };
          }
          this.activeTab.set(
            tab as
              | "system"
              | "providers"
              | "models"
              | "data"
              | "tools"
              | "agents",
          );
          return { success: true, activeTab: this.activeTab() };
        },
      },
      {
        name: "system_popup_refresh",
        description: "Reload all system popup data sections.",
        handler: async () => {
          await this.refreshData();
          return { success: true, activeTab: this.activeTab() };
        },
      },
      {
        name: "system_popup_close",
        description: "Close system popup overlay.",
        handler: () => {
          this.close();
          return { success: true };
        },
      },
      {
        name: "system_popup_start_create_agent",
        description: "Start creating a new agent definition.",
        handler: () => {
          this.startCreateAgent();
          return { success: true };
        },
      },
      {
        name: "system_popup_start_edit_agent",
        description: "Open existing agent in edit mode by id.",
        inputSchema: {
          type: "object",
          properties: { agentId: { type: "string" } },
          required: ["agentId"],
        },
        handler: (args) => {
          const agentId = String(args?.["agentId"] ?? "").trim();
          if (!agentId) return { error: "agentId is required" };
          const agent = this.displayAgents().find((row) => row.id === agentId);
          if (!agent) return { error: `Agent not found: ${agentId}` };
          this.startEditAgent(agent);
          return { success: true, agentId };
        },
      },
      {
        name: "system_popup_save_agent",
        description: "Persist the currently edited agent.",
        handler: async () => {
          await this.saveAgent();
          return { success: true, editingAgentId: this.editingAgentId() };
        },
      },
      {
        name: "system_popup_delete_agent",
        description: "Delete an agent by id.",
        inputSchema: {
          type: "object",
          properties: { agentId: { type: "string" } },
          required: ["agentId"],
        },
        handler: async (args) => {
          const agentId = String(args?.["agentId"] ?? "").trim();
          if (!agentId) return { error: "agentId is required" };
          await this.deleteAgent(agentId);
          return { success: true, agentId };
        },
      },
    ];

    this.webmcpCleanup = registerWebMCPTools(tools);
    this.refreshData();
  }

  ngOnDestroy(): void {
    this.webmcpCleanup?.();
    this.webmcpCleanup = null;
  }

  getActiveTabLabel(): string {
    return this.tabs.find((t) => t.id === this.activeTab())?.label || "System";
  }

  close() {
    this.llmService.isSystemOpen.set(false);
  }

  async refreshData() {
    this.isLoading.set(true);
    this.error.set(null);

    // Force models refresh
    await this.llmService.refreshModels();

    const results = await Promise.allSettled([
      this.llmService.getSystemOverview(),
      this.llmService.getSystemProviders(),
      this.llmService.getSystemModelDefaults(),
      this.llmService.getSystemDataStats(),
      this.llmService.getSystemToolsCatalog(),
      this.llmService.getSystemToolsPolicy(),
      this.llmService.getSystemToolsUsage(),
      this.llmService.getAgents(),
      this.llmService.getAgentsCatalog(),
    ]);

    try {
      if (results[0].status === "fulfilled") {
        this.systemOverview.set(results[0].value);
      }
      if (results[1].status === "fulfilled") {
        this.providers.set(results[1].value);
        this.seedProviderDrafts(results[1].value);
      }
      if (results[2].status === "fulfilled") {
        this.modelDefaults.set(results[2].value);
        this.revalidateModelDefaults();
      }
      if (results[3].status === "fulfilled") {
        this.dataStats.set(results[3].value);
      }
      if (results[4].status === "fulfilled") {
        this.toolsCatalog.set(results[4].value);
      }
      if (results[5].status === "fulfilled") {
        this.toolsPolicy.set(results[5].value);
      }
      if (results[6].status === "fulfilled") {
        this.toolsUsage.set(results[6].value);
      }
      if (results[7].status === "fulfilled") {
        this.agents.set(results[7].value);
      }
      if (results[8].status === "fulfilled") {
        this.agentCatalog.set(results[8].value);
      }

      if (!this.editingAgentId()) {
        this.agentForm.defaultModel = this.preferredAgentModel();
        this.cdr.markForCheck();
      }

      const failed = results.filter((r) => r.status === "rejected");
      if (failed.length > 0) {
        this.error.set(
          "Some sections failed to load. Check backend logs for details.",
        );
        this.appendLog("error", `${failed.length} section(s) failed to load`);
      }

      /* Seed activity log from provider statuses */
      const overview = this.systemOverview();
      const healthyProviders = this.providers().filter((p) =>
        p.status === "healthy"
      ).length;
      if (overview) {
        this.appendLog(
          "info",
          `System data refreshed – ${healthyProviders} healthy providers`,
        );
      }
      for (const p of this.providers()) {
        if (p.status === "down" || p.status === "degraded") {
          this.appendLog(
            "warn",
            `Provider ${p.label} status: ${p.status} – ${
              p.details || "no details"
            }`,
          );
        }
      }
    } finally {
      this.isLoading.set(false);
    }
  }

  private emptyAgentForm(): AgentFormData {
    return {
      name: "",
      displayName: "",
      description: "",
      systemPrompt: "",
      defaultModel: "",
      tools: [],
      orchestrationRoles: [],
      capabilities: [],
      isActive: true,
    };
  }

  private preferredAgentModel(): string {
    const defaults = this.modelDefaults();
    const ordered = [defaults?.chat, defaults?.reasoning]
      .map((value) => String(value || "").trim())
      .filter((value) => value.length > 0 && value !== this.disabledModelValue);

    if (ordered.length > 0) {
      return ordered[0];
    }

    const fromCatalog = this.availableAgentModels();
    if (fromCatalog.length > 0) {
      const reasoning = fromCatalog.find((model) =>
        model.features?.includes("reasoning")
      );
      return reasoning?.id || fromCatalog[0].id;
    }

    return "";
  }

  private seedProviderDrafts(providers: SystemProviderStatus[]) {
    const drafts: Record<string, ProviderDraft> = {};

    for (const provider of providers) {
      const saved = provider.savedConfig || {};
      const explicitEnabled = typeof saved.enabled === "boolean"
        ? saved.enabled
        : undefined;
      const knownApiKey = provider.hasApiKey || saved.hasApiKey === true;
      const requiresApiKey = this.providersRequiringApiKey.has(provider.id);

      drafts[provider.id] = {
        baseUrl: typeof saved.baseUrl === "string"
          ? saved.baseUrl
          : provider.baseUrl || "",
        apiKey: "",
        enabled: explicitEnabled ?? (requiresApiKey ? knownApiKey : true),
        notes: typeof saved.notes === "string" ? saved.notes : "",
      };
    }

    this.providerDrafts.set(drafts);
    this.revalidateProviders();
  }

  onProviderDraftChange(providerId: string) {
    this.providerValidation.update((current) => ({
      ...current,
      [providerId]: this.validateProvider(providerId, "save"),
    }));
  }

  toggleProviderExpand(providerId: string) {
    this.expandedProviders.update((current) => {
      const next = new Set(current);
      if (next.has(providerId)) {
        next.delete(providerId);
      } else {
        next.add(providerId);
      }
      return next;
    });
  }

  /* ── Tools pagination helpers ── */
  get toolsTotalPages(): number {
    return Math.max(
      1,
      Math.ceil(this.toolsCatalog().length / this.toolsPageSize),
    );
  }
  pagedTools(): ToolCatalogItem[] {
    const start = this.toolsPage() * this.toolsPageSize;
    return this.toolsCatalog().slice(start, start + this.toolsPageSize);
  }
  nextToolsPage() {
    if (this.toolsPage() < this.toolsTotalPages - 1) {
      this.toolsPage.update((p) => p + 1);
    }
  }
  prevToolsPage() {
    if (this.toolsPage() > 0) this.toolsPage.update((p) => p - 1);
  }

  /* ── System log helpers ── */
  clearLogs() {
    this.systemLogs.set([]);
  }
  appendLog(level: string, message: string) {
    const entry = { timestamp: new Date().toISOString(), level, message };
    this.systemLogs.update((logs) => [...logs.slice(-199), entry]);
  }

  providerTestValidation(providerId: string): string | null {
    return this.validateProvider(providerId, "test");
  }

  private revalidateProviders() {
    const validation: Record<string, string | null> = {};
    for (const provider of this.providers()) {
      validation[provider.id] = this.validateProvider(provider.id, "save");
    }
    this.providerValidation.set(validation);
  }

  private validateProvider(
    providerId: string,
    mode: "save" | "test",
  ): string | null {
    const provider = this.providers().find((p) => p.id === providerId);
    const draft = this.providerDrafts()[providerId];
    if (!provider || !draft) return null;

    const baseUrl = draft.baseUrl.trim();
    const requiresBaseUrl = this.providersRequiringBaseUrl.has(providerId);
    const requiresApiKey = this.providersRequiringApiKey.has(providerId);

    if (requiresBaseUrl && !baseUrl && (mode === "test" || draft.enabled)) {
      return "Base URL is required";
    }

    if (baseUrl) {
      try {
        const parsed = new URL(baseUrl);
        if (!parsed.protocol.startsWith("http")) {
          return "Base URL must start with http:// or https://";
        }
      } catch {
        return "Base URL must be a valid URL";
      }
    }

    if (mode === "save" && draft.enabled && requiresApiKey) {
      const hasKnownApiKey = provider.hasApiKey ||
        draft.apiKey.trim().length > 0;
      if (!hasKnownApiKey) {
        return "API key required when provider is enabled";
      }
    }

    return null;
  }

  async saveProvider(providerId: string) {
    const draft = this.providerDrafts()[providerId];
    if (!draft) return;

    const validationError = this.validateProvider(providerId, "save");
    if (validationError) {
      this.providerValidation.update((current) => ({
        ...current,
        [providerId]: validationError,
      }));
      this.providerMessages.update((current) => ({
        ...current,
        [providerId]: validationError,
      }));
      return;
    }

    this.providerBusy.update((current) => ({
      ...current,
      [providerId]: "save",
    }));
    try {
      await this.llmService.updateSystemProvider(providerId, {
        baseUrl: draft.baseUrl.trim(),
        apiKey: draft.apiKey,
        enabled: draft.enabled,
        notes: draft.notes,
      });

      this.providerMessages.update((m) => ({
        ...m,
        [providerId]: "Configuration saved",
      }));

      const providers = await this.llmService.getSystemProviders();
      this.providers.set(providers);
      this.seedProviderDrafts(providers);
    } catch (error) {
      this.providerMessages.update((m) => ({
        ...m,
        [providerId]: error instanceof Error ? error.message : String(error),
      }));
    } finally {
      this.providerBusy.update((current) => ({
        ...current,
        [providerId]: null,
      }));
    }
  }

  async testProvider(providerId: string) {
    const draft = this.providerDrafts()[providerId];
    if (!draft) return;

    const validationError = this.validateProvider(providerId, "test");
    if (validationError) {
      this.providerMessages.update((current) => ({
        ...current,
        [providerId]: validationError,
      }));
      return;
    }

    this.providerBusy.update((current) => ({
      ...current,
      [providerId]: "test",
    }));
    try {
      const result = await this.llmService.testSystemProvider(providerId, {
        baseUrl: draft.baseUrl.trim(),
        apiKey: draft.apiKey,
      });

      const ok = result.ok === true;
      const message = ok
        ? `Test passed (${Math.round(Number(result.latencyMs || 0))} ms)`
        : String(result.message || "Connection failed");

      this.providerMessages.update((m) => ({
        ...m,
        [providerId]: message,
      }));
    } catch (error) {
      this.providerMessages.update((m) => ({
        ...m,
        [providerId]: error instanceof Error ? error.message : String(error),
      }));
    } finally {
      this.providerBusy.update((current) => ({
        ...current,
        [providerId]: null,
      }));
    }
  }

  setModelDefault(key: keyof SystemModelDefaults, value: string) {
    const current = this.modelDefaults();
    if (!current) return;
    this.modelDefaults.set({ ...current, [key]: value });
    this.revalidateModelDefaults();
  }

  async saveModelDefaults() {
    const defaults = this.modelDefaults();
    if (!defaults) return;

    this.revalidateModelDefaults();
    if (this.modelValidation().length > 0) {
      this.modelMessage.set(this.modelValidation()[0]);
      return;
    }

    this.isSaving.set(true);
    this.modelMessage.set(null);
    try {
      await this.llmService.updateSystemModelDefaults(defaults);
      const reloaded = await this.llmService.getSystemModelDefaults();
      this.modelDefaults.set(reloaded);
      if (!this.editingAgentId()) {
        this.agentForm.defaultModel = this.preferredAgentModel();
      }
      this.modelMessage.set("Model defaults updated");
    } catch (error) {
      this.modelMessage.set(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      this.isSaving.set(false);
    }
  }

  autoFillModelDefaults() {
    const current = this.modelDefaults();
    if (!current) return;

    const next = { ...current };
    for (const row of this.modelRows) {
      if (!next[row.key]) {
        const available = this.modelsForModality(row.key);
        if (available.length > 0) {
          next[row.key] = available[0].id;
        }
      }
    }

    this.modelDefaults.set(next);
    this.revalidateModelDefaults();
    this.modelMessage.set(
      "Auto-filled missing defaults where compatible models are available",
    );
  }

  private revalidateModelDefaults() {
    const defaults = this.modelDefaults();
    if (!defaults) {
      this.modelValidation.set(["Model defaults are not loaded"]);
      return;
    }

    const issues: string[] = [];

    for (const key of this.coreModelKeys) {
      const options = this.modelsForModality(key);
      const selected = defaults[key];
      if (options.length > 0 && !selected) {
        issues.push(`${this.labelForModality(key)} default is required`);
      }
    }

    this.modelValidation.set(Array.from(new Set(issues)));
  }

  labelForModality(modality: keyof SystemModelDefaults): string {
    return this.modelRows.find((row) => row.key === modality)?.label ||
      modality;
  }

  private looplmCompatibleModel(model: Model): boolean {
    const lower = model.id.toLowerCase();
    const output = model.outputModalities || [];
    const features = model.features || [];
    const textCapable = output.includes("text");
    const familyMatch = lower.includes("llama") ||
      lower.includes("mistral") ||
      lower.includes("qwen") ||
      lower.includes("gemma") ||
      lower.includes("phi") ||
      lower.includes("deepseek") ||
      lower.includes("local");

    return textCapable && (features.includes("reasoning") || familyMatch);
  }

  private ensureSelectedModelIncluded(
    modality: keyof SystemModelDefaults,
    options: Model[],
  ): Model[] {
    const selected = this.modelDefaults()?.[modality];
    if (
      !selected || selected === this.disabledModelValue ||
      options.some((item) => item.id === selected)
    ) {
      return options;
    }

    const known = this.llmService.availableModels().find((item) =>
      item.id === selected
    );
    if (known) {
      return [known, ...options];
    }

    return [{
      id: selected,
      name: selected,
      provider: "openai-compatible",
      inputModalities: ["text"],
      outputModalities: ["text"],
      features: [],
    }, ...options];
  }

  modelsForModality(modality: keyof SystemModelDefaults): Model[] {
    const models = this.llmService.availableModels();

    const supported = models.filter((model) => {
      const input = model.inputModalities || [];
      const output = model.outputModalities || [];
      const features = model.features || [];

      if (modality === "chat") {
        return output.includes("text") && !features.includes("embedding");
      }
      if (modality === "reasoning") {
        return features.includes("reasoning");
      }
      if (modality === "looplm_reasoning") {
        return this.looplmCompatibleModel(model);
      }
      if (modality === "dgm_default") {
        return output.includes("text");
      }
      if (modality === "embedding") {
        return features.includes("embedding");
      }
      if (modality === "memory") {
        return output.includes("text");
      }
      if (modality === "image") {
        return output.includes("image") ||
          features.includes("image_generation");
      }
      if (modality === "video") {
        return output.includes("video") ||
          features.includes("video_generation");
      }
      if (modality === "tts") {
        return features.includes("tts") || output.includes("audio") ||
          output.includes("tts");
      }
      if (modality === "audio") {
        return input.includes("audio") || output.includes("audio") ||
          features.includes("transcription");
      }
      if (modality === "realtime") {
        return features.includes("realtime");
      }
      return false;
    });

    const sorted = supported.sort((a, b) => a.name.localeCompare(b.name));
    return this.ensureSelectedModelIncluded(modality, sorted);
  }

  async toggleToolPolicy(toolId: string, enabled: boolean) {
    this.toolsPolicy.update((policy) => ({ ...policy, [toolId]: enabled }));

    try {
      const next = await this.llmService.updateSystemToolsPolicy({
        [toolId]: enabled,
      });
      this.toolsPolicy.set(next);
      this.toolsMessage.set("Tool policy updated");

      this.llmService.toolsPolicy.set(next);
      this.llmService.loadToolsCatalog();
    } catch (error) {
      this.toolsMessage.set(
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  startCreateAgent() {
    this.editingAgentId.set(null);
    this.agentForm = {
      ...this.emptyAgentForm(),
      defaultModel: this.preferredAgentModel(),
    };
    this.customTool = "";
    this.customRole = "";
    this.customCapability = "";
    this.customModel = "";
    this.cdr.markForCheck();
  }

  startEditAgent(agent: AgentDefinitionPayload) {
    const configuredOverride = agent.isBuiltin
      ? this.findConfiguredAgentByName(agent.name)
      : undefined;
    const source = configuredOverride || agent;

    this.editingAgentId.set(source.id);
    this.agentForm = {
      name: source.name || "",
      displayName: source.displayName || "",
      description: source.description || "",
      systemPrompt: source.systemPrompt || "",
      defaultModel: source.defaultModel ?? "",
      tools: [...(source.tools || [])],
      orchestrationRoles: [...(source.orchestrationRoles || [])],
      capabilities: [...(source.capabilities || [])],
      isActive: source.isActive !== false,
    };
    this.customTool = "";
    this.customRole = "";
    this.customCapability = "";
    this.customModel = "";
    this.cdr.markForCheck();
    if (agent.isBuiltin && !configuredOverride) {
      this.agentMessage.set(
        `Editing built-in agent "${agent.name}" will create a configurable override.`,
      );
    } else {
      this.agentMessage.set(null);
    }
  }

  private isBuiltinAgentId(id: string | null): boolean {
    return typeof id === "string" && id.startsWith("builtin:");
  }

  private findConfiguredAgentByName(
    name: string,
  ): AgentDefinitionPayload | undefined {
    const target = name.trim().toLowerCase();
    return this.agents().find((agent) =>
      !agent.isBuiltin &&
      String(agent.name || "").trim().toLowerCase() === target
    );
  }

  private normalizeTagValues(values: string[]): string[] {
    return Array.from(
      new Set(values.map((v) => v.trim()).filter((v) => v.length > 0)),
    );
  }

  toggleTag(
    field: "tools" | "orchestrationRoles" | "capabilities",
    value: string,
  ) {
    const current = this.agentForm[field];
    const exists = current.includes(value);
    this.agentForm[field] = exists
      ? current.filter((item) => item !== value)
      : [...current, value];
  }

  addCustomTag(
    field: "tools" | "orchestrationRoles" | "capabilities",
    raw: string,
  ) {
    const value = raw.trim();
    if (!value) return;
    if (!this.agentForm[field].includes(value)) {
      this.agentForm[field] = [...this.agentForm[field], value];
    }

    if (field === "tools") this.customTool = "";
    if (field === "orchestrationRoles") this.customRole = "";
    if (field === "capabilities") this.customCapability = "";
  }

  removeTag(
    field: "tools" | "orchestrationRoles" | "capabilities",
    value: string,
  ) {
    this.agentForm[field] = this.agentForm[field].filter((item) =>
      item !== value
    );
  }

  isModelInList(modelId: string): boolean {
    return this.availableAgentModels().some((m) => m.id === modelId);
  }

  addCustomModel() {
    const value = this.customModel.trim();
    if (!value) return;
    this.agentForm.defaultModel = value;
    this.customModel = "";
  }

  async saveAgent() {
    if (!this.agentForm.name.trim() || !this.agentForm.displayName.trim()) {
      this.agentMessage.set("Name and display name are required");
      return;
    }

    const payload: Partial<AgentDefinitionPayload> = {
      name: this.agentForm.name.trim(),
      displayName: this.agentForm.displayName.trim(),
      description: this.agentForm.description.trim(),
      systemPrompt: this.agentForm.systemPrompt.trim(),
      defaultModel: this.agentForm.defaultModel.trim(),
      tools: this.normalizeTagValues(this.agentForm.tools),
      orchestrationRoles: this.normalizeTagValues(
        this.agentForm.orchestrationRoles,
      ),
      capabilities: this.normalizeTagValues(this.agentForm.capabilities),
      isActive: this.agentForm.isActive,
    };

    this.isSaving.set(true);
    try {
      const editingId = this.editingAgentId();
      if (editingId) {
        if (this.isBuiltinAgentId(editingId)) {
          const configured = this.findConfiguredAgentByName(payload.name || "");
          if (configured?.id) {
            await this.llmService.updateAgent(configured.id, payload);
          } else {
            await this.llmService.createAgent(payload);
          }
        } else {
          await this.llmService.updateAgent(editingId, payload);
        }
      } else {
        await this.llmService.createAgent(payload);
      }

      const [agents, catalog] = await Promise.all([
        this.llmService.getAgents(),
        this.llmService.getAgentsCatalog(),
      ]);

      this.agents.set(agents);
      this.agentCatalog.set(catalog);
      this.agentMessage.set("Agent saved");
      this.startCreateAgent();
    } catch (error) {
      this.agentMessage.set(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      this.isSaving.set(false);
    }
  }

  async deleteAgent(agentId: string) {
    this.isSaving.set(true);
    try {
      await this.llmService.deleteAgent(agentId);
      const [agents, catalog] = await Promise.all([
        this.llmService.getAgents(),
        this.llmService.getAgentsCatalog(),
      ]);
      this.agents.set(agents);
      this.agentCatalog.set(catalog);
      this.agentMessage.set("Agent deleted");
    } catch (error) {
      this.agentMessage.set(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      this.isSaving.set(false);
    }
  }

  metricPillClass(ok: boolean | undefined): string {
    return ok ? this.statusClass("healthy") : this.statusClass("degraded");
  }

  statusClass(status: string | undefined): string {
    if (
      status === "healthy" || status === "completed" || status === "approved" ||
      status === "active"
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

  formatDate(value: string | number | undefined): string {
    if (!value) return "-";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "-";
    return date.toLocaleString();
  }
}
