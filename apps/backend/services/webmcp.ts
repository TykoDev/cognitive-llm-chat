export interface MCPTool {
  name: string;
  description: string;
  inputSchema?: unknown;
}

export interface WebMCPClient {
  id: string;
  socket: WebSocket;
  tools: Map<string, MCPTool>;
  agent: string;
  version: string;
  connectedAt: number;
  lastSeen: number;
  subscriptions: Set<string>;
}

type PendingCall = {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
};

type HandshakeMessage = {
  type: "handshake";
  agent?: string;
  version?: string;
};

type ToolListMessage = {
  type: "tool_list";
  tools?: MCPTool[];
};

type ToolResultMessage = {
  type: "tool_result";
  id?: string;
  result?: unknown;
  error?: string;
};

type SubscribeMessage = {
  type: "subscribe" | "unsubscribe";
  channels?: string[];
};

type UIActionMessage = {
  type: "ui_action";
  action: string;
  payload?: unknown;
};

type GetStateMessage = {
  type: "get_state";
  id?: string;
};

type PingMessage = {
  type: "ping";
};

// Valid broadcast channels that clients can subscribe to
export const WEBMCP_CHANNELS = [
  "chat",       // Chat message events (sent, received, streamed)
  "agents",     // Agent invocation and result events
  "workflows",  // Workflow state changes
  "dgm",        // DGM run events (started, iteration, completed)
  "tools",      // Tool invocation events
  "models",     // Model selection changes
  "system",     // System state (provider health, memory, etc.)
] as const;

export type WebMCPChannel = typeof WEBMCP_CHANNELS[number];

// Application state getter — set by server.ts to avoid circular imports
let appStateGetter: (() => Record<string, unknown>) | null = null;

export function setAppStateGetter(fn: () => Record<string, unknown>): void {
  appStateGetter = fn;
}

const clients = new Map<string, WebMCPClient>();
const pendingCalls = new Map<string, PendingCall>();

// Heartbeat interval — 30 seconds
const HEARTBEAT_INTERVAL_MS = 30_000;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

function startHeartbeat(): void {
  if (heartbeatTimer !== null) return;
  heartbeatTimer = setInterval(() => {
    const now = Date.now();
    for (const [clientId, client] of clients) {
      // Drop clients that haven't been seen in 2 heartbeat intervals
      if (now - client.lastSeen > HEARTBEAT_INTERVAL_MS * 2) {
        console.warn(`[WebMCP] Dropping stale client: ${clientId}`);
        try { client.socket.close(); } catch { /* ignore */ }
        clients.delete(clientId);
        continue;
      }
      try {
        client.socket.send(JSON.stringify({ type: "ping" }));
      } catch { /* ignore — socket may already be closing */ }
    }
  }, HEARTBEAT_INTERVAL_MS);
}

/**
 * Check if WebMCP is enabled via WEBMCP_ENABLED env var.
 * Defaults to true if not set.
 */
function isWebMCPEnabled(): boolean {
  const val = Deno.env.get("WEBMCP_ENABLED");
  if (val === undefined || val === "") return true;
  return val.toLowerCase() === "true" || val === "1";
}

/**
 * Validate the request origin against WEBMCP_ALLOWED_ORIGINS env var.
 * If WEBMCP_ALLOWED_ORIGINS is not set, all origins are allowed.
 */
function isOriginAllowed(req: Request): boolean {
  const allowedOriginsRaw = Deno.env.get("WEBMCP_ALLOWED_ORIGINS");
  if (!allowedOriginsRaw || allowedOriginsRaw.trim() === "") {
    return true;
  }

  const allowedOrigins = allowedOriginsRaw.split(",").map((o) => o.trim());
  const origin = req.headers.get("origin") || "";

  if (allowedOrigins.includes("*")) return true;
  return allowedOrigins.includes(origin);
}

