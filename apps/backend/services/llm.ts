import { ChatMessage, ToolCall, UnifiedChatRequest, UnifiedChunk } from "../types.ts";
import * as openai from "./providers/openai.ts";
import * as openai_responses from "./providers/openai_responses.ts";
import * as anthropic from "./providers/anthropic.ts";
import * as gemini from "./providers/gemini.ts";
import * as openai_compatible from "./providers/openai_compatible.ts";
import { createNormalizationStream } from "../utils/stream.ts";
import { executeToolCall, getToolDefinitions, type ToolContext } from "./tools.ts";
import { saveThread } from "./db.ts";
import { getCorsHeaders, getEnv } from "../utils/security.ts";
import { getRLMService } from "./rlm/service.ts";
import { resolveMemoryUserId } from "./user_identity.ts";

const MAX_TURNS = 5;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function asUuidOrUndefined(value?: string): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return UUID_PATTERN.test(trimmed) ? trimmed : undefined;
}

// Helper to check if model is an image generation model
function isImageGenerationModel(model: string): boolean {
  const lowerId = model.toLowerCase();
  return lowerId.includes("gpt-image") ||
    lowerId.includes("dall-e") ||
    lowerId.includes("image-1");
}

export function getLLMConfig() {
  return {
    openai: getEnv("OPENAI_API_KEY") ? "configured" : "missing",
    anthropic: getEnv("ANTHROPIC_API_KEY") ? "configured" : "missing",
    gemini: getEnv("GEMINI_API_KEY") ? "configured" : "missing",
  };
}

function extractTextContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";

  return content
    .map((part) => {
      if (!part || typeof part !== "object") return "";
      const text = (part as Record<string, unknown>).text;
      return typeof text === "string" ? text : "";
    })
    .join("");
}

function extractDeltaText(delta: unknown): string {
  if (!delta || typeof delta !== "object") return "";
  return extractTextContent((delta as Record<string, unknown>).content);
}

function extractDeltaReasoning(delta: unknown): string {
  if (!delta || typeof delta !== "object") return "";
  const value = (delta as Record<string, unknown>).reasoning_content;
  if (typeof value === "string") return value;
  return extractTextContent(value);
}

function consumeSsePayloads(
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

function getLastUserMessageText(messages: ChatMessage[]): string {
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  if (!lastUser) return "";
  return extractTextContent(lastUser.content).trim();
}

async function persistConversationMemory(
  req: UnifiedChatRequest,
  threadId: string,
  assistantText: string,
  rlmUserId?: string,
): Promise<void> {
  if (!rlmUserId || !assistantText.trim()) return;

  const userText = getLastUserMessageText(req.messages);
  const payload = userText ? `User: ${userText}\nAssistant: ${assistantText}` : assistantText;

  try {
    const rlm = getRLMService();
    await rlm.storeMemory(
      payload.slice(0, 8000),
      rlmUserId,
      {
        memoryType: "contextual",
        importance: 0.4,
        sourceThreadId: undefined,
        metadata: {
          source: "chat_auto_store",
          model: req.model,
          threadId,
        },
      },
    );
  } catch (error) {
    console.warn("[RLM] Auto-store failed:", error);
  }
}

export async function handleLLMRequest(req: UnifiedChatRequest): Promise<Response> {
  const model = req.model.toLowerCase();
  const threadId = req.threadId || crypto.randomUUID();

  // Check for image generation models first
  if (isImageGenerationModel(model)) {
    return await handleImageGeneration(req, threadId);
  }

  let providerType: "openai" | "anthropic" | "gemini" | "openai-responses" = "openai-responses";

  // Determine Provider
  if (model.includes("claude")) {
    providerType = "anthropic";
  } else if (model.includes("gemini")) {
    providerType = "gemini";
  } else if (model.startsWith("local/") || model.startsWith("compatible/")) {
    providerType = "openai";
  } else {
    providerType = "openai";
  }

  let rlmUserId: string | null = null;

  // RLM Memory Augmentation: inject relevant memories into context
  if (req.userId && getEnv("DATABASE_URL")) {
    try {
      rlmUserId = await resolveMemoryUserId(req.userId);
      const rlm = getRLMService();
      req.messages = await rlm.augmentMessages(req.messages, rlmUserId, req.threadId || undefined);
    } catch (error) {
      console.warn("[RLM] Memory augmentation failed, proceeding without:", error);
    }
  }

  // Hydrate Tools if they are strings (names)
  if (req.tools && req.tools.length > 0) {
    if (typeof req.tools[0] === "string") {
      req.tools = getToolDefinitions(req.tools as unknown as string[]);
    }
  }

  // If no tools are requested, use the efficient simple pipeline
  if (!req.tools || req.tools.length === 0) {
    return await executeStandardStream(req, providerType, threadId, rlmUserId);
  }

  // If tools are requested, use the Agentic Orchestrator
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();

  // Start background orchestration
  orchestrateAgentLoop(req, providerType, writer, threadId, req.userId ?? undefined, rlmUserId)
    .catch(
      (err) => {
        console.error("Agent Orchestration Error:", err);
        const encoder = new TextEncoder();
        const errorJson = JSON.stringify({ error: err.message });
        writer.write(encoder.encode(`data: ${errorJson}\n\n`));
        writer.close();
      },
    );

  return new Response(readable, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "X-Thread-ID": threadId,
      ...getCorsHeaders(),
    },
  });
}

