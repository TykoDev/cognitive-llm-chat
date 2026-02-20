
import { UnifiedChatRequest } from "../../types.ts";
import { requireEnv } from "../../utils/security.ts";

interface ResponsesApiBody {
    model: string;
    input: Record<string, unknown>[];
    stream: boolean;
    tools?: Record<string, unknown>[];
}

export async function openaiResponsesStream(req: UnifiedChatRequest): Promise<Response> {
  const apiKey = requireEnv("OPENAI_API_KEY");
  const baseURL = "https://api.openai.com/v1/responses";
  
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${apiKey}`,
  };

  // Map messages to input items
  // The Responses API expects 'input' to be an array of items or a string.
  // We'll pass the conversation history as the input array.
  const input = req.messages.map(m => ({
    role: m.role,
    content: m.content,
  }));

  const body: ResponsesApiBody = {
    model: req.model,
    input: input,
    stream: true,
  };

  // Add tools if present
  if (req.tools && req.tools.length > 0) {
      body.tools = req.tools.map(t => ({
          type: "function",
          function: t.function
      }));
  }

  const response = await fetch(baseURL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`OpenAI Responses API Error: ${response.status} ${response.statusText} - ${text}`);
  }

  return response;
}