export function handleWebMCPConnection(req: Request): Response {
  if (!isWebMCPEnabled()) {
    return new Response(
      JSON.stringify({ error: "WebMCP is disabled" }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    );
  }

  if (!isOriginAllowed(req)) {
    const origin = req.headers.get("origin") || "(none)";
    console.warn(`[WebMCP] Rejected connection from disallowed origin: ${origin}`);
    return new Response(
      JSON.stringify({ error: "Origin not allowed" }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    );
  }

  if (req.headers.get("upgrade") !== "websocket") {
    return new Response(null, { status: 501 });
  }

  const { socket, response } = Deno.upgradeWebSocket(req);
  const clientId = crypto.randomUUID();

  startHeartbeat();

  socket.onopen = () => {
    console.log(`[WebMCP] Client connected: ${clientId}`);
    const now = Date.now();
    clients.set(clientId, {
      id: clientId,
      socket,
      tools: new Map(),
      agent: "unknown",
      version: "unknown",
      connectedAt: now,
      lastSeen: now,
      subscriptions: new Set(),
    });
  };

  socket.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      handleMessage(clientId, msg);
    } catch (err) {
      console.error(`[WebMCP] Error parsing message from ${clientId}:`, err);
    }
  };

  socket.onclose = () => {
    console.log(`[WebMCP] Client disconnected: ${clientId}`);
    clients.delete(clientId);
  };

  socket.onerror = (e) => {
    console.error(`[WebMCP] Error with client ${clientId}:`, e);
  };

  return response;
}

function handleMessage(clientId: string, msg: unknown): void {
  const client = clients.get(clientId);
  if (!client || !msg || typeof msg !== "object") return;

  client.lastSeen = Date.now();

  const message = msg as Record<string, unknown>;
  const messageType = typeof message.type === "string" ? message.type : "";

  switch (messageType) {
    case "handshake": {
      const agent = typeof message.agent === "string" && message.agent.trim().length > 0
        ? message.agent.trim()
        : "unknown";
      const version = typeof message.version === "string" && message.version.trim().length > 0
        ? message.version.trim()
        : "unknown";

      client.agent = agent;
      client.version = version;

      console.log(`[WebMCP] Handshake from ${clientId} (${client.agent}@${client.version})`);
      client.socket.send(JSON.stringify({
        type: "handshake_ack",
        clientId,
        channels: WEBMCP_CHANNELS,
        serverTime: Date.now(),
      }));
      break;
    }

    case "tool_list": {
      client.tools.clear();
      const list = Array.isArray(message.tools) ? message.tools : [];
      for (const tool of list) {
        if (!tool || typeof tool !== "object") continue;
        const candidate = tool as MCPTool;
        if (!candidate.name || typeof candidate.name !== "string") continue;
        client.tools.set(candidate.name, {
          name: candidate.name,
          description: typeof candidate.description === "string" ? candidate.description : "",
          inputSchema: candidate.inputSchema,
        });
      }
      console.log(
        `[WebMCP] Received tool list from ${clientId}:`,
        Array.from(client.tools.keys()),
      );
      // Notify all "tools" subscribers that a client's tool list changed
      broadcastToSubscribers("tools", {
        event: "tool_list_updated",
        clientId,
        agent: client.agent,
        tools: Array.from(client.tools.values()),
      });
      break;
    }

    case "tool_result": {
      const callId = typeof message.id === "string" ? message.id : "";
      if (!callId) return;

      const pending = pendingCalls.get(callId);
      const error = typeof message.error === "string" ? message.error : "";

      if (pending) {
        clearTimeout(pending.timeout);
        pendingCalls.delete(callId);
        if (error.trim().length > 0) {
          pending.reject(new Error(error));
        } else {
          pending.resolve(message.result);
        }
      } else {
        console.log(
          `[WebMCP] Unmatched tool result from ${clientId} [${callId}]`,
          message.result || error,
        );
      }
      break;
    }

    case "subscribe": {
      const channels = Array.isArray(message.channels) ? message.channels : [];
      for (const ch of channels) {
        if (typeof ch === "string" && (WEBMCP_CHANNELS as readonly string[]).includes(ch)) {
          client.subscriptions.add(ch);
        }
      }
      client.socket.send(JSON.stringify({
        type: "subscribed",
        channels: Array.from(client.subscriptions),
      }));
      break;
    }

    case "unsubscribe": {
      const channels = Array.isArray(message.channels) ? message.channels : [];
      for (const ch of channels) {
        if (typeof ch === "string") client.subscriptions.delete(ch);
      }
      client.socket.send(JSON.stringify({
        type: "unsubscribed",
        channels: Array.from(client.subscriptions),
      }));
      break;
    }

    case "ui_action": {
      const action = typeof message.action === "string" ? message.action : "";
      if (!action) return;
      console.log(`[WebMCP] UI action from ${clientId}: ${action}`);
      // Broadcast to all subscribers of the relevant channel based on action prefix
      const channel = resolveChannelFromAction(action);
      if (channel) {
        broadcastToSubscribers(channel, {
          event: "ui_action",
          clientId,
          action,
          payload: message.payload,
          ts: Date.now(),
        });
      }
      // Acknowledge the UI action
      client.socket.send(JSON.stringify({ type: "ui_action_ack", action }));
      break;
    }

    case "get_state": {
      const requestId = typeof message.id === "string" ? message.id : undefined;
      const state = appStateGetter ? appStateGetter() : { status: "no_state_provider" };
      client.socket.send(JSON.stringify({
        type: "state",
        id: requestId,
        state,
        ts: Date.now(),
      }));
      break;
    }

    case "pong": {
      // Client responded to our ping — lastSeen is already updated above
      break;
    }

    case "ping": {
      // Client-initiated ping
      client.socket.send(JSON.stringify({ type: "pong", ts: Date.now() }));
      break;
    }
  }
}