async function executeStandardStream(
  req: UnifiedChatRequest,
  providerType: "openai" | "anthropic" | "gemini" | "openai-responses",
  threadId: string,
  rlmUserId: string | null,
): Promise<Response> {
  let providerResponse: Response;
  try {
    providerResponse = await callProvider(req, providerType);

    let accumulatedResponse = "";
    let accumulatedReasoning = "";
    let tapBuffer = "";
    const tapDecoder = new TextDecoder();

    // Create a tap stream to accumulate response for DB/RLM persistence.
    const dbTapStream = new TransformStream({
      transform(chunk, controller) {
        tapBuffer += tapDecoder.decode(chunk, { stream: true });
        const consumed = consumeSsePayloads(tapBuffer);
        tapBuffer = consumed.remainder;

        for (const payload of consumed.payloads) {
          if (payload === "[DONE]") continue;
          try {
            const data = JSON.parse(payload);
            const delta = data.choices?.[0]?.delta;
            const contentDelta = extractDeltaText(delta);
            const reasoningDelta = extractDeltaReasoning(delta);

            if (contentDelta) accumulatedResponse += contentDelta;
            if (reasoningDelta) accumulatedReasoning += reasoningDelta;
          } catch {
            // Ignore parse errors in passthrough.
          }
        }

        controller.enqueue(chunk);
      },
      async flush() {
        const remaining = consumeSsePayloads(tapBuffer, true);
        for (const payload of remaining.payloads) {
          if (payload === "[DONE]") continue;
          try {
            const data = JSON.parse(payload);
            const delta = data.choices?.[0]?.delta;
            const contentDelta = extractDeltaText(delta);
            const reasoningDelta = extractDeltaReasoning(delta);
            if (contentDelta) accumulatedResponse += contentDelta;
            if (reasoningDelta) accumulatedReasoning += reasoningDelta;
          } catch {
            // Ignore parse errors in passthrough.
          }
        }

        const assistantResponse = accumulatedResponse.trim().length > 0
          ? accumulatedResponse
          : accumulatedReasoning;

        if (!assistantResponse.trim()) return;

        try {
          const messages = [...req.messages, { role: "assistant", content: assistantResponse }];
          await saveThread(
            threadId,
            messages,
            req.model,
            asUuidOrUndefined(req.userId ?? undefined),
          );
        } catch (err) {
          console.error("Failed to save thread history:", err);
        }

        await persistConversationMemory(req, threadId, assistantResponse, rlmUserId || undefined);
      },
    });

    const stream = providerResponse.body
      ?.pipeThrough(new TextDecoderStream())
      .pipeThrough(createNormalizationStream(providerType))
      .pipeThrough(new TextEncoderStream())
      .pipeThrough(dbTapStream);

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Thread-ID": threadId,
        ...getCorsHeaders(),
      },
    });
  } catch (error: unknown) {
    console.error("Standard Stream Failed:", error);
    const message = error instanceof Error ? error.message : String(error);
    return new Response(JSON.stringify({ error: message }), { status: 500 });
  }
}

