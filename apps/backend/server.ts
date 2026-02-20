import { load } from "@std/dotenv";
await load({ export: true, allowEmptyValues: true });
import { handleLLMRequest } from "./services/llm.ts";
import { getAvailableModels, getModelCapabilities } from "./services/registry.ts";
import { deleteThread, getThread, listThreads } from "./services/db.ts";
import { UnifiedChatRequestSchema } from "./types.ts";
import { getCorsHeaders, getEnv } from "./utils/security.ts";
import { healthCheck as dbHealthCheck, runMigrations } from "./services/postgres.ts";
import {
  isOnboarded,
  OnboardingRequest,
  registerUser,
  validateSession,
} from "./services/onboarding.ts";
import { serveDir } from "@std/http/file-server";
import { checkRateLimit } from "./middleware/rate_limit.ts";
import {
  getDocumentCount,
  isRAGError,
  type RAGContext,
  searchDocuments,
  storeDocument,
} from "./services/rag.ts";
import { validateRequest } from "./utils/validation.ts";
import { getEmbeddingInfo } from "./services/embeddings.ts";
import { startCleanupJob, stopCleanupJob } from "./services/cleanup.ts";
import { generateSpeech, generateSpeechStream, getTTSInfo } from "./services/tts.ts";
import {
  createVideo,
  downloadVideoContent,
  getVideoInfo,
  getVideoStatus,
  listVideos,
} from "./services/video.ts";
import { agentHost } from "./services/agent_host.ts";
import { AgentRegistry } from "./services/agents/agent_registry.ts";
import {
  createWorkflow,
  deleteWorkflow,
  getWorkflowDefinitionById,
  getWorkflowExecutionStatus,
  handleWorkflowApproval,
  listWorkflowExecutionEvents,
  listWorkflows,
  startWorkflowExecution,
  updateWorkflow,
} from "./services/workflow_engine.ts";
import {
  DISABLED_MODEL_SENTINEL,
  getDataStats,
  getModelDefaults,
  getProvidersStatus,
  getSystemOverview,
  getToolsCatalog,
  getToolsPolicy,
  getToolsUsage,
  setModelDefaults,
  setToolsPolicy,
  testProviderConnection,
  updateProviderConfig,
} from "./services/system_hub.ts";
import {
  createConfiguredAgent,
  deleteConfiguredAgent,
  listConfiguredAgents,
  updateConfiguredAgent,
} from "./services/agent_definitions.ts";
import { SubprocessManager } from "./utils/subprocess.ts";

const PORT = 8000;
const FRONTEND_ORIGIN = getEnv("APP_FRONTEND_ORIGIN") || "http://localhost:4200";
const corsHeaders = getCorsHeaders();

// Initialize Subprocess Manager for LoopLM
const inferenceManager = new SubprocessManager();

// Register application state getter for WebMCP get_state requests
import("./services/webmcp.ts").then(({ setAppStateGetter }) => {
  setAppStateGetter(() => ({
    status: "running",
    port: PORT,
    frontendOrigin: FRONTEND_ORIGIN,
    ts: Date.now(),
  }));
}).catch(() => {/* webmcp not loaded yet — will init on first connection */});

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
) {
  const headers = {
    "Content-Type": "application/json",
    ...corsHeaders,
    ...extraHeaders,
  };
  return new Response(JSON.stringify(data), {
    status,
    headers,
  });
}

function errorResponse(message: string, status = 500) {
  return jsonResponse({ error: message }, status);
}

function decodePathId(raw: string): string {
  let value = raw;
  for (let i = 0; i < 3; i++) {
    try {
      const decoded = decodeURIComponent(value);
      if (decoded === value) break;
      value = decoded;
    } catch {
      break;
    }
  }
  return value;
}

async function resolveSessionUserId(req: Request): Promise<string | null> {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;

  const token = authHeader.slice(7);
  const user = await validateSession(token);
  return user?.id || null;
}

async function resolveMemoryUserIdForRequest(req: Request): Promise<string> {
  const sessionUserId = await resolveSessionUserId(req);
  const { resolveMemoryUserId } = await import("./services/user_identity.ts");
  return await resolveMemoryUserId(sessionUserId || undefined);
}

async function ensureModalityEnabled(
  modality: keyof Awaited<ReturnType<typeof getModelDefaults>>,
): Promise<Response | null> {
  const defaults = await getModelDefaults();
  const selected = defaults[modality];
  if (selected === DISABLED_MODEL_SENTINEL) {
    return errorResponse(`${String(modality)} model default is globally disabled`, 409);
  }
  return null;
}

