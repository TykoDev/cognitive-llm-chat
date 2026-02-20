import { Component, ChangeDetectionStrategy, signal, computed, inject, OnDestroy } from '@angular/core';
import { AgentDefinitionPayload, LlmService, Model } from '../../services/llm.service';
import { ProviderLogoComponent } from '../provider-logo/provider-logo.component';
import { CapabilityBadgesComponent } from '../capability-badges/capability-badges.component';
import { registerWebMCPTools, type WebMCPToolDescriptor } from '../../services/webmcp-hook';

@Component({
  selector: 'app-model-picker',
  standalone: true,
  imports: [ProviderLogoComponent, CapabilityBadgesComponent],
  templateUrl: './model-picker.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:click)': 'onGlobalClick($event)',
  },
})
export class ModelPickerComponent implements OnDestroy {
  llmService = inject(LlmService);

  isMenuOpen = signal(false);
  searchTerm = signal('');
  showAllModels = signal(false);
  isRefreshing = signal(false);

  // Filters
  showFilters = signal(false);
  filterImage = signal(false);
  filterReasoning = signal(false);
  filterAudio = signal(false);
  filterTools = signal(false);
  filterVideo = signal(false);
  filterTts = signal(false);
  filterRealtime = signal(false);
  selectedApiSource = signal<string | null>(null);
  selectedProvider = signal<string | null>(null);

  selectedModel = this.llmService.selectedModel;
  models = this.llmService.availableModels;
  isLoading = this.llmService.isLoadingModels;
  error = this.llmService.modelsError;

  agents = signal<AgentDefinitionPayload[]>([]);
  isLoadingAgents = signal(false);
  private webmcpCleanup: (() => void) | null = null;

  private readonly providerLabels: Record<string, string> = {
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    gemini: 'Gemini',
    azure: 'Azure',
    openrouter: 'OpenRouter',
    'openai-compatible': 'OAI-Compatible',
    local: 'Local',
    mistral: 'Mistral',
    deepseek: 'DeepSeek',
    alibaba: 'Alibaba',
    zai: 'Z.AI',
    nvidia: 'NVIDIA',
    xai: 'xAI',
    moonshot: 'Moonshot',
    perplexity: 'Perplexity',
    amazon: 'Amazon',
    bytedance: 'ByteDance',
    baidu: 'Baidu',
  };