function handleImageGeneration(req: UnifiedChatRequest, threadId: string): Response {
  const apiKey = getEnv("OPENAI_API_KEY");
  if (!apiKey) {
    return new Response(JSON.stringify({ error: "OpenAI API key not configured" }), {
      status: 500,
      headers: { "Content-Type": "application/json", ...getCorsHeaders() },
    });
  }

  // Extract the prompt from the last user message
  const lastUserMessage = [...req.messages].reverse().find((m) => m.role === "user");
  if (!lastUserMessage || !lastUserMessage.content) {
    return new Response(JSON.stringify({ error: "No prompt provided for image generation" }), {
      status: 400,
      headers: { "Content-Type": "application/json", ...getCorsHeaders() },
    });
  }

  const prompt = typeof lastUserMessage.content === "string"
    ? lastUserMessage.content
    : lastUserMessage.content.find((c: { type: string; text?: string }) => c.type === "text")
      ?.text || "";

  // Create SSE stream for progress updates
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();

  // Background task to generate image
  (async () => {
    try {
      // Send status update
      await writer.write(encoder.encode(`data: ${
        JSON.stringify({
          type: "status",
          status: "Generating image...",
        })
      }\n\n`));

      // Determine model name for API
      let apiModel = "gpt-image-1"; // Default
      if (req.model.toLowerCase().includes("mini")) {
        apiModel = "gpt-image-1";
      }

      // Call OpenAI Images API
      const response = await fetch("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: apiModel,
          prompt: prompt,
          n: 1,
          size: "1024x1024",
          quality: "auto",
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error("Image Generation API Error:", errorText);
        await writer.write(encoder.encode(`data: ${
          JSON.stringify({
            choices: [{
              delta: {
                content: `Image generation failed: ${response.status} ${response.statusText}`,
              },
            }],
          })
        }\n\n`));
        await writer.write(encoder.encode("data: [DONE]\n\n"));
        await writer.close();
        return;
      }

      const result = await response.json();

      // Extract image URL or base64
      const imageData = result.data?.[0];
      if (!imageData) {
        await writer.write(encoder.encode(`data: ${
          JSON.stringify({
            choices: [{ delta: { content: "No image was generated" } }],
          })
        }\n\n`));
        await writer.write(encoder.encode("data: [DONE]\n\n"));
        await writer.close();
        return;
      }

      // Handle both URL and base64 responses
      let imageUrl = imageData.url;
      if (!imageUrl && imageData.b64_json) {
        imageUrl = `data:image/png;base64,${imageData.b64_json}`;
      }

      if (imageUrl) {
        // Calculate approximate token cost for image generation
        // gpt-image-1: ~$0.011 per image at 1024x1024, estimated ~275 "tokens" equivalent
        const estimatedTokens = 275;

        // Send the image URL in a special message for the frontend to render
        // No extra text - frontend will handle display
        await writer.write(encoder.encode(`data: ${
          JSON.stringify({
            type: "image_generated",
            imageUrl: imageUrl,
            prompt: prompt,
            model: apiModel,
            tokens: estimatedTokens,
          })
        }\n\n`));
      }

      // NOTE: We don't save image data to KV storage because base64 images exceed the 64KB limit.
      // Images are stored in browser session storage and only persisted if user chooses to save.

      await writer.write(encoder.encode("data: [DONE]\n\n"));
    } catch (error: unknown) {
      console.error("Image Generation Error:", error);
      const message = error instanceof Error ? error.message : String(error);
      await writer.write(encoder.encode(`data: ${
        JSON.stringify({
          choices: [{ delta: { content: `Error: ${message}` } }],
        })
      }\n\n`));
      await writer.write(encoder.encode("data: [DONE]\n\n"));
    } finally {
      try {
        await writer.close();
      } catch { /* ignore */ }
    }
  })();

  return new Response(readable, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "X-Thread-ID": threadId,
      ...getCorsHeaders(),
    },
  });
}