// --- Startup Sequence ---
async function startup(): Promise<void> {
  // 1. Wait for database
  console.log("[Startup] Waiting for database...");
  let dbReady = false;
  for (let i = 0; i < 30; i++) {
    const { ok } = await dbHealthCheck();
    if (ok) {
      dbReady = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (!dbReady) {
    console.error("[Startup] Database not available after 60s");
    // Don't exit, maybe it comes up later, but log error
  } else {
    console.log("[Startup] Database connected.");
    // 2. Run migrations
    try {
      await runMigrations();
    } catch (error) {
      console.error(`[Startup] Migration failed: ${error}`);
      Deno.exit(1);
    }
  }

  // 3. Start inference subprocess
  console.log("[Startup] Starting inference subprocess...");
  await inferenceManager.start();

  // 4. Start background jobs
  startCleanupJob();

  console.log(`[Startup] Deno CAP Native Server listening on port ${PORT}`);
}

// --- Graceful Shutdown ---
async function shutdown(): Promise<void> {
  console.log("[Shutdown] Shutting down...");
  stopCleanupJob();
  await inferenceManager.shutdown();
  Deno.exit(0);
}

// Handle termination signals
Deno.addSignalListener("SIGTERM", () => shutdown());
Deno.addSignalListener("SIGINT", () => shutdown());

// Start the application
await startup();

Deno.serve({ port: PORT }, async (req, info) => {
  // 1. Handle CORS Preflight
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  // 2. Rate Limiting
  const clientIp = (info.remoteAddr as Deno.NetAddr).hostname || "unknown";
  const limit = await checkRateLimit(clientIp);

  const rateLimitHeaders = {
    "X-RateLimit-Limit": "60",
    "X-RateLimit-Remaining": limit.remaining.toString(),
    "X-RateLimit-Reset": (Math.floor(Date.now() / 60000) * 60000 + 60000)
      .toString(),
  };

  if (!limit.allowed) {
    const res = errorResponse("Too Many Requests", 429);
    Object.entries(rateLimitHeaders).forEach(([k, v]) => res.headers.set(k, v));
    return res;
  }

  const url = new URL(req.url);
  const path = url.pathname;

  try {
    // --- Health Check ---
    if (path === "/api/health" && req.method === "GET") {
      const dbHealth = await dbHealthCheck();
      const inferenceStatus = inferenceManager.getStatus();

      // Check inference health via the remote endpoint monitor
      const inferenceHealthy = inferenceManager.isHealthy();

      return jsonResponse({
        status: dbHealth.ok && inferenceHealthy ? "healthy" : "degraded",
        database: {
          connected: dbHealth.ok,
          latencyMs: dbHealth.latencyMs,
        },
        inference: {
          running: inferenceStatus.running,
          healthy: inferenceHealthy,
          restartCount: inferenceStatus.restartCount,
        },
        uptime: Math.round(performance.now() / 1000),
        timestamp: Date.now(),
      });
    }

    // --- Onboarding & Auth Routes ---

    // Check onboarding status
    if (path === "/api/onboarding/status" && req.method === "GET") {
      const onboarded = await isOnboarded();
      return jsonResponse({ onboarded });
    }

    // Register user (onboarding)
    if (path === "/api/onboarding" && req.method === "POST") {
      try {
        const body: OnboardingRequest = await req.json();
        const result = await registerUser(body);
        return jsonResponse(result, 201);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(message, 400);
      }
    }

    // Auto-login (for lost sessions in single-user mode)
    if (path === "/api/onboarding/auto-login" && req.method === "POST") {
      try {
        const { autoLoginUser } = await import("./services/onboarding.ts");
        const result = await autoLoginUser();
        return jsonResponse(result, 200);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(message, 400);
      }
    }

    // Get current user
    if (path === "/api/user/me" && req.method === "GET") {
      const authHeader = req.headers.get("Authorization");
      const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
      if (!token) return errorResponse("Unauthorized", 401);

      const user = await validateSession(token);
      if (!user) return errorResponse("Invalid session", 401);

      return jsonResponse(
        { ...user, rateLimit: limit },
        200,
        rateLimitHeaders,
      );
    }

    // --- WebMCP Route ---
    if (path === "/webmcp") {
      const { handleWebMCPConnection } = await import(
        "./services/webmcp.ts"
      );
      return handleWebMCPConnection(req);
    }
    // --- WebMCP REST Orchestration ---
    if (path === "/api/webmcp/clients" && req.method === "GET") {
      try {
        const { listConnectedClients } = await import("./services/webmcp.ts");
        const clients = await listConnectedClients();
        return jsonResponse({ clients });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to list WebMCP clients: ${message}`, 500);
      }
    }

    if (path.match(/^\/api\/webmcp\/clients\/[^/]+\/tools$/) && req.method === "GET") {
      const parts = path.split("/");
      const clientId = decodePathId(parts[4] || "");
      try {
        const { getClientTools } = await import("./services/webmcp.ts");
        const tools = await getClientTools(clientId);
        return jsonResponse({ clientId, tools });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to load WebMCP tools: ${message}`, 500);
      }
    }

    if (path === "/api/webmcp/call" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
      const toolName = typeof body.toolName === "string" ? body.toolName.trim() : "";
      const timeoutMsRaw = Number(body.timeoutMs || 10000);
      const timeoutMs = Number.isFinite(timeoutMsRaw)
        ? Math.max(500, Math.min(timeoutMsRaw, 60000))
        : 10000;
      const args = (body.args && typeof body.args === "object") ? body.args : {};

      if (!clientId || !toolName) {
        return errorResponse("Missing 'clientId' or 'toolName'", 400);
      }

      try {
        const { callClientTool } = await import("./services/webmcp.ts");
        const result = await callClientTool(clientId, toolName, args, timeoutMs);
        return jsonResponse({ ok: true, clientId, toolName, result });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return jsonResponse({ ok: false, clientId, toolName, error: message }, 502);
      }
    }

    // Broadcast an event to all WebMCP subscribers on a channel
    if (path === "/api/webmcp/broadcast" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const channel = typeof body.channel === "string" ? body.channel.trim() : "";
      const event = typeof body.event === "string" ? body.event.trim() : "message";
      if (!channel) return errorResponse("Missing 'channel'", 400);
      try {
        const { broadcastToSubscribers, broadcastToClients, WEBMCP_CHANNELS } = await import(
          "./services/webmcp.ts"
        );
        if (channel === "*") {
          broadcastToClients(event, body.data ?? {});
        } else if ((WEBMCP_CHANNELS as readonly string[]).includes(channel)) {
          broadcastToSubscribers(channel, {
            event,
            ...((body.data && typeof body.data === "object") ? body.data : { data: body.data }),
          });
        } else {
          return errorResponse(`Unknown channel: ${channel}`, 400);
        }
        return jsonResponse({ ok: true, channel, event });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Broadcast failed: ${message}`, 500);
      }
    }

    // List available WebMCP channels
    if (path === "/api/webmcp/channels" && req.method === "GET") {
      const { WEBMCP_CHANNELS } = await import("./services/webmcp.ts");
      return jsonResponse({ channels: WEBMCP_CHANNELS });
    }

    // --- Chat Routes ---
    if (path === "/api/chat" && req.method === "POST") {
      const blocked = await ensureModalityEnabled("chat");
      if (blocked) return blocked;
      const unifiedReq = await validateRequest(
        req,
        UnifiedChatRequestSchema,
      );

      // Try to attach user ID if authenticated, default to "anonymous"
      const authHeader = req.headers.get("Authorization");
      let userId = "anonymous";
      if (authHeader) {
        const token = authHeader.split(" ")[1];
        const user = await validateSession(token);
        if (user) {
          userId = user.id;
        }
      }
      unifiedReq.userId = userId;

      // --- Agent Routing Interceptor ---
      if (
        unifiedReq.model.startsWith("builtin:") ||
        unifiedReq.model.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
      ) {
        try {
          const { AgentRegistry } = await import("./services/agents/agent_registry.ts");
          const { listConfiguredAgents } = await import("./services/agent_definitions.ts");
          const configured = await listConfiguredAgents().catch(() => []);
          const configuredByName = new Map(
            configured.map((item) => [item.name.trim().toLowerCase(), item]),
          );
          const configuredById = new Map(configured.map((item) => [item.id, item]));

          let agentSystemPrompt = "";
          let agentTools: string[] = [];
          let agentModel = getEnv("MODEL_NAME") || "gpt-4o-mini";

          if (unifiedReq.model.startsWith("builtin:")) {
            const builtinName = unifiedReq.model.split(":")[1];
            const registry = AgentRegistry.getInstance();
            const agentDef = registry.get(builtinName);
            if (agentDef) {
              const override = configuredByName.get(builtinName.toLowerCase());
              agentSystemPrompt = override?.systemPrompt || agentDef.systemPrompt;
              agentTools = override?.tools || agentDef.tools.map((t) => t.name);
              agentModel = override?.defaultModel || getEnv("MODEL_NAME") || "gpt-4o-mini";
            }
          } else {
            const override = configuredById.get(unifiedReq.model);
            if (override) {
              agentSystemPrompt = override.systemPrompt;
              agentTools = override.tools;
              agentModel = override.defaultModel || getEnv("MODEL_NAME") || "gpt-4o-mini";
            }
          }

          if (agentSystemPrompt) {
            unifiedReq.model = agentModel;
            if (agentTools.length > 0) {
              const uniqueTools = Array.from(new Set([...(unifiedReq.tools || []), ...agentTools]));
              unifiedReq.tools = uniqueTools;
            }

            const hasSystem = unifiedReq.messages.some((m) => m.role === "system");
            if (!hasSystem) {
              unifiedReq.messages.unshift({
                role: "system",
                content: agentSystemPrompt,
              });
            }
          }
        } catch (e) {
          console.error("Agent Routing Interceptor Error:", e);
        }
      }

      return await handleLLMRequest(unifiedReq);
    }

    if (path === "/api/models" && req.method === "GET") {
      const models = await getAvailableModels();
      return jsonResponse(models);
    }

    // Refresh models endpoint - invalidates cache and fetches fresh data
    if (path === "/api/models/refresh" && req.method === "POST") {
      const { refreshAllModels } = await import("./services/registry.ts");
      const models = await refreshAllModels();
      return jsonResponse(models);
    }

    // --- Thread Routes ---
    if (path === "/api/history" && req.method === "GET") {
      const threads = await listThreads();
      return jsonResponse(threads);
    }

    if (path.startsWith("/api/history/") && req.method === "GET") {
      const id = path.split("/").pop()!;
      const thread = await getThread(id);
      if (!thread) return errorResponse("Thread not found", 404);
      return jsonResponse(thread);
    }

    if (path.startsWith("/api/history/") && req.method === "DELETE") {
      const id = path.split("/").pop()!;
      await deleteThread(id);
      return jsonResponse({ success: true });
    }

    // --- RAG Routes ---

    // Upload document to RAG knowledge base (scoped to user + thread)
    if (path === "/api/rag/upload" && req.method === "POST") {
      const blocked = await ensureModalityEnabled("embedding");
      if (blocked) return blocked;
      const body = await req.json();
      if (!body.content) return errorResponse("Missing content", 400);
      if (!body.threadId) {
        return errorResponse(
          "Missing threadId - RAG upload requires an active thread",
          400,
        );
      }

      // Get user from session
      const authHeader = req.headers.get("Authorization");
      let userId = "anonymous";
      if (authHeader?.startsWith("Bearer ")) {
        const token = authHeader.slice(7);
        const user = await validateSession(token);
        if (user) {
          userId = user.id;
        }
      }

      const context: RAGContext = {
        userId,
        threadId: body.threadId,
      };

      try {
        const result = await storeDocument(
          body.content,
          context,
          body.metadata,
        );
        return jsonResponse({
          sourceId: result.sourceId,
          chunksIndexed: result.chunksIndexed,
          status: "indexed",
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`RAG upload failed: ${message}`, 500);
      }
    }

    // Search RAG knowledge base (scoped to user + thread)
    if (path === "/api/rag/search" && req.method === "POST") {
      const blocked = await ensureModalityEnabled("embedding");
      if (blocked) return blocked;
      const body = await req.json();
      if (!body.query) return errorResponse("Missing query", 400);

      // Get user from session
      const authHeader = req.headers.get("Authorization");
      let userId = "anonymous";
      if (authHeader?.startsWith("Bearer ")) {
        const token = authHeader.slice(7);
        const user = await validateSession(token);
        if (user) {
          userId = user.id;
        }
      }

      const context: RAGContext = {
        userId,
        threadId: body.threadId || "",
      };

      const results = await searchDocuments(
        body.query,
        context,
        body.limit,
      );

      if (isRAGError(results)) {
        return jsonResponse({
          error: results.error,
          message: results.message,
          results: [],
        });
      }

      // Return results without embeddings (too large)
      const cleanResults = results.map((r) => ({
        content: r.document.content,
        score: r.score,
        metadata: r.document.metadata,
        sourceId: r.document.sourceId,
        chunkIndex: r.document.chunkIndex,
      }));

      return jsonResponse({ results: cleanResults });
    }

    // Get RAG stats for a thread
    if (path === "/api/rag/stats" && req.method === "POST") {
      const blocked = await ensureModalityEnabled("embedding");
      if (blocked) return blocked;
      const body = await req.json();

      const authHeader = req.headers.get("Authorization");
      let userId = "anonymous";
      if (authHeader?.startsWith("Bearer ")) {
        const token = authHeader.slice(7);
        const user = await validateSession(token);
        if (user) {
          userId = user.id;
        }
      }

      const context: RAGContext = {
        userId,
        threadId: body.threadId || "",
      };

      const documentCount = await getDocumentCount(context);
      const embeddingConfig = getEmbeddingInfo();

      return jsonResponse({
        documentCount,
        embedding: embeddingConfig
          ? {
            model: embeddingConfig.model,
            provider: embeddingConfig.provider,
            dimensions: embeddingConfig.dimensions,
          }
          : null,
      });
    }

    // --- Memory Routes (RLM) ---

    if (path === "/api/memory" && req.method === "GET") {
      const blocked = await ensureModalityEnabled("memory");
      if (blocked) return blocked;

      const limit = Number(url.searchParams.get("limit") || "50");
      const offset = Number(url.searchParams.get("offset") || "0");
      const query = (url.searchParams.get("q") || "").trim();

      try {
        const userId = await resolveMemoryUserIdForRequest(req);
        const { getRLMService } = await import("./services/rlm/service.ts");
        const rlm = getRLMService();
        const memories = await rlm.listMemories(userId, { limit, offset, query });
        return jsonResponse({ memories });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Memory list failed: ${message}`, 500);
      }
    }

    if (path === "/api/memory/search" && req.method === "POST") {
      const blocked = await ensureModalityEnabled("memory");
      if (blocked) return blocked;

      const body = await req.json();
      if (!body.query) return errorResponse("Missing query", 400);

      try {
        const userId = await resolveMemoryUserIdForRequest(req);
        const { getRLMService } = await import("./services/rlm/service.ts");
        const rlm = getRLMService();
        const results = await rlm.searchMemories(body.query, userId, body.limit || 10);
        return jsonResponse({ results });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Memory search failed: ${message}`, 500);
      }
    }

    // Canonical create endpoint + compatibility alias
    if ((path === "/api/memory" || path === "/api/memory/store") && req.method === "POST") {
      const blocked = await ensureModalityEnabled("memory");
      if (blocked) return blocked;

      const body = await req.json();
      if (!body.content) return errorResponse("Missing content", 400);

      try {
        const userId = await resolveMemoryUserIdForRequest(req);
        const { getRLMService } = await import("./services/rlm/service.ts");
        const rlm = getRLMService();
        const memory = await rlm.storeMemory(
          body.content,
          userId,
          {
            memoryType: body.memoryType || "general",
            importance: body.importance || 0.5,
            sourceThreadId: body.sourceThreadId,
            metadata: body.metadata || {},
          },
        );
        return jsonResponse(memory, 201);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Memory store failed: ${message}`, 500);
      }
    }

    if (path.match(/^\/api\/memory\/[^/]+$/) && req.method === "DELETE") {
      const blocked = await ensureModalityEnabled("memory");
      if (blocked) return blocked;

      const memoryId = decodePathId(path.split("/").pop() || "");

      try {
        const userId = await resolveMemoryUserIdForRequest(req);
        const { getRLMService } = await import("./services/rlm/service.ts");
        const rlm = getRLMService();
        const deleted = await rlm.deleteMemory(memoryId, userId);
        if (!deleted) {
          return errorResponse("Memory not found", 404);
        }
        return jsonResponse({ success: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Memory delete failed: ${message}`, 500);
      }
    }

    if (path === "/api/memory/stats" && req.method === "GET") {
      const blocked = await ensureModalityEnabled("memory");
      if (blocked) return blocked;

      try {
        const userId = await resolveMemoryUserIdForRequest(req);
        const { getRLMService } = await import("./services/rlm/service.ts");
        const rlm = getRLMService();
        const stats = await rlm.getMemoryStats(userId);
        return jsonResponse(stats);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Memory stats failed: ${message}`, 500);
      }
    }

    // --- DGM Routes (Darwin Godel Machine) ---

    if (path === "/api/dgm/runs" && req.method === "POST") {
      const body = await req.json();
      if (!body.baseAgentPath) {
        return errorResponse("Missing 'baseAgentPath' field", 400);
      }

      try {
        const { getDGMRunManager } = await import("./dgm/run_manager.ts");
        const manager = getDGMRunManager();
        const started = await manager.startRun(body.baseAgentPath, body.config || {});
        return jsonResponse(started, 201);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`DGM run start failed: ${message}`, 500);
      }
    }

    if (path === "/api/dgm/runs" && req.method === "GET") {
      try {
        const { DGMService } = await import("./dgm/core.ts");
        const runs = await DGMService.listRuns(Number(url.searchParams.get("limit") || "20"));
        return jsonResponse({ runs });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to list DGM runs: ${message}`, 500);
      }
    }

    if (path.match(/^\/api\/dgm\/runs\/[^/]+$/) && req.method === "GET") {
      const runId = decodePathId(path.split("/").pop() || "");
      try {
        const { DGMService } = await import("./dgm/core.ts");
        const summary = await DGMService.getRunSummary(runId);
        if (!summary) return errorResponse("DGM run not found", 404);
        return jsonResponse(summary);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to get DGM run: ${message}`, 500);
      }
    }

    if (path.match(/^\/api\/dgm\/runs\/[^/]+\/pause$/) && req.method === "POST") {
      const runId = decodePathId(path.split("/")[4] || "");
      try {
        const { getDGMRunManager } = await import("./dgm/run_manager.ts");
        const manager = getDGMRunManager();
        await manager.pauseRun(runId);
        return jsonResponse({ runId, status: "paused" });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to pause run: ${message}`, 500);
      }
    }

    if (path.match(/^\/api\/dgm\/runs\/[^/]+\/resume$/) && req.method === "POST") {
      const runId = decodePathId(path.split("/")[4] || "");
      try {
        const { getDGMRunManager } = await import("./dgm/run_manager.ts");
        const manager = getDGMRunManager();
        await manager.resumeRun(runId);
        return jsonResponse({ runId, status: "running" });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to resume run: ${message}`, 500);
      }
    }

    if (path.match(/^\/api\/dgm\/runs\/[^/]+\/stop$/) && req.method === "POST") {
      const runId = decodePathId(path.split("/")[4] || "");
      try {
        const { getDGMRunManager } = await import("./dgm/run_manager.ts");
        const manager = getDGMRunManager();
        await manager.stopRun(runId);
        return jsonResponse({ runId, status: "stopped" });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to stop run: ${message}`, 500);
      }
    }

    if (path.match(/^\/api\/dgm\/runs\/[^/]+\/iterations$/) && req.method === "GET") {
      const runId = decodePathId(path.split("/")[4] || "");
      const limit = Number(url.searchParams.get("limit") || "200");
      try {
        const { DGMService } = await import("./dgm/core.ts");
        const iterations = await DGMService.getRunIterations(runId, limit);
        return jsonResponse({ iterations });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to get run iterations: ${message}`, 500);
      }
    }

    if (path === "/api/dgm/base-agents" && req.method === "GET") {
      try {
        const basePath = url.searchParams.get("basePath") || undefined;
        const { DGMService } = await import("./dgm/core.ts");
        const agents = await DGMService.getBaseAgents(basePath);
        return jsonResponse({ agents });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to list base agents: ${message}`, 500);
      }
    }

    if (path.match(/^\/api\/dgm\/runs\/[^/]+\/agents$/) && req.method === "GET") {
      const runId = decodePathId(path.split("/")[4] || "");
      try {
        const { DGMService } = await import("./dgm/core.ts");
        const agents = await DGMService.listAgents(runId);
        return jsonResponse({ agents });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to list run agents: ${message}`, 500);
      }
    }

    if (path.match(/^\/api\/dgm\/runs\/[^/]+\/agents\/[^/]+$/) && req.method === "GET") {
      const parts = path.split("/");
      const runId = decodePathId(parts[4] || "");
      const agentId = decodePathId(parts[6] || "");

      try {
        const { DGMService } = await import("./dgm/core.ts");
        const agent = await DGMService.getAgent(runId, agentId);
        if (!agent) return errorResponse("Agent not found", 404);
        return jsonResponse({ agent });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to get agent: ${message}`, 500);
      }
    }

    if (path.match(/^\/api\/dgm\/runs\/[^/]+\/tree$/) && req.method === "GET") {
      const runId = decodePathId(path.split("/")[4] || "");
      try {
        const { DGMService } = await import("./dgm/core.ts");
        const tree = await DGMService.getRunTree(runId);
        return jsonResponse({ tree });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to get lineage tree: ${message}`, 500);
      }
    }

    if (path.match(/^\/api\/dgm\/runs\/[^/]+\/logs$/) && req.method === "GET") {
      const runId = decodePathId(path.split("/")[4] || "");
      const limit = Number(url.searchParams.get("limit") || "200");
      try {
        const { DGMService } = await import("./dgm/core.ts");
        const logs = await DGMService.getRunLogs(runId, limit);
        return jsonResponse(logs);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to get run logs: ${message}`, 500);
      }
    }

    // Legacy DGM aliases
    if (path === "/api/dgm/run" && req.method === "POST") {
      const body = await req.json();
      if (!body.baseAgentPath) {
        return errorResponse("Missing 'baseAgentPath' field", 400);
      }

      const { getDGMRunManager } = await import("./dgm/run_manager.ts");
      const manager = getDGMRunManager();
      const started = await manager.startRun(body.baseAgentPath, body.config || {});
      return jsonResponse(started, 201);
    }

    if (path.match(/^\/api\/dgm\/run\/[^/]+$/) && req.method === "GET") {
      const runId = decodePathId(path.split("/").pop() || "");
      const { DGMService } = await import("./dgm/core.ts");
      const summary = await DGMService.getRunSummary(runId);
      if (!summary) return errorResponse("DGM run not found", 404);
      return jsonResponse(summary);
    }

    if (path === "/api/dgm/agents" && req.method === "GET") {
      const runId = url.searchParams.get("runId");
      if (!runId) {
        return errorResponse("Missing 'runId' query parameter", 400);
      }
      const { DGMService } = await import("./dgm/core.ts");
      const agents = await DGMService.listAgents(runId);
      return jsonResponse({ agents });
    }

    if (path === "/api/dgm/lineage" && req.method === "GET") {
      const { DGMService } = await import("./dgm/core.ts");
      const [latestRun] = await DGMService.listRuns(1);
      if (!latestRun) {
        return jsonResponse({ run: null, agents: [] });
      }
      const tree = await DGMService.getRunTree(latestRun.id);
      return jsonResponse({ run: latestRun, agents: tree });
    }
    // --- Agent Routes ---

    // Agent selector catalog (models/tools/orchestration/capabilities)
    if (path === "/api/agents/catalog" && req.method === "GET") {
      try {
        const registry = AgentRegistry.getInstance();
        const builtInAgents = registry.list();
        const configured = await listConfiguredAgents().catch(() => []);
        const models = await getAvailableModels().catch(() => []);
        const tools = getToolsCatalog();

        const orchestrationRoleSet = new Set<string>([
          "single",
          "group_chat",
          "magnetic_one",
          "group_chat_participant",
          "magnetic_worker",
        ]);

        const capabilitySet = new Set<string>();
        const builtinCapabilityMap: Record<string, string[]> = {
          web_search: ["web_search", "current_events", "research"],
          deep_search: ["deep_research", "source_validation", "research"],
          research: ["research", "evidence_collection", "synthesis"],
          architect: ["system_design", "architecture", "planning"],
          analyst: ["analysis", "requirements", "breakdown"],
          executor: ["execution", "code_changes", "validation"],
          reviewer: ["review", "quality_assurance", "risk_assessment"],
        };

        for (const role of ["single", "group_chat", "magnetic_one"]) {
          orchestrationRoleSet.add(role);
        }

        for (const agent of builtInAgents) {
          const mapped = builtinCapabilityMap[agent.name] || [];
          for (const capability of mapped) {
            capabilitySet.add(capability);
          }
        }

        for (const item of configured) {
          for (const role of item.orchestrationRoles || []) {
            if (role) orchestrationRoleSet.add(role);
          }
          for (const capability of item.capabilities || []) {
            if (capability) capabilitySet.add(capability);
          }
        }

        return jsonResponse({
          updatedAt: Date.now(),
          models,
          tools,
          orchestrationRoles: Array.from(orchestrationRoleSet).sort(),
          capabilities: Array.from(capabilitySet).sort(),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to load agents catalog: ${message}`, 500);
      }
    }

    // List all agents (built-in + configured)
    if (path === "/api/agents" && req.method === "GET") {
      try {
        const registry = AgentRegistry.getInstance();
        const configured = await listConfiguredAgents().catch(() => []);

        const configuredByName = new Map(
          configured.map((item) => [item.name.trim().toLowerCase(), item]),
        );

        const builtInAgents = registry.list().map((agent) => {
          const override = configuredByName.get(agent.name.trim().toLowerCase());
          return {
            id: `builtin:${agent.name}`,
            name: agent.name,
            displayName: override?.displayName || agent.name,
            description: override?.description || agent.description,
            systemPrompt: override?.systemPrompt || agent.systemPrompt,
            type: "builtin",
            status: override ? (override.isActive ? "idle" : "disabled") : "idle",
            capabilities: override?.capabilities || [],
            tools: override?.tools || agent.tools.map((tool) => tool.name),
            orchestrationRoles: override?.orchestrationRoles ||
              ["single", "group_chat_participant", "magnetic_worker"],
            defaultModel: override?.defaultModel || getEnv("MODEL_NAME"),
            isBuiltin: true,
            isActive: override ? override.isActive : true,
          };
        });

        const configuredAgents = configured.map((agent) => ({
          id: agent.id,
          name: agent.name,
          displayName: agent.displayName,
          description: agent.description,
          type: "config",
          status: agent.isActive ? "idle" : "disabled",
          capabilities: agent.capabilities,
          tools: agent.tools,
          orchestrationRoles: agent.orchestrationRoles,
          defaultModel: agent.defaultModel,
          isBuiltin: agent.isBuiltin,
          isActive: agent.isActive,
        }));

        return jsonResponse({ agents: [...builtInAgents, ...configuredAgents] });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(
          `Failed to list agents: ${message}`,
          500,
        );
      }
    }

    // Create a configurable agent definition
    if (path === "/api/agents" && req.method === "POST") {
      const body = await req.json();
      if (!body.name || !body.displayName) {
        return errorResponse("Missing required fields: 'name' and 'displayName'", 400);
      }

      try {
        const created = await createConfiguredAgent({
          name: body.name,
          displayName: body.displayName,
          description: body.description,
          systemPrompt: body.systemPrompt,
          defaultModel: body.defaultModel,
          tools: body.tools,
          orchestrationRoles: body.orchestrationRoles,
          capabilities: body.capabilities,
          isActive: body.isActive,
        });
        return jsonResponse(created, 201);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to create agent: ${message}`, 500);
      }
    }

    // Update configurable agent definition
    if (path.match(/^\/api\/agents\/[^/]+$/) && req.method === "PUT") {
      const rawId = path.split("/").pop()!;
      const id = decodePathId(rawId);
      if (id.startsWith("builtin:")) {
        return errorResponse(
          "Built-in agents cannot be updated directly. Create or edit a configurable override instead.",
          400,
        );
      }

      const body = await req.json();
      try {
        const updated = await updateConfiguredAgent(id, {
          name: body.name,
          displayName: body.displayName,
          description: body.description,
          systemPrompt: body.systemPrompt,
          defaultModel: body.defaultModel,
          tools: body.tools,
          orchestrationRoles: body.orchestrationRoles,
          capabilities: body.capabilities,
          isActive: body.isActive,
        });

        if (!updated) {
          return errorResponse("Agent definition not found", 404);
        }
        return jsonResponse(updated);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to update agent: ${message}`, 500);
      }
    }

    // Delete configurable agent definition
    if (path.match(/^\/api\/agents\/[^/]+$/) && req.method === "DELETE") {
      const rawId = path.split("/").pop()!;
      const id = decodePathId(rawId);
      if (id.startsWith("builtin:")) {
        return errorResponse("Built-in agents cannot be deleted", 400);
      }

      try {
        const deleted = await deleteConfiguredAgent(id);
        if (!deleted) {
          return errorResponse("Agent definition not found", 404);
        }
        return jsonResponse({ success: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to delete agent: ${message}`, 500);
      }
    }

    // Execute a task on a specific agent
    if (
      path.match(/^\/api\/agents\/[^/]+\/execute$/) &&
      req.method === "POST"
    ) {
      const parts = path.split("/");
      const agentName = parts[parts.length - 2];
      const body = await req.json();

      if (!body.task) {
        return errorResponse("Missing 'task' field", 400);
      }

      try {
        const result = await agentHost.executeAgent({
          agentType: agentName,
          prompt: body.task,
          context: body.context || {},
          orchestration: body.orchestration || "single",
          agents: body.agents,
          orchestrationConfig: body.orchestrationConfig,
        });
        return jsonResponse(result);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(
          `Agent execution failed: ${message}`,
          500,
        );
      }
    }

    // --- Workflow Routes ---

    // List all workflows
    if (path === "/api/workflows" && req.method === "GET") {
      try {
        const workflows = await listWorkflows();
        return jsonResponse(workflows);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to list workflows: ${message}`, 500);
      }
    }

    // Create a workflow
    if (path === "/api/workflows" && req.method === "POST") {
      const body = await req.json();
      try {
        const workflow = await createWorkflow(body);
        return jsonResponse(workflow, 201);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to create workflow: ${message}`, 500);
      }
    }

    // Update a workflow
    if (path.match(/^\/api\/workflows\/[^/]+$/) && req.method === "PUT") {
      const id = path.split("/").pop()!;
      const body = await req.json();
      try {
        const workflow = await updateWorkflow(id, body);
        return jsonResponse(workflow);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to update workflow: ${message}`, 500);
      }
    }

    // Delete a workflow
    if (path.match(/^\/api\/workflows\/[^/]+$/) && req.method === "DELETE") {
      const id = path.split("/").pop()!;
      try {
        await deleteWorkflow(id);
        return jsonResponse({ success: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to delete workflow: ${message}`, 500);
      }
    }

    // Get a workflow definition by ID
    if (path.match(/^\/api\/workflows\/[^/]+$/) && req.method === "GET") {
      const id = path.split("/").pop()!;
      try {
        const workflow = await getWorkflowDefinitionById(id);
        if (!workflow) return errorResponse("Workflow not found", 404);
        return jsonResponse(workflow);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to get workflow: ${message}`, 500);
      }
    }

    // Start a workflow execution
    if (
      path.match(/^\/api\/workflows\/[^/]+\/start$/) &&
      req.method === "POST"
    ) {
      const parts = path.split("/");
      const workflowId = parts[parts.length - 2];
      const body = await req.json();

      const authHeader = req.headers.get("Authorization");
      let userId: string | undefined;
      if (authHeader?.startsWith("Bearer ")) {
        const token = authHeader.slice(7);
        const user = await validateSession(token);
        if (user) userId = user.id;
      }

      try {
        const execution = await startWorkflowExecution(
          workflowId,
          body.input || {},
          userId,
        );
        return jsonResponse(execution);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(
          `Workflow start failed: ${message}`,
          500,
        );
      }
    }

    // Get workflow execution events timeline
    if (
      path.match(/^\/api\/workflows\/executions\/[^/]+\/events$/) &&
      req.method === "GET"
    ) {
      const parts = path.split("/");
      const executionId = parts[parts.length - 2];

      try {
        const events = await listWorkflowExecutionEvents(executionId);
        return jsonResponse({ events });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(
          `Failed to get execution events: ${message}`,
          500,
        );
      }
    }

    // Get workflow execution status
    if (
      path.match(/^\/api\/workflows\/executions\/[^/]+$/) &&
      req.method === "GET"
    ) {
      const executionId = path.split("/").pop()!;

      try {
        const status = await getWorkflowExecutionStatus(executionId);
        if (!status) {
          return errorResponse("Execution not found", 404);
        }
        return jsonResponse(status);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(
          `Failed to get execution status: ${message}`,
          500,
        );
      }
    }

    // Approve or reject a workflow approval request
    if (
      path.match(/^\/api\/workflows\/approvals\/[^/]+$/) &&
      req.method === "POST"
    ) {
      const approvalId = path.split("/").pop()!;
      const body = await req.json();

      if (typeof body.approved !== "boolean") {
        return errorResponse(
          "Missing 'approved' boolean field",
          400,
        );
      }

      const authHeader = req.headers.get("Authorization");
      let approverId: string | undefined;
      if (authHeader?.startsWith("Bearer ")) {
        const token = authHeader.slice(7);
        const user = await validateSession(token);
        if (user) approverId = user.id;
      }

      try {
        const result = await handleWorkflowApproval(
          approvalId,
          body.approved,
          approverId,
          body.comment,
        );
        return jsonResponse(result);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(
          `Workflow approval failed: ${message}`,
          500,
        );
      }
    }

    // --- System & Provider API Routes ---

    if (path === "/api/system/overview" && req.method === "GET") {
      try {
        const overview = await getSystemOverview();
        return jsonResponse(overview);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to load system overview: ${message}`, 500);
      }
    }

    if (path === "/api/system/providers" && req.method === "GET") {
      try {
        const providers = await getProvidersStatus();
        return jsonResponse(providers);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to load providers: ${message}`, 500);
      }
    }

    if (
      path.match(/^\/api\/system\/providers\/[^/]+$/) &&
      req.method === "PUT"
    ) {
      const provider = decodeURIComponent(path.split("/").pop()!);
      const body = await req.json();
      try {
        const updated = await updateProviderConfig(provider, body || {});
        return jsonResponse({ provider, config: updated });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to update provider config: ${message}`, 500);
      }
    }

    if (
      path.match(/^\/api\/system\/providers\/[^/]+\/test$/) &&
      req.method === "POST"
    ) {
      const parts = path.split("/");
      const provider = decodeURIComponent(parts[parts.length - 2]);
      const body = await req.json().catch(() => ({}));
      try {
        const result = await testProviderConnection(provider, body || {});
        return jsonResponse(result);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Provider connectivity test failed: ${message}`, 500);
      }
    }

    if (path === "/api/system/model-defaults" && req.method === "GET") {
      try {
        const defaults = await getModelDefaults();
        return jsonResponse(defaults);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to load model defaults: ${message}`, 500);
      }
    }

    if (path === "/api/system/model-defaults" && req.method === "PUT") {
      const body = await req.json();
      try {
        const updated = await setModelDefaults(body || {});
        return jsonResponse(updated);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to update model defaults: ${message}`, 500);
      }
    }

    if (path === "/api/system/data" && req.method === "GET") {
      try {
        const stats = await getDataStats();
        return jsonResponse(stats);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to load data stats: ${message}`, 500);
      }
    }

    if (path === "/api/system/tools/catalog" && req.method === "GET") {
      return jsonResponse({ tools: getToolsCatalog() });
    }

    if (path === "/api/system/tools/policy" && req.method === "GET") {
      try {
        const policy = await getToolsPolicy();
        return jsonResponse({ policy });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to load tool policy: ${message}`, 500);
      }
    }

    if (path === "/api/system/tools/policy" && req.method === "PUT") {
      const body = await req.json();
      try {
        const policy = await setToolsPolicy(body || {});
        return jsonResponse({ policy });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to update tool policy: ${message}`, 500);
      }
    }

    if (path === "/api/system/tools/usage" && req.method === "GET") {
      try {
        const usage = await getToolsUsage();
        return jsonResponse({ usage });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to load tool usage: ${message}`, 500);
      }
    }

    // --- Compatibility Routes ---

    // Legacy RLM route used by existing system popup
    if (path === "/api/system/rlm" && req.method === "GET") {
      try {
        const data = await getDataStats();
        return jsonResponse({
          status: data.components.rlm ? "active" : "disabled",
          backend: data.connectivity.postgres.ok ? "postgres" : "none",
          memoryCount: data.memory.total,
          vectorDimensions: data.vectorStore.dimensions,
        });
      } catch (e) {
        return errorResponse(String(e));
      }
    }

    // Legacy agents system route used by existing system popup
    if (path === "/api/system/agents" && req.method === "GET") {
      try {
        const registry = AgentRegistry.getInstance();
        return jsonResponse({
          count: registry.list().length,
          agents: registry.list().map((a) => ({
            name: a.name,
            description: a.description,
            status: "active",
          })),
        });
      } catch (e) {
        return errorResponse(String(e));
      }
    }

    // Legacy LoopLM route used by existing system popup
    if (path === "/api/system/looplm" && req.method === "GET") {
      try {
        const overview = await getSystemOverview();
        const loop = overview.services.find((s) => s.id === "looplm");
        return jsonResponse({
          status: loop?.status === "healthy" ? "active" : "down",
          details: loop?.details || "Unavailable",
        });
      } catch {
        return jsonResponse({ status: "down", details: "Unavailable" });
      }
    }

    // Legacy providers route used by older UI (key/value)
    if (path === "/api/providers" && req.method === "GET") {
      try {
        const providers = await getProvidersStatus();
        const compat = Object.fromEntries(
          providers.providers.map((p) => [p.id, p.configured ? "configured" : "missing"]),
        );
        return jsonResponse(compat);
      } catch (e) {
        return errorResponse(String(e));
      }
    }

    // Legacy data stats route used by older UI
    if (path === "/api/data/stats" && req.method === "GET") {
      try {
        const stats = await getDataStats();
        return jsonResponse({
          vectors: stats.vectorStore.vectors,
          documents: stats.memory.ragSources,
          dbSize: stats.database.sizeHuman,
        });
      } catch (e) {
        return errorResponse(String(e));
      }
    }

    // Lightweight tools endpoint for frontend menus
    if (path === "/api/tools" && req.method === "GET") {
      try {
        const modelIdRaw = (url.searchParams.get("model") || "").trim();
        const normalizedModelId = modelIdRaw.startsWith("compatible/")
          ? modelIdRaw.slice("compatible/".length)
          : modelIdRaw;

        const [catalog, policy] = await Promise.all([
          Promise.resolve(getToolsCatalog()),
          getToolsPolicy(),
        ]);

        let modelCapabilities: ReturnType<typeof getModelCapabilities> | null = null;
        if (normalizedModelId) {
          modelCapabilities = getModelCapabilities(normalizedModelId);
        }

        const { isToolSupportedForModel } = await import("./services/tools.ts");
        const tools = catalog
          .map((tool) => {
            const enabled = policy[tool.id] !== false;
            const supportedForModel = !modelCapabilities
              ? true
              : isToolSupportedForModel(tool.id, modelCapabilities);
            return {
              ...tool,
              enabled,
              supportedForModel,
            };
          })
          .filter((tool) => !normalizedModelId || tool.supportedForModel);

        return jsonResponse({
          tools,
          policy,
          modelCapabilities,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to load tools: ${message}`, 500);
      }
    }

    // --- TTS Routes ---

    // Get TTS configuration info
    if (path === "/api/tts/info" && req.method === "GET") {
      const blocked = await ensureModalityEnabled("tts");
      if (blocked) return blocked;
      return jsonResponse(getTTSInfo());
    }

    // Generate speech from text
    if (path === "/api/tts" && req.method === "POST") {
      const blocked = await ensureModalityEnabled("tts");
      if (blocked) return blocked;
      const body = await req.json();

      if (!body.input) {
        return errorResponse("Missing 'input' field", 400);
      }

      try {
        // Check if streaming is requested
        if (body.stream === true) {
          const stream = await generateSpeechStream({
            input: body.input,
            voice: body.voice,
            format: body.format,
            speed: body.speed,
            instructions: body.instructions,
          });

          const format = body.format || "mp3";
          const contentTypes: Record<string, string> = {
            mp3: "audio/mpeg",
            opus: "audio/opus",
            aac: "audio/aac",
            flac: "audio/flac",
            wav: "audio/wav",
            pcm: "audio/pcm",
          };

          return new Response(stream, {
            headers: {
              ...corsHeaders,
              "Content-Type": contentTypes[format] ||
                "audio/mpeg",
              "Transfer-Encoding": "chunked",
            },
          });
        }

        // Non-streaming response
        const result = await generateSpeech({
          input: body.input,
          model: body.model,
          voice: body.voice,
          format: body.format,
          speed: body.speed,
          instructions: body.instructions,
        });

        return new Response(result.audio, {
          headers: {
            ...corsHeaders,
            "Content-Type": result.contentType,
            "X-TTS-Model": result.model,
          },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`TTS failed: ${message}`, 500);
      }
    }

    // --- Video Generation Routes (Sora) ---

    // Get video generation info
    if (path === "/api/video/info" && req.method === "GET") {
      const blocked = await ensureModalityEnabled("video");
      if (blocked) return blocked;
      return jsonResponse(getVideoInfo());
    }

    // Create a new video generation job
    if (path === "/api/video" && req.method === "POST") {
      const blocked = await ensureModalityEnabled("video");
      if (blocked) return blocked;
      const body = await req.json();

      if (!body.prompt) {
        return errorResponse("Missing 'prompt' field", 400);
      }

      try {
        const job = await createVideo({
          prompt: body.prompt,
          model: body.model,
          seconds: body.seconds,
          size: body.size,
        });

        return jsonResponse(job);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(
          `Video generation failed: ${message}`,
          500,
        );
      }
    }

    // Get video job status
    if (path.match(/^\/api\/video\/[^/]+$/) && req.method === "GET") {
      const blocked = await ensureModalityEnabled("video");
      if (blocked) return blocked;
      const videoId = path.split("/").pop()!;

      try {
        const job = await getVideoStatus(videoId);
        return jsonResponse(job);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(
          `Failed to get video status: ${message}`,
          500,
        );
      }
    }

    // Download video content
    if (
      path.match(/^\/api\/video\/[^/]+\/content$/) && req.method === "GET"
    ) {
      const blocked = await ensureModalityEnabled("video");
      if (blocked) return blocked;
      const parts = path.split("/");
      const videoId = parts[parts.length - 2];

      try {
        const videoBuffer = await downloadVideoContent(videoId);

        return new Response(videoBuffer, {
          headers: {
            ...corsHeaders,
            "Content-Type": "video/mp4",
            "Content-Disposition": `attachment; filename="${videoId}.mp4"`,
          },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(
          `Failed to download video: ${message}`,
          500,
        );
      }
    }

    // List all videos
    if (path === "/api/videos" && req.method === "GET") {
      const blocked = await ensureModalityEnabled("video");
      if (blocked) return blocked;
      try {
        const videos = await listVideos();
        return jsonResponse({ data: videos });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return errorResponse(`Failed to list videos: ${message}`, 500);
      }
    }

    if (path === "/api/docs") {
      return new Response(
        `
              <!DOCTYPE html>
              <html lang="en">
              <head>
                <meta charset="utf-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1" />
                <title>Deno CAP API</title>
                <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui.css" />
              </head>
              <body>
                <div id="swagger-ui"></div>
                <script src="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-bundle.js" crossorigin></script>
                <script>
                  window.onload = () => {
                    window.ui = SwaggerUIBundle({
                      url: '/openapi.json',
                      dom_id: '#swagger-ui',
                    });
                  };
                </script>
              </body>
              </html>
            `,
        { headers: { "Content-Type": "text/html" } },
      );
    }

    if (path === "/openapi.json") {
      const possiblePaths = [
        "./Backend/docs/openapi.json", // Run from root
        "./docs/openapi.json", // Run from Backend/
      ];

      for (const p of possiblePaths) {
        try {
          const content = await Deno.readTextFile(p);
          return new Response(content, {
            headers: { "Content-Type": "application/json" },
          });
        } catch {
          continue;
        }
      }
      return new Response("Not found", { status: 404 });
    }

    // --- Static Files (Production Fallback) ---
    if (!path.startsWith("/api")) {
      if (path.includes(".")) {
        return serveDir(req, {
          fsRoot: "./static",
          urlRoot: "",
          enableCors: true,
        });
      } else {
        try {
          const indexHtml = await Deno.readTextFile(
            "./static/index.html",
          );
          return new Response(indexHtml, {
            headers: { "Content-Type": "text/html" },
          });
        } catch {
          return new Response("Frontend not built", { status: 404 });
        }
      }
    }

    return errorResponse("Not Found", 404);
  } catch (e: unknown) {
    console.error("Server Error:", e);
    const message = e instanceof Error ? e.message : String(e);
    return errorResponse(message, 500);
  }
});