/**
 * Map a UI action name to its broadcast channel by prefix convention.
 * e.g. "chat:message_sent" → "chat", "dgm:run_started" → "dgm"
 */
function resolveChannelFromAction(action: string): WebMCPChannel | null {
  const prefix = action.split(":")[0].split("_")[0];
  for (const ch of WEBMCP_CHANNELS) {
    if (ch === prefix) return ch;
  }
  return null;
}

/**
 * Broadcast an event to ALL connected WebMCP clients.
 */
export function broadcastToClients(event: string, data: unknown): void {
  const payload = JSON.stringify({ type: "broadcast", event, data, ts: Date.now() });
  for (const client of clients.values()) {
    try {
      client.socket.send(payload);
    } catch { /* ignore — socket may be closing */ }
  }
}

/**
 * Broadcast an event only to clients subscribed to a specific channel.
 */
export function broadcastToSubscribers(channel: string, data: unknown): void {
  const payload = JSON.stringify({ type: "event", channel, data, ts: Date.now() });
  for (const client of clients.values()) {
    if (!client.subscriptions.has(channel)) continue;
    try {
      client.socket.send(payload);
    } catch { /* ignore */ }
  }
}

export async function listConnectedClients(): Promise<Array<{
  id: string;
  agent: string;
  version: string;
  connectedAt: number;
  lastSeen: number;
  toolCount: number;
  tools: MCPTool[];
  subscriptions: string[];
}>> {
  return Array.from(clients.values()).map((c) => ({
    id: c.id,
    agent: c.agent,
    version: c.version,
    connectedAt: c.connectedAt,
    lastSeen: c.lastSeen,
    toolCount: c.tools.size,
    tools: Array.from(c.tools.values()),
    subscriptions: Array.from(c.subscriptions),
  }));
}

export async function getClientTools(clientId: string): Promise<MCPTool[]> {
  const client = clients.get(clientId);
  if (!client) {
    throw new Error(`Client ${clientId} not found`);
  }
  return Array.from(client.tools.values());
}

export async function callClientTool(
  clientId: string,
  toolName: string,
  args: unknown,
  timeoutMs = 10_000,
): Promise<unknown> {
  const client = clients.get(clientId);
  if (!client) throw new Error(`Client ${clientId} not found`);

  if (!client.tools.has(toolName)) {
    throw new Error(`Tool ${toolName} not found on client ${clientId}`);
  }

  return await new Promise((resolve, reject) => {
    const callId = crypto.randomUUID();

    const timeout = setTimeout(() => {
      pendingCalls.delete(callId);
      reject(new Error(`Tool call '${toolName}' timed out after ${timeoutMs}ms`));
    }, Math.max(500, timeoutMs));

    pendingCalls.set(callId, { resolve, reject, timeout });

    client.socket.send(JSON.stringify({
      type: "call_tool",
      id: callId,
      name: toolName,
      args: args ?? {},
    }));
  });
}