async function callProvider(req: UnifiedChatRequest, providerType: string): Promise<Response> {
  if (providerType === "anthropic") return await anthropic.chatCompletionStream(req);
  if (providerType === "gemini") return await gemini.chatCompletionStream(req);
  if (providerType === "openai-responses") return await openai_responses.openaiResponsesStream(req);
  if (req.model.startsWith("local/") || req.model.startsWith("compatible/")) {
    return await openai_compatible.chatCompletionStream(req);
  }
  return await openai.chatCompletionStream(req);
}

async function orchestrateAgentLoop(
  initialReq: UnifiedChatRequest,
  providerType: "openai" | "anthropic" | "gemini" | "openai-responses",
  clientWriter: WritableStreamDefaultWriter,
  threadId: string,
  userId?: string,
  rlmUserId?: string | null,
) {
  const encoder = new TextEncoder();
  const messages = [...initialReq.messages];
  let turnCount = 0;
  const toolUsage: string[] = [];

  // Helper for safe writing
  const safeWrite = async (data: string) => {
    try {
      await clientWriter.write(encoder.encode(data));
    } catch (e) {
      console.warn("Client disconnected during write:", e);
      throw e; // Stop processing if client is gone
    }
  };

  try {
    while (turnCount < MAX_TURNS) {
      turnCount++;
      const currentReq = { ...initialReq, messages };

      // 1. Call Provider
      let providerResponse: Response;
      try {
        providerResponse = await callProvider(currentReq, providerType);
      } catch (e: unknown) {
        const errorMessage = e instanceof Error ? e.message : String(e);
        const errorPayload = JSON.stringify({ error: `Provider Error: ${errorMessage}` });
        await safeWrite(`data: ${errorPayload}\n\n`);
        break;
      }

      if (!providerResponse.body) throw new Error("No response body from provider");

      // 2. Normalize Stream
      const reader = providerResponse.body
        .pipeThrough(new TextDecoderStream())
        .pipeThrough(createNormalizationStream(providerType))
        .getReader();

      let accumulatedText = "";
      let accumulatedReasoning = "";
      let streamBuffer = "";
      // Track tool calls by index to handle parallel streaming
      const pendingToolCalls = new Map<number, ToolCall>();

      // 3. Read Stream
      while (true) {
        let done, value;
        try {
          const result = await reader.read();
          done = result.done;
          value = result.value;
        } catch (e) {
          console.error("[Agent Loop] Stream Read Error:", e);
          break;
        }

        if (done) break;

        streamBuffer += value;
        const consumed = consumeSsePayloads(streamBuffer);
        streamBuffer = consumed.remainder;

        for (const jsonStr of consumed.payloads) {
          if (jsonStr === "[DONE]") continue;

          let chunk: UnifiedChunk;
          try {
            chunk = JSON.parse(jsonStr);
          } catch (e) {
            console.error("Error parsing JSON chunk:", e);
            continue;
          }

          if (!chunk.choices || chunk.choices.length === 0) continue;

          const delta = chunk.choices[0].delta;

          // Handle Text Content
          const contentDelta = extractDeltaText(delta);
          if (contentDelta) {
            accumulatedText += contentDelta;
          }

          const reasoningDelta = extractDeltaReasoning(delta);
          if (reasoningDelta) {
            accumulatedReasoning += reasoningDelta;
          }

          if (contentDelta || reasoningDelta) {
            // Write to client - if this fails, safeWrite throws and we exit the loop (via outer catch)
            await safeWrite(`data: ${JSON.stringify(chunk)}\n\n`);
          }

          // Handle Tool Calls (Parallel Support)
          if (delta.tool_calls) {
            for (const tc of delta.tool_calls) {
              const index = tc.index || 0;

              if (!pendingToolCalls.has(index)) {
                pendingToolCalls.set(index, {
                  id: tc.id || `call_${crypto.randomUUID()}`,
                  type: "function",
                  function: {
                    name: "", // Initialize empty, let the update logic handle it
                    arguments: "",
                  },
                });
              }

              const current = pendingToolCalls.get(index)!;
              if (tc.id) current.id = tc.id;
              if (tc.function?.name) current.function.name += tc.function.name;
              if (tc.function?.arguments) current.function.arguments += tc.function.arguments;
            }
          }
        }
      }

      const remaining = consumeSsePayloads(streamBuffer, true);
      for (const jsonStr of remaining.payloads) {
        if (jsonStr === "[DONE]") continue;
        let chunk: UnifiedChunk;
        try {
          chunk = JSON.parse(jsonStr);
        } catch {
          continue;
        }
        if (!chunk.choices || chunk.choices.length === 0) continue;

        const delta = chunk.choices[0].delta;
        const contentDelta = extractDeltaText(delta);
        const reasoningDelta = extractDeltaReasoning(delta);

        if (contentDelta) accumulatedText += contentDelta;
        if (reasoningDelta) accumulatedReasoning += reasoningDelta;

        if (contentDelta || reasoningDelta) {
          await safeWrite(`data: ${JSON.stringify(chunk)}\n\n`);
        }
      }

      // Convert Map to Array
      const accumulatedToolCalls = Array.from(pendingToolCalls.values());

      // 4. Analyze Results
      const hasToolCalls = accumulatedToolCalls.length > 0;

      // Append Assistant Message to History
      const assistantText = accumulatedText || accumulatedReasoning;
      const assistantMsg: ChatMessage = {
        role: "assistant",
        content: assistantText || null,
      };

      if (hasToolCalls) {
        assistantMsg.tool_calls = accumulatedToolCalls;
        messages.push(assistantMsg);

        // 5. Execute Tools
        for (const toolCall of accumulatedToolCalls) {
          // Notify client of tool execution
          const toolName = toolCall.function.name;
          if (!toolUsage.includes(toolName)) toolUsage.push(toolName);

          const statusMsg = toolName === "web_search"
            ? "Searching the web..."
            : toolName === "calculator"
            ? "Calculating..."
            : toolName === "get_current_weather"
            ? "Checking weather..."
            : `Using tool: ${toolName}...`;

          await safeWrite(`data: ${JSON.stringify({ type: "status", status: statusMsg })}\n\n`);

          // Build tool context for scoped operations (RAG, etc.)
          const toolContext: ToolContext = {
            userId: userId,
            threadId: threadId,
          };

          const result = await executeToolCall(toolCall, toolContext);

          let parsedResult = result;
          try {
            // Try to parse it as JSON so we can embed it as an object
            // This avoids double-stringification issues and makes the payload cleaner
            parsedResult = JSON.parse(result);
          } catch {
            // If not JSON, keep as string
          }

          // Send tool result to client
          // Ensure parsedResult is safe for JSON.stringify
          const payload = { type: "tool_result", tool: toolName, result: parsedResult };
          const jsonPayload = JSON.stringify(payload);
          // Double check for control characters in the final JSON string

          const safeJsonPayload = jsonPayload.replace(
            // deno-lint-ignore no-control-regex
            /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g,
            "",
          );

          await safeWrite(`data: ${safeJsonPayload}\n\n`);

          messages.push({
            role: "tool",
            tool_call_id: toolCall.id,
            name: toolCall.function.name,
            content: typeof result === "string" ? result : JSON.stringify(result),
          });
        }

        // Loop continues to next turn
      } else {
        // No tools called. We are done.
        if (assistantText) {
          messages.push(assistantMsg);
        }
        // Save complete history to DB
        try {
          await saveThread(
            threadId,
            messages,
            initialReq.model,
            asUuidOrUndefined(initialReq.userId ?? undefined),
            toolUsage,
          );
        } catch (err) {
          console.error("Failed to save thread history (Agent Loop):", err);
        }

        await persistConversationMemory(
          initialReq,
          threadId,
          assistantText,
          rlmUserId || undefined,
        );

        await safeWrite("data: [DONE]\n\n");
        break;
      }
    }
  } catch (error: unknown) {
    console.error("Orchestration Loop Error:", error);
    try {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const errorJson = JSON.stringify({ error: errorMessage });
      await clientWriter.write(encoder.encode(`data: ${errorJson}\n\n`));
    } catch (_e) {
      // Ignore write error on close
    }
  } finally {
    try {
      await clientWriter.close();
    } catch (_e) {
      // Ignore close errors
    }
  }
}
