import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  OnDestroy,
  signal,
  untracked,
} from "@angular/core";
import { LlmService, ToolCatalogItem } from "../../services/llm.service";
import {
  registerWebMCPTools,
  type WebMCPToolDescriptor,
} from "../../services/webmcp-hook";

@Component({
  selector: "app-tools-menu",
  standalone: true,
  templateUrl: "./tools-menu.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    "(document:click)": "onGlobalClick($event)",
  },
})
export class ToolsMenuComponent implements OnDestroy {
  llmService = inject(LlmService);
  isMenuOpen = signal(false);
  isExpanded = signal(false);

  isLoadingTools = this.llmService.isLoadingTools;
  toolsError = this.llmService.toolsError;
  selectedTools = this.llmService.selectedTools;
  selectedModel = this.llmService.selectedModel;
  modelCapabilities = this.llmService.selectedModelCapabilities;
  private webmcpCleanup: (() => void) | null = null;

  hasToolCapability = computed(() => {
    const caps = this.modelCapabilities();
    if (caps?.features?.length) {
      return caps.features.includes("tool_use");
    }
    return this.selectedModel().features?.includes("tool_use") === true;
  });

  isAgentMode = computed(() => this.selectedModel()?.apiSource === "agent");

  // Static built-in tool map for each agent type
  private static readonly AGENT_TOOLS: Record<
    string,
    { name: string; description: string }[]
  > = {
    web_search: [{
      name: "web_search",
      description: "Search the web for real-time information",
    }],
    deep_search: [{
      name: "web_search",
      description: "Multi-query web search with synthesis",
    }],
    research: [
      { name: "web_search", description: "Web search delegation" },
      { name: "deep_search", description: "Deep research coordination" },
    ],
    executor: [{
      name: "execute_code",
      description: "Execute code in a sandboxed environment",
    }],
    architect: [],
    analyst: [],
    reviewer: [],
  };

  agentBuiltinTools = computed(() => {
    const modelId = this.selectedModel()?.id ?? "";
    const agentName = modelId.startsWith("agent:")
      ? modelId.slice("agent:".length)
      : "";
    return ToolsMenuComponent.AGENT_TOOLS[agentName] ?? [];
  });

  supportedTools = computed(() => {
    const policy = this.llmService.toolsPolicy();
    return this.llmService.toolsCatalog()
      .filter((tool) => policy[tool.id] !== false && tool.enabled !== false)
      .filter((tool) => tool.supportedForModel !== false)
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  incompatibleTools = computed(() => {
    const policy = this.llmService.toolsPolicy();
    return this.llmService.toolsCatalog()
      .filter((tool) => policy[tool.id] !== false && tool.enabled !== false)
      .filter((tool) => tool.supportedForModel === false)
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  incompatibleToolNames = computed(() =>
    this.incompatibleTools().map((t) => t.name).join(", ")
  );

  visibleTools = computed(() => {
    const tools = this.supportedTools();
    if (this.isExpanded() || tools.length <= 4) return tools;
    // Always show selected tools up to 4, otherwise fill with top tools
    const selected = tools.filter((t) => this.selectedTools().includes(t.id));
    const unselected = tools.filter((t) =>
      !this.selectedTools().includes(t.id)
    );
    return [...selected, ...unselected].slice(0, 4);
  });

  constructor() {
    const tools: WebMCPToolDescriptor[] = [
      {
        name: "tools_menu_get_state",
        description: "Get current tools menu state for selected model.",
        handler: () => ({
          isMenuOpen: this.isMenuOpen(),
          selectedModelId: this.selectedModel().id,
          hasToolCapability: this.hasToolCapability(),
          selectedTools: this.selectedTools(),
          supportedCount: this.supportedTools().length,
          incompatibleCount: this.incompatibleTools().length,
        }),
      },
      {
        name: "tools_menu_set_open",
        description: "Open or close the tools menu.",
        inputSchema: {
          type: "object",
          properties: { open: { type: "boolean" } },
          required: ["open"],
        },
        handler: (args) => {
          this.isMenuOpen.set(Boolean(args?.["open"]));
          return { success: true, isMenuOpen: this.isMenuOpen() };
        },
      },
      {
        name: "tools_menu_set_tool",
        description: "Enable or disable a tool by id for current model.",
        inputSchema: {
          type: "object",
          properties: {
            toolId: { type: "string" },
            enabled: { type: "boolean" },
          },
          required: ["toolId", "enabled"],
        },
        handler: (args) => {
          const toolId = String(args?.["toolId"] ?? "").trim();
          if (!toolId) return { error: "toolId is required" };

          const tool = this.llmService.toolsCatalog().find((item) =>
            item.id === toolId
          );
          if (!tool) return { error: `Tool not found: ${toolId}` };
          if (tool.supportedForModel === false) {
            return {
              error: `Tool not supported for selected model: ${toolId}`,
            };
          }

          const enabled = Boolean(args?.["enabled"]);
          this.llmService.selectedTools.update((current) => {
            const has = current.includes(toolId);
            if (enabled && !has) return [...current, toolId];
            if (!enabled && has) return current.filter((id) => id !== toolId);
            return current;
          });

          return {
            success: true,
            toolId,
            enabled,
            selectedTools: this.selectedTools(),
          };
        },
      },
      {
        name: "tools_menu_refresh_catalog",
        description: "Reload tools catalog for currently selected model.",
        handler: async () => {
          const modelId = this.selectedModel().id;
          await this.llmService.loadToolsCatalog(modelId);
          return {
            success: true,
            modelId,
            count: this.llmService.toolsCatalog().length,
          };
        },
      },
    ];

    this.webmcpCleanup = registerWebMCPTools(tools);

    // Reload catalog when selectedModel changes
    effect(() => {
      const modelId = this.selectedModel()?.id;
      if (!modelId) return;

      untracked(() => {
        this.llmService.loadToolsCatalog(modelId);
      });
    });

    // Filter tools when the toolsCatalog updates
    effect(() => {
      const catalog = this.llmService.toolsCatalog();
      untracked(() => {
        this.llmService.selectedTools.update((current) =>
          current.filter((id) => {
            const tool = catalog.find((item) => item.id === id);
            return !!tool && tool.supportedForModel !== false;
          })
        );
      });
    });
  }

  ngOnDestroy(): void {
    this.webmcpCleanup?.();
    this.webmcpCleanup = null;
  }

  toggleMenu(event: Event) {
    event.stopPropagation();
    this.isMenuOpen.update((v) => !v);

    if (this.isMenuOpen()) {
      this.llmService.loadToolsCatalog(this.selectedModel().id);
    }
  }

  toggleTool(tool: ToolCatalogItem, event: Event) {
    event.stopPropagation();
    if (tool.supportedForModel === false) return;

    this.llmService.selectedTools.update((tools) => {
      if (tools.includes(tool.id)) {
        return tools.filter((t) => t !== tool.id);
      }

      if (tool.requiresConfirmation) {
        const confirmed = confirm(
          `Security check\n\nEnable tool: "${tool.name}"?\n\nThis tool may execute privileged actions.`,
        );
        if (!confirmed) return tools;
      }

      return [...tools, tool.id];
    });
  }

  toggleExpand(event: Event) {
    event.stopPropagation();
    this.isExpanded.update((v) => !v);
  }

  onGlobalClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (this.isMenuOpen() && !target.closest("app-tools-menu")) {
      this.isMenuOpen.set(false);
    }
  }

  onMenuClick(event: Event) {
    event.stopPropagation();
  }
}