  providers = computed(() => {
    const seen = new Set<string>();
    const out: Array<{ id: string; name: string }> = [];

    for (const model of this.models()) {
      const id = (model.provider || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: this.providerLabels[id] || id });
    }

    return out.sort((a, b) => a.name.localeCompare(b.name));
  });

  apiSources = computed(() => {
    const sources = new Set<string>();
    this.models().forEach((m) => {
      if (m.apiSource) {
        sources.add(m.apiSource);
      }
    });
    return Array.from(sources).sort();
  });

  readOnlyAgents = computed(() => {
    const unique = new Map<string, AgentDefinitionPayload>();
    for (const agent of this.agents()) {
      const key = (agent.name || '').trim().toLowerCase();
      if (!key) continue;
      if (!unique.has(key) || agent.isBuiltin !== true) {
        unique.set(key, agent);
      }
    }
    return Array.from(unique.values()).sort((a, b) => {
      const an = (a.displayName || a.name || '').toLowerCase();
      const bn = (b.displayName || b.name || '').toLowerCase();
      return an.localeCompare(bn);
    });
  });

  filteredModels = computed(() => {
    let models = this.models();
    const term = this.searchTerm().toLowerCase();
    const apiSource = this.selectedApiSource();
    const provider = this.selectedProvider();

    if (this.filterImage()) {
      models = models.filter((m) =>
        m.inputModalities?.includes('image') || m.outputModalities?.includes('image')
      );
    }
    if (this.filterReasoning()) {
      models = models.filter((m) => m.features?.includes('reasoning'));
    }
    if (this.filterAudio()) {
      models = models.filter((m) =>
        m.inputModalities?.includes('audio') || m.outputModalities?.includes('audio')
      );
    }
    if (this.filterTools()) {
      models = models.filter((m) => m.features?.includes('tool_use'));
    }
    if (this.filterVideo()) {
      models = models.filter((m) =>
        m.inputModalities?.includes('video') || m.outputModalities?.includes('video')
      );
    }
    if (this.filterTts()) {
      models = models.filter((m) =>
        m.features?.includes('tts') || m.outputModalities?.includes('tts')
      );
    }
    if (this.filterRealtime()) {
      models = models.filter((m) => m.features?.includes('realtime'));
    }

    if (apiSource) {
      models = models.filter((m) => m.apiSource === apiSource);
    }

    if (provider) {
      models = models.filter((m) => m.provider === provider);
    }

    if (term) {
      models = models.filter((model) => model.name.toLowerCase().includes(term));
    }

    return models;
  });

  displayedModels = computed(() => {
    const filtered = this.filteredModels();
    return this.showAllModels() ? filtered : filtered.slice(0, 5);
  });

  constructor() {
    const tools: WebMCPToolDescriptor[] = [
      {
        name: "model_picker_get_state",
        description: "Get current model picker state and selected model.",
        handler: () => ({
          isMenuOpen: this.isMenuOpen(),
          showAllModels: this.showAllModels(),
          selectedModelId: this.selectedModel().id,
          searchTerm: this.searchTerm(),
          filteredCount: this.filteredModels().length,
          providerFilter: this.selectedProvider(),
          apiSourceFilter: this.selectedApiSource(),
        }),
      },
      {
        name: "model_picker_list_models",
        description: "List currently filtered models and read-only agents.",
        handler: () => ({
          models: this.filteredModels().map((model) => ({
            id: model.id,
            name: model.name,
            provider: model.provider,
            inputModalities: model.inputModalities,
            outputModalities: model.outputModalities,
            features: model.features,
            apiSource: model.apiSource,
          })),
          agents: this.readOnlyAgents().map((agent) => ({
            id: agent.id,
            name: agent.name,
            displayName: agent.displayName,
            defaultModel: agent.defaultModel,
          })),
        }),
      },
      {
        name: "model_picker_select_model",
        description: "Select a model by id from the model picker.",
        inputSchema: {
          type: "object",
          properties: { modelId: { type: "string" } },
          required: ["modelId"],
        },
        handler: async (args) => {
          const modelId = String(args?.["modelId"] ?? "").trim();
          if (!modelId) return { error: "modelId is required" };
          const model = this.models().find((candidate) => candidate.id === modelId);
          if (!model) return { error: `Model not found: ${modelId}` };

          this.selectedModel.set(model);
          await this.llmService.loadToolsCatalog(model.id);
          this.isMenuOpen.set(false);
          this.showAllModels.set(false);
          return { success: true, modelId };
        },
      },
      {
        name: "model_picker_set_search",
        description: "Set model picker search text.",
        inputSchema: {
          type: "object",
          properties: { term: { type: "string" } },
          required: ["term"],
        },
        handler: (args) => {
          const term = String(args?.["term"] ?? "");
          this.searchTerm.set(term);
          return { success: true, term, filteredCount: this.filteredModels().length };
        },
      },
      {
        name: "model_picker_refresh_models",
        description: "Refresh model registry and reload tools for selected model.",
        handler: async () => {
          if (this.isRefreshing()) return { success: false, message: "refresh already in progress" };

          this.isRefreshing.set(true);
          try {
            const response = await fetch('http://localhost:8000/api/models/refresh', { method: 'POST' });
            if (!response.ok) {
              return { success: false, message: `refresh failed (${response.status})` };
            }
            await this.llmService.loadModels();
            await this.llmService.loadToolsCatalog(this.selectedModel().id);
            return { success: true, selectedModelId: this.selectedModel().id };
          } catch (error) {
            return { success: false, message: error instanceof Error ? error.message : String(error) };
          } finally {
            this.isRefreshing.set(false);
          }
        },
      },
    ];

    this.webmcpCleanup = registerWebMCPTools(tools);
    this.loadAgents();
  }

  ngOnDestroy(): void {
    this.webmcpCleanup?.();
    this.webmcpCleanup = null;
  }

  private async loadAgents() {
    this.isLoadingAgents.set(true);
    try {
      const agents = await this.llmService.getAgents();
      this.agents.set(Array.isArray(agents) ? agents : []);
    } catch {
      this.agents.set([]);
    } finally {
      this.isLoadingAgents.set(false);
    }
  }

  toggleFilter(type: 'image' | 'reasoning' | 'audio' | 'tools' | 'video' | 'tts' | 'realtime', event: Event) {
    event.stopPropagation();
    switch (type) {
      case 'image': this.filterImage.update((v) => !v); break;
      case 'reasoning': this.filterReasoning.update((v) => !v); break;
      case 'audio': this.filterAudio.update((v) => !v); break;
      case 'tools': this.filterTools.update((v) => !v); break;
      case 'video': this.filterVideo.update((v) => !v); break;
      case 'tts': this.filterTts.update((v) => !v); break;
      case 'realtime': this.filterRealtime.update((v) => !v); break;
    }
  }

  toggleApiSource(source: string, event: Event) {
    event.stopPropagation();
    if (this.selectedApiSource() === source) {
      this.selectedApiSource.set(null);
    } else {
      this.selectedApiSource.set(source);
    }
  }

  toggleProvider(providerId: string, event: Event) {
    event.stopPropagation();
    if (this.selectedProvider() === providerId) {
      this.selectedProvider.set(null);
    } else {
      this.selectedProvider.set(providerId);
    }
  }

  onSearch(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.searchTerm.set(input.value);
  }

  toggleMenu(event: Event): void {
    event.stopPropagation();
    if (this.showAllModels()) {
      this.showAllModels.set(false);
      this.isMenuOpen.set(true);
    } else {
      this.isMenuOpen.update((value) => !value);
    }
  }

  selectModel(model: Model, event: Event) {
    event.stopPropagation();
    this.selectedModel.set(model);
    this.llmService.loadToolsCatalog(model.id);
    this.isMenuOpen.set(false);
    this.showAllModels.set(false);
  }

  selectAgent(agent: AgentDefinitionPayload, event: Event) {
    event.stopPropagation();
    // Construct a virtual Model for the agent. Provider is cast because
    // 'agent' is not in the Provider enum but is handled specially downstream.
    const agentModel = {
      id: `agent:${agent.name}`,
      name: agent.displayName || agent.name,
      provider: 'openai-compatible',
      features: ['tool_use'],
      inputModalities: ['text'],
      outputModalities: ['text'],
      apiSource: 'agent',
      tags: [],
    } as unknown as Model;
    this.selectedModel.set(agentModel);
    this.llmService.loadToolsCatalog(agentModel.id);
    this.isMenuOpen.set(false);
    this.showAllModels.set(false);
  }

  isAgentSelected(agent: AgentDefinitionPayload): boolean {
    return this.selectedModel()?.id === `agent:${agent.name}`;
  }

  onGlobalClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (this.isMenuOpen() && !target.closest('app-model-picker')) {
      this.isMenuOpen.set(false);
    }
  }

  onMenuClick(event: Event): void {
    event.stopPropagation();
  }

  toggleFilters(event: Event): void {
    event.stopPropagation();
    this.showFilters.update((v) => !v);
  }

  toggleShowAll(event: Event): void {
    event.stopPropagation();
    this.showAllModels.update((v) => !v);
    if (this.showAllModels()) {
      this.isMenuOpen.set(false);
    }
  }

  onShowAllClick(event: Event): void {
    event.stopPropagation();
    this.showAllModels.set(true);
    this.isMenuOpen.set(false);
  }

  async refreshModels(event: Event): Promise<void> {
    event.stopPropagation();
    if (this.isRefreshing()) return;

    this.isRefreshing.set(true);
    try {
      const response = await fetch('http://localhost:8000/api/models/refresh', {
        method: 'POST',
      });
      if (response.ok) {
        await this.llmService.loadModels();
        this.llmService.loadToolsCatalog(this.selectedModel().id);
      }
    } catch (error) {
      console.error('Failed to refresh models:', error);
    } finally {
      this.isRefreshing.set(false);
    }
  }
}