
import { UnifiedChatRequest } from "../../types.ts";
import { requireEnv } from "../../utils/security.ts";

export async function chatCompletionStream(req: UnifiedChatRequest): Promise<Response> {
  const apiKey = requireEnv("GEMINI_API_KEY"); // Or GOOGLE_API_KEY
  const baseURL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

  const response = await fetch(baseURL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: req.model, // e.g., "gemini-2.0-flash"
      messages: req.messages,
      stream: true,
      tools: req.tools,
      tool_choice: req.tool_choice
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    console.error(`Gemini Error (${response.status}): ${text}`);
    throw new Error(`Gemini responded with ${response.status}: ${text}`);
  }

  return response;
}
