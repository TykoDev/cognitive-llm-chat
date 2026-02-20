
import { UnifiedChatRequest } from "../../types.ts";
import { requireEnv } from "../../utils/security.ts";

export async function chatCompletionStream(req: UnifiedChatRequest): Promise<Response> {
  const apiKey = requireEnv("ANTHROPIC_API_KEY");
  const baseURL = "https://api.anthropic.com/v1/messages";

  // 1. Extract System Message
  let system = "";
  const conversationMessages: Record<string, unknown>[] = [];

  for (const m of req.messages) {
    if (m.role === 'system') {
      system += (m.content || "") + "\n";
    } else if (m.role === 'tool') {
      conversationMessages.push({
        role: 'user',
        content: [{
          type: 'tool_result',
          tool_use_id: m.tool_call_id,
          content: m.content
        }]
      });
    } else if (m.role === 'assistant' && m.tool_calls) {
      const content = [];
      if (m.content) {
        content.push({ type: 'text', text: m.content });
      }
      for (const tc of m.tool_calls) {
        content.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.function.name,
          input: JSON.parse(tc.function.arguments || "{}")
        });
      }
      conversationMessages.push({
        role: 'assistant',
        content: content
      });
    } else {
      conversationMessages.push({
        role: m.role,
        content: m.content
      });
    }
  }

  // 2. Map Tools
  let tools: Record<string, unknown>[] | undefined;
  if (req.tools && req.tools.length > 0) {
    tools = req.tools.map(t => ({
      name: t.function.name,
      description: t.function.description,
      input_schema: t.function.parameters
    }));
  }

  const body: Record<string, unknown> = {
    model: req.model,
    messages: conversationMessages,
    stream: true,
    max_tokens: 4096,
  };

  if (system) {
    body.system = system.trim();
  }
  if (tools) {
    body.tools = tools;
  }

  // 3. Headers
  const headers: Record<string, string> = {
    "x-api-key": apiKey,
    "anthropic-version": "2023-06-01",
    "content-type": "application/json"
  };

  // Inject Computer Use beta header if relevant
  if (req.model.includes("sonnet") || tools?.some(t => t.name === "computer")) {
      headers["anthropic-beta"] = "computer-use-2024-10-22";
  }

  const response = await fetch(baseURL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text();
    console.error(`Anthropic Error (${response.status}): ${text}`);
    throw new Error(`Anthropic responded with ${response.status}: ${text}`);
  }

  return response;
}
