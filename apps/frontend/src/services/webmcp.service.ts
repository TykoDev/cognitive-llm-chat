import { Injectable, NgZone, inject } from "@angular/core";
import { Router } from "@angular/router";
import { LlmService } from "./llm.service";

export interface MCPTool {
    name: string;
    description: string;
    inputSchema?: Record<string, unknown>;
    handler: (args: Record<string, unknown>) => Promise<unknown> | unknown;
}

// Console buffer entry for capture_console tool
interface ConsoleEntry {
    level: "log" | "warn" | "error";
    timestamp: number;
    args: string[];
}

@Injectable({
    providedIn: "root",
})
export class WebMCPService {
    private socket: WebSocket | null = null;
    private tools: Map<string, MCPTool> = new Map();
    private isConnected = false;
    private router = inject(Router);
    private llmService = inject(LlmService);

    // Console capture buffer (last 50 entries)
    private consoleBuffer: ConsoleEntry[] = [];
    private readonly CONSOLE_BUFFER_SIZE = 50;
    private consoleHooked = false;

    constructor(private ngZone: NgZone) {
        this.hookConsole();
        this.registerCoreTools();
        this.registerPhase2Tools();
        this.registerPhase3Tools();
        this.registerPhase4Tools();
        this.connect();
    }

    private connect() {
        // Only connect in browser environment
        if (typeof window === "undefined") return;

        // Use localhost:8000 for backend connection by default
        const wsUrl = "ws://localhost:8000/webmcp";
        console.log(`[WebMCP] Connecting to ${wsUrl}...`);

        this.socket = new WebSocket(wsUrl);

        this.socket.onopen = () => {
            console.log("[WebMCP] Connected to Agent Backend");
            this.isConnected = true;
            this.sendHandshake();
        };

        this.socket.onmessage = (event) => {
            const payload = JSON.parse(event.data) as Record<string, unknown>;
            this.handleMessage(payload);
        };

        this.socket.onclose = () => {
            console.log("[WebMCP] Disconnected. Reconnecting in 3s...");
            this.isConnected = false;
            setTimeout(() => this.connect(), 3000);
        };

        this.socket.onerror = (err) => {
            console.error("[WebMCP] Connection error:", err);
        };
    }

    /**
     * Register a tool. Used internally and by external components via Phase 4 dynamic registration.
     */
    registerTool(tool: MCPTool) {
        console.log(`[WebMCP] Registering tool: ${tool.name}`);
        this.tools.set(tool.name, tool);
        if (this.isConnected) {
            this.sendToolList();
        }
    }

    /**
     * Unregister a tool by name. Used for Phase 4 dynamic tool lifecycle.
     */
    unregisterTool(name: string) {
        if (this.tools.has(name)) {
            console.log(`[WebMCP] Unregistering tool: ${name}`);
            this.tools.delete(name);
            if (this.isConnected) {
                this.sendToolList();
            }
        }
    }

    /**
     * Get list of currently registered tool names.
     */
    getRegisteredToolNames(): string[] {
        return Array.from(this.tools.keys());
    }

    private sendHandshake() {
        this.sendMessage({
            type: "handshake",
            agent: "angular-client",
            version: "2.0.0",
        });
        this.sendToolList();
    }

