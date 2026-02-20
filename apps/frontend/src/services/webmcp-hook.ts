import { Directive, inject, OnDestroy } from "@angular/core";
import { MCPTool, WebMCPService } from "./webmcp.service";

/**
 * WebMCP Tool Registration descriptor.
 * Used by components to declare tools they provide.
 */
export interface WebMCPToolDescriptor {
    name: string;
    description: string;
    inputSchema?: Record<string, unknown>;
    handler: (args: Record<string, unknown>) => Promise<unknown> | unknown;
}

/**
 * Register a WebMCP tool dynamically from a component.
 * The tool will be automatically unregistered when the returned cleanup function is called.
 */
export function registerWebMCPTool(
    name: string,
    description: string,
    schema: Record<string, unknown>,
    handler: (args: Record<string, unknown>) => Promise<unknown> | unknown,
): () => void {
    const service = inject(WebMCPService);

    const tool: MCPTool = {
        name,
        description,
        inputSchema: schema,
        handler,
    };

    service.registerTool(tool);

    return () => {
        service.unregisterTool(name);
    };
}

/**
 * Register multiple WebMCP tools at once.
 * Returns a single cleanup function that unregisters all tools.
 */
export function registerWebMCPTools(
    tools: WebMCPToolDescriptor[],
): () => void {
    const service = inject(WebMCPService);

    for (const tool of tools) {
        service.registerTool({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
            handler: tool.handler,
        });
    }

    return () => {
        for (const tool of tools) {
            service.unregisterTool(tool.name);
        }
    };
}

/**
 * Mixin for Angular components that register WebMCP tools.
 * Automatically handles cleanup on destroy.
 */
@Directive()
export abstract class WebMCPToolHost implements OnDestroy {
    private webmcpService = inject(WebMCPService);
    private registeredToolNames: string[] = [];

    protected addTool(tool: WebMCPToolDescriptor): void {
        this.webmcpService.registerTool({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
            handler: tool.handler,
        });
        this.registeredToolNames.push(tool.name);
    }

    protected removeTool(name: string): void {
        this.webmcpService.unregisterTool(name);
        this.registeredToolNames = this.registeredToolNames.filter((n) =>
            n !== name
        );
    }

    ngOnDestroy(): void {
        for (const name of this.registeredToolNames) {
            this.webmcpService.unregisterTool(name);
        }
        this.registeredToolNames = [];
    }
}
