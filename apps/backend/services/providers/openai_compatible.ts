import { UnifiedChatRequest } from "../../types.ts";
import { getEnv } from "../../utils/security.ts";
import {
  getSystemSetting,
  SYSTEM_SETTING_KEYS,
} from "../system_settings.ts";

function buildChatEndpoint(baseURL: string): string {
  const normalizedBase = baseURL.replace(/\/+$/, "");

  if (normalizedBase.endsWith("/chat/completions")) {
    return normalizedBase;
  }

  if (normalizedBase.endsWith("/v1")) {
    return `${normalizedBase}/chat/completions`;
  }

  if (!normalizedBase.includes("/v1")) {
    return `${normalizedBase}/v1/chat/completions`;
  }

  return `${normalizedBase}/chat/completions`;
}

async function resolveCompatibleConfig(): Promise<{ baseUrl: string; apiKey: string }> {
  const envBaseUrl = getEnv("OPENAI_COMPATIBLE_BASE_URL") || "http://localhost:11434";
  const envApiKey = getEnv("OPENAI_COMPATIBLE_API_KEY") || "";

  try {
    const compat = await getSystemSetting<Record<string, unknown>>(
      `${SYSTEM_SETTING_KEYS.providerPrefix}openai-compatible`,
      {},
    );
    const local = await getSystemSetting<Record<string, unknown>>(
      `${SYSTEM_SETTING_KEYS.providerPrefix}local`,
      {},
    );

    const compatBase = compat && typeof compat.baseUrl === "string" ? compat.baseUrl : "";
    const localBase = local && typeof local.baseUrl === "string" ? local.baseUrl : "";

    const compatKey = compat && typeof compat.apiKey === "string" ? compat.apiKey : "";
    const localKey = local && typeof local.apiKey === "string" ? local.apiKey : "";

    return {
      baseUrl: compatBase || localBase || envBaseUrl,
      apiKey: compatKey || localKey || envApiKey || "ollama",
    };
  } catch {
    return {
      baseUrl: envBaseUrl,
      apiKey: envApiKey || "ollama",
    };
  }
}

export async function chatCompletionStream(req: UnifiedChatRequest): Promise<Response> {
  const config = await resolveCompatibleConfig();
  const endpoint = buildChatEndpoint(config.baseUrl);

  let modelID = req.model;
  if (modelID.startsWith("local/")) modelID = modelID.slice(6);
  if (modelID.startsWith("compatible/")) modelID = modelID.slice(11);

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: modelID,
      messages: req.messages,
      stream: true,
      tools: req.tools,
      tool_choice: req.tool_choice,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    console.error(`OpenAI Compatible Provider Error (${response.status}): ${text}`);
    throw new Error(`Provider responded with ${response.status}: ${text}`);
  }

  return response;
}