    private sendToolList() {
        const toolList = Array.from(this.tools.values()).map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema || {},
        }));

        this.sendMessage({
            type: "tool_list",
            tools: toolList,
        });
    }

    private async handleMessage(message: Record<string, unknown>) {
        console.log("[WebMCP] Received:", message);

        switch (message.type) {
            case "call_tool":
                await this.handleToolCall(message);
                break;
            case "ping":
                this.sendMessage({ type: "pong" });
                break;
        }
    }

    private async handleToolCall(message: Record<string, unknown>) {
        const id = message.id;
        const name = typeof message.name === "string" ? message.name : "";
        const args = (typeof message.args === "object" && message.args !== null) ? message.args as Record<string, unknown> : {};
        const tool = this.tools.get(name);

        if (!tool) {
            this.sendMessage({
                type: "tool_result",
                id,
                error: `Tool '${name}' not found`,
            });
            return;
        }

        try {
            // Run in NgZone to ensure Angular change detection works if tool modifies UI
            const result = await this.ngZone.run(async () => {
                return await tool.handler(args);
            });

            this.sendMessage({
                type: "tool_result",
                id,
                result,
            });
        } catch (error: unknown) {
            this.sendMessage({
                type: "tool_result",
                id,
                error: error instanceof Error ? error.message : "Tool call failed",
            });
        }
    }

    private sendMessage(msg: Record<string, unknown>) {
        if (this.socket && this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify(msg));
        }
    }

    // ─── Console Hooking ───────────────────────────────────────────────

    private hookConsole() {
        if (this.consoleHooked || typeof window === "undefined") return;
        this.consoleHooked = true;

        const originalLog = console.log;
        const originalWarn = console.warn;
        const originalError = console.error;

        const addEntry = (level: ConsoleEntry["level"], args: unknown[]) => {
            const entry: ConsoleEntry = {
                level,
                timestamp: Date.now(),
                args: args.map((a) => {
                    try {
                        return typeof a === "string" ? a : JSON.stringify(a);
                    } catch {
                        return String(a);
                    }
                }),
            };
            this.consoleBuffer.push(entry);
            if (this.consoleBuffer.length > this.CONSOLE_BUFFER_SIZE) {
                this.consoleBuffer.shift();
            }
        };

        console.log = (...args: unknown[]) => {
            addEntry("log", args);
            originalLog.apply(console, args);
        };
        console.warn = (...args: unknown[]) => {
            addEntry("warn", args);
            originalWarn.apply(console, args);
        };
        console.error = (...args: unknown[]) => {
            addEntry("error", args);
            originalError.apply(console, args);
        };
    }

    // ─── Phase 1: Core Tools ───────────────────────────────────────────

    private registerCoreTools() {
        this.registerTool({
            name: "get_ui_structure",
            description:
                "Returns a simplified snapshot of the current DOM structure for analysis.",
            handler: () => {
                return this.getDomSnapshot();
            },
        });
    }

    // ─── Phase 2: Introspection Tools ──────────────────────────────────

    private registerPhase2Tools() {
        // get_dom_snapshot: full component tree with data attrs and aria labels
        this.registerTool({
            name: "get_dom_snapshot",
            description:
                "Returns a detailed DOM snapshot including Angular component tree, data attributes, aria labels, and interactive elements.",
            inputSchema: {
                type: "object",
                properties: {
                    selector: {
                        type: "string",
                        description: "Optional CSS selector to scope the snapshot. Defaults to body.",
                    },
                    maxDepth: {
                        type: "number",
                        description: "Maximum depth to traverse. Defaults to 15.",
                    },
                },
            },
            handler: (args: { selector?: string; maxDepth?: number }) => {
                const root = args?.selector
                    ? document.querySelector(args.selector)
                    : document.body;
                if (!root) return { error: `Selector '${args?.selector}' not found` };
                return this.buildComponentTree(root as HTMLElement, args?.maxDepth || 15);
            },
        });

        // get_app_state: serialize Angular service state
        this.registerTool({
            name: "get_app_state",
            description:
                "Returns serialized Angular application state including route, URL, title, and visible component information.",
            handler: () => {
                return {
                    url: window.location.href,
                    pathname: window.location.pathname,
                    title: document.title,
                    activeRoute: this.router.url,
                    documentReadyState: document.readyState,
                    viewportWidth: window.innerWidth,
                    viewportHeight: window.innerHeight,
                    angularComponents: this.getAngularComponentNames(),
                    timestamp: Date.now(),
                };
            },
        });

        // capture_console: return buffered console entries
        this.registerTool({
            name: "capture_console",
            description:
                "Returns the last 50 console log/warn/error entries captured from the application.",
            inputSchema: {
                type: "object",
                properties: {
                    level: {
                        type: "string",
                        enum: ["log", "warn", "error", "all"],
                        description: "Filter by log level. Defaults to 'all'.",
                    },
                    limit: {
                        type: "number",
                        description: "Number of entries to return. Defaults to 50.",
                    },
                },
            },
            handler: (args: { level?: string; limit?: number }) => {
                let entries = [...this.consoleBuffer];
                if (args?.level && args.level !== "all") {
                    entries = entries.filter((e) => e.level === args.level);
                }
                const limit = args?.limit || 50;
                return entries.slice(-limit);
            },
        });
    }

    // ─── Phase 3: Interaction Tools ────────────────────────────────────

    private registerPhase3Tools() {
        // click_element: dispatch a click event on a CSS-selected element
        this.registerTool({
            name: "click_element",
            description:
                "Clicks an element matching the given CSS selector. Returns success or error.",
            inputSchema: {
                type: "object",
                properties: {
                    selector: {
                        type: "string",
                        description: "CSS selector for the element to click.",
                    },
                },
                required: ["selector"],
            },
            handler: (args: { selector: string }) => {
                const el = document.querySelector(args.selector) as HTMLElement;
                if (!el) return { error: `Element not found: ${args.selector}` };
                el.click();
                return {
                    success: true,
                    element: el.tagName.toLowerCase(),
                    text: el.textContent?.trim().slice(0, 100),
                };
            },
        });

        // inject_css: create or update a <style> element with custom CSS
        this.registerTool({
            name: "inject_css",
            description:
                "Injects or updates a named <style> element with the provided CSS text.",
            inputSchema: {
                type: "object",
                properties: {
                    id: {
                        type: "string",
                        description:
                            "Unique ID for the style element. If it already exists, its content will be replaced.",
                    },
                    css: {
                        type: "string",
                        description: "The CSS text to inject.",
                    },
                },
                required: ["id", "css"],
            },
            handler: (args: { id: string; css: string }) => {
                const styleId = `webmcp-style-${args.id}`;
                let styleEl = document.getElementById(styleId) as HTMLStyleElement;
                if (!styleEl) {
                    styleEl = document.createElement("style");
                    styleEl.id = styleId;
                    document.head.appendChild(styleEl);
                }
                styleEl.textContent = args.css;
                return { success: true, styleId, action: styleEl ? "updated" : "created" };
            },
        });

        // fill_input: set input/textarea values
        this.registerTool({
            name: "fill_input",
            description:
                "Sets the value of an input or textarea element matching the CSS selector. Dispatches input and change events.",
            inputSchema: {
                type: "object",
                properties: {
                    selector: {
                        type: "string",
                        description: "CSS selector for the input/textarea element.",
                    },
                    value: {
                        type: "string",
                        description: "The value to set.",
                    },
                },
                required: ["selector", "value"],
            },
            handler: (args: { selector: string; value: string }) => {
                const el = document.querySelector(args.selector) as
                    | HTMLInputElement
                    | HTMLTextAreaElement;
                if (!el) return { error: `Element not found: ${args.selector}` };
                if (!("value" in el)) return { error: "Element is not an input or textarea" };

                // Use native setter to work with Angular's change detection
                const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
                    Object.getPrototypeOf(el),
                    "value",
                )?.set;
                if (nativeInputValueSetter) {
                    nativeInputValueSetter.call(el, args.value);
                } else {
                    el.value = args.value;
                }

                el.dispatchEvent(new Event("input", { bubbles: true }));
                el.dispatchEvent(new Event("change", { bubbles: true }));

                return {
                    success: true,
                    element: el.tagName.toLowerCase(),
                    valueLength: args.value.length,
                };
            },
        });

        // navigate: use Angular Router to navigate
        this.registerTool({
            name: "navigate",
            description:
                "Navigates to a route using the Angular Router.",
            inputSchema: {
                type: "object",
                properties: {
                    route: {
                        type: "string",
                        description: "The route path to navigate to, e.g. '/memory' or '/agents'.",
                    },
                },
                required: ["route"],
            },
            handler: async (args: { route: string }) => {
                try {
                    const success = await this.router.navigateByUrl(args.route);
                    return {
                        success,
                        navigatedTo: args.route,
                        currentUrl: this.router.url,
                    };
                } catch (err: unknown) {
                    return { error: err instanceof Error ? err.message : "Navigation failed" };
                }
            },
        });
    }


    // ─── Phase 4: App-Level Action Tools ───────────────────────────────

    private registerPhase4Tools() {
        this.registerTool({
            name: "list_threads",
            description: "List available chat threads from sidebar history.",
            handler: () => {
                const history = this.llmService.history();
                return {
                    threads: history.map((thread) => ({
                        id: thread.id,
                        title: thread.title,
                        modelId: thread.modelId,
                        updatedAt: thread.updatedAt,
                    })),
                    currentThreadId: this.llmService.currentThreadId(),
                };
            },
        });

        this.registerTool({
            name: "start_new_chat",
            description: "Start a new chat thread.",
            handler: () => {
                this.llmService.startNewChat();
                return { success: true, currentThreadId: this.llmService.currentThreadId() };
            },
        });

        this.registerTool({
            name: "load_thread",
            description: "Load a thread by id.",
            inputSchema: {
                type: "object",
                properties: {
                    threadId: { type: "string" },
                },
                required: ["threadId"],
            },
            handler: async (args: { threadId?: string }) => {
                const threadId = String(args?.threadId || "").trim();
                if (!threadId) return { error: "threadId is required" };
                await this.llmService.loadThread(threadId);
                return { success: true, threadId };
            },
        });

        this.registerTool({
            name: "delete_thread",
            description: "Delete a thread by id.",
            inputSchema: {
                type: "object",
                properties: {
                    threadId: { type: "string" },
                },
                required: ["threadId"],
            },
            handler: async (args: { threadId?: string }) => {
                const threadId = String(args?.threadId || "").trim();
                if (!threadId) return { error: "threadId is required" };
                await this.llmService.deleteThread(threadId);
                return { success: true, threadId };
            },
        });

        this.registerTool({
            name: "open_system_popup",
            description: "Open the system popup.",
            handler: () => {
                this.llmService.isMemoryOpen.set(false);
                this.llmService.isDgmOpen.set(false);
                this.llmService.isSystemOpen.set(true);
                return { success: true };
            },
        });

        this.registerTool({
            name: "open_memory_viewer",
            description: "Open the memory viewer.",
            handler: () => {
                this.llmService.isSystemOpen.set(false);
                this.llmService.isDgmOpen.set(false);
                this.llmService.isMemoryOpen.set(true);
                return { success: true };
            },
        });

        this.registerTool({
            name: "open_dgm_viewer",
            description: "Open the DGM viewer.",
            handler: () => {
                this.llmService.isSystemOpen.set(false);
                this.llmService.isMemoryOpen.set(false);
                this.llmService.isDgmOpen.set(true);
                return { success: true };
            },
        });

        this.registerTool({
            name: "open_settings",
            description: "Open settings panel.",
            handler: () => {
                this.llmService.isSettingsOpen.set(true);
                return { success: true };
            },
        });

        this.registerTool({
            name: "close_overlays",
            description: "Close system/memory/DGM/settings overlays.",
            handler: () => {
                this.llmService.isSystemOpen.set(false);
                this.llmService.isMemoryOpen.set(false);
                this.llmService.isDgmOpen.set(false);
                this.llmService.isSettingsOpen.set(false);
                return { success: true };
            },
        });

        this.registerTool({
            name: "list_models",
            description: "List available chat models and selected model.",
            handler: () => {
                const models = this.llmService.availableModels();
                return {
                    selectedModelId: this.llmService.selectedModel().id,
                    models: models.map((model) => ({
                        id: model.id,
                        name: model.name,
                        provider: model.provider,
                        inputModalities: model.inputModalities,
                        outputModalities: model.outputModalities,
                        features: model.features,
                    })),
                };
            },
        });

        this.registerTool({
            name: "select_model",
            description: "Select a model by id and reload compatible tools.",
            inputSchema: {
                type: "object",
                properties: {
                    modelId: { type: "string" },
                },
                required: ["modelId"],
            },
            handler: async (args: { modelId?: string }) => {
                const modelId = String(args?.modelId || "").trim();
                if (!modelId) return { error: "modelId is required" };

                const model = this.llmService.availableModels().find((item) => item.id === modelId);
                if (!model) return { error: `Model not found: ${modelId}` };

                this.llmService.selectedModel.set(model);
                await this.llmService.loadToolsCatalog(modelId);
                return { success: true, modelId };
            },
        });

        this.registerTool({
            name: "list_tools",
            description: "List tools with enabled and selected states for the current model.",
            handler: () => {
                const selected = new Set(this.llmService.selectedTools());
                const policy = this.llmService.toolsPolicy();
                return {
                    selectedModelId: this.llmService.selectedModel().id,
                    tools: this.llmService.toolsCatalog().map((tool) => ({
                        id: tool.id,
                        name: tool.name,
                        enabled: policy[tool.id] !== false && tool.enabled !== false,
                        selected: selected.has(tool.id),
                        supportedForModel: tool.supportedForModel !== false,
                    })),
                };
            },
        });

        this.registerTool({
            name: "toggle_tool",
            description: "Enable or disable a selected tool by id.",
            inputSchema: {
                type: "object",
                properties: {
                    toolId: { type: "string" },
                    enabled: { type: "boolean" },
                },
                required: ["toolId", "enabled"],
            },
            handler: (args: { toolId?: string; enabled?: boolean }) => {
                const toolId = String(args?.toolId || "").trim();
                const enabled = Boolean(args?.enabled);
                if (!toolId) return { error: "toolId is required" };

                const tool = this.llmService.toolsCatalog().find((item) => item.id === toolId);
                if (!tool) return { error: `Tool not found: ${toolId}` };
                if (tool.supportedForModel === false) {
                    return { error: `Tool not supported for selected model: ${toolId}` };
                }

                this.llmService.selectedTools.update((current) => {
                    const has = current.includes(toolId);
                    if (enabled && !has) return [...current, toolId];
                    if (!enabled && has) return current.filter((id) => id !== toolId);
                    return current;
                });

                return { success: true, toolId, enabled };
            },
        });

        this.registerTool({
            name: "send_chat_message",
            description: "Send a chat message through the normal chat pipeline.",
            inputSchema: {
                type: "object",
                properties: {
                    text: { type: "string" },
                },
                required: ["text"],
            },
            handler: async (args: { text?: string }) => {
                const text = String(args?.text || "").trim();
                if (!text) return { error: "text is required" };
                await this.llmService.sendMessage(text);
                return { success: true, textLength: text.length };
            },
        });

        this.registerTool({
            name: "list_workflows",
            description: "List available workflows.",
            handler: async () => {
                const workflows = await this.llmService.listWorkflows();
                return {
                    workflows: workflows.map((workflow) => ({
                        id: workflow.id,
                        name: workflow.name,
                        description: workflow.description,
                    })),
                };
            },
        });

        this.registerTool({
            name: "list_dgm_runs",
            description: "List recent DGM runs.",
            inputSchema: {
                type: "object",
                properties: {
                    limit: { type: "number" },
                },
            },
            handler: async (args: { limit?: number }) => {
                const limit = Number(args?.limit || 20);
                const runs = await this.llmService.listDGMRuns(limit);
                return { runs };
            },
        });

        this.registerTool({
            name: "start_dgm_run",
            description: "Start a DGM run.",
            inputSchema: {
                type: "object",
                properties: {
                    baseAgentPath: { type: "string" },
                    config: { type: "object" },
                },
                required: ["baseAgentPath"],
            },
            handler: async (args: { baseAgentPath?: string; config?: Record<string, unknown> }) => {
                const baseAgentPath = String(args?.baseAgentPath || "").trim();
                if (!baseAgentPath) return { error: "baseAgentPath is required" };
                const started = await this.llmService.startDGMRun(baseAgentPath, args?.config || {});
                return started;
            },
        });

        this.registerTool({
            name: "pause_dgm_run",
            description: "Pause a DGM run.",
            inputSchema: {
                type: "object",
                properties: { runId: { type: "string" } },
                required: ["runId"],
            },
            handler: async (args: { runId?: string }) => {
                const runId = String(args?.runId || "").trim();
                if (!runId) return { error: "runId is required" };
                return await this.llmService.pauseDGMRun(runId);
            },
        });

        this.registerTool({
            name: "resume_dgm_run",
            description: "Resume a DGM run.",
            inputSchema: {
                type: "object",
                properties: { runId: { type: "string" } },
                required: ["runId"],
            },
            handler: async (args: { runId?: string }) => {
                const runId = String(args?.runId || "").trim();
                if (!runId) return { error: "runId is required" };
                return await this.llmService.resumeDGMRun(runId);
            },
        });

        this.registerTool({
            name: "stop_dgm_run",
            description: "Stop a DGM run.",
            inputSchema: {
                type: "object",
                properties: { runId: { type: "string" } },
                required: ["runId"],
            },
            handler: async (args: { runId?: string }) => {
                const runId = String(args?.runId || "").trim();
                if (!runId) return { error: "runId is required" };
                return await this.llmService.stopDGMRun(runId);
            },
        });
    }
    // ─── Helpers ───────────────────────────────────────────────────────

    /**
     * Build a simplified DOM snapshot (used by get_ui_structure).
     */
    private getDomSnapshot(): string {
        const bodyClone = document.body.cloneNode(true) as HTMLElement;

        // Remove scripts, styles, comments
        const toRemove = bodyClone.querySelectorAll(
            "script, style, link, noscript, svg",
        );
        toRemove.forEach((el) => el.remove());

        function simplify(node: Node): string | null {
            if (node.nodeType === 3) {
                const text = (node.textContent || "").trim();
                return text ? text : null;
            }
            if (node.nodeType !== 1) return null;

            const element = node as HTMLElement;
            const tagName = element.tagName.toLowerCase();
            const children: string[] = [];

            element.childNodes.forEach((child) => {
                const simplified = simplify(child);
                if (simplified) children.push(simplified);
            });

            const attrs: Record<string, string> = {};
            if (element.id) attrs.id = element.id;

            const role = element.getAttribute("role");
            if (role) attrs.role = role;

            if (
                children.length === 0 && !Object.keys(attrs).length &&
                tagName === "div"
            ) {
                return null;
            }

            if (children.length === 1 && typeof children[0] === "string") {
                return `<${tagName}${formatAttrs(attrs)}>${children[0]}</${tagName}>`;
            }

            const childrenStr = children.map((c) =>
                typeof c === "string" ? c : JSON.stringify(c)
            ).join("");

            return `<${tagName}${formatAttrs(attrs)}>${childrenStr}</${tagName}>`;
        }

        function formatAttrs(attrs: Record<string, string>) {
            const parts = Object.entries(attrs).map(([k, v]) =>
                `${k}="${v}"`,
            );
            return parts.length > 0 ? " " + parts.join(" ") : "";
        }

        return simplify(bodyClone) || "<body></body>";
    }

    /**
     * Build a detailed component tree with data attributes and aria labels.
     * Used by get_dom_snapshot (Phase 2).
     */
    private buildComponentTree(root: HTMLElement, maxDepth: number, depth = 0): Record<string, unknown> {
        if (depth > maxDepth) return { truncated: true };

        const tag = root.tagName.toLowerCase();
        const node: Record<string, unknown> = { tag };

        // Collect key attributes
        if (root.id) node.id = root.id;
        const cls = root.className;
        if (typeof cls === "string" && cls.trim()) node.class = cls.trim();

        // Data attributes
        const dataAttrs: Record<string, string> = {};
        for (const attr of Array.from(root.attributes)) {
            if (attr.name.startsWith("data-")) {
                dataAttrs[attr.name] = attr.value;
            }
        }
        if (Object.keys(dataAttrs).length > 0) node.data = dataAttrs;

        // Aria attributes
        const ariaAttrs: Record<string, string> = {};
        for (const attr of Array.from(root.attributes)) {
            if (attr.name.startsWith("aria-") || attr.name === "role") {
                ariaAttrs[attr.name] = attr.value;
            }
        }
        if (Object.keys(ariaAttrs).length > 0) node.aria = ariaAttrs;

        // Interactive element info
        if (
            tag === "input" || tag === "textarea" || tag === "select" ||
            tag === "button" || tag === "a"
        ) {
            node.interactive = true;
            if ("value" in root) node.value = (root as HTMLInputElement).value;
            if ("type" in root) node.type = (root as HTMLInputElement).type;
            if ("href" in root) node.href = (root as HTMLAnchorElement).href;
            if ("disabled" in root) node.disabled = (root as HTMLInputElement).disabled;
        }

        // Text content for leaf nodes
        if (root.children.length === 0) {
            const text = (root.textContent || "").trim();
            if (text) node.text = text.slice(0, 200);
        }

        // Children
        const children: Record<string, unknown>[] = [];
        for (const child of Array.from(root.children)) {
            if (
                child.tagName === "SCRIPT" || child.tagName === "STYLE" ||
                child.tagName === "LINK" || child.tagName === "NOSCRIPT"
            ) {
                continue;
            }
            children.push(this.buildComponentTree(child as HTMLElement, maxDepth, depth + 1));
        }
        if (children.length > 0) node.children = children;

        return node;
    }

    /**
     * Detect Angular component custom elements in the DOM.
     */
    private getAngularComponentNames(): string[] {
        const components: string[] = [];
        const allElements = document.querySelectorAll("*");
        for (const el of Array.from(allElements)) {
            const tag = el.tagName.toLowerCase();
            // Angular components use custom element names with hyphens (app-*)
            if (tag.startsWith("app-")) {
                if (!components.includes(tag)) {
                    components.push(tag);
                }
            }
        }
        return components;
    }
}







