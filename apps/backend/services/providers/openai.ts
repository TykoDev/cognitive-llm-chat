
import { UnifiedChatRequest } from "../../types.ts";
import { requireEnv, getEnv } from "../../utils/security.ts";

// Models that support audio OUTPUT in Chat Completions API with modalities: ["text", "audio"]
// Per OpenAI API docs (https://platform.openai.com/docs/guides/audio)
// 
// IMPORTANT: Only gpt-4o-audio-preview works with modalities: ["text", "audio"]
// The documentation states: "use an audio model, like gpt-4o-audio-preview"
// 
// gpt-4o-mini-audio-preview is documented as supporting audio I/O but the API
// returns "The selected model does not support audio modality" when using 
// the modalities parameter. It may only support audio INPUT, not audio OUTPUT
// via Chat Completions, or it may require the Realtime API instead.
const CHAT_AUDIO_OUTPUT_MODELS = [
  "gpt-4o-audio-preview",  // ONLY this model works with modalities: ["text", "audio"]
];

function isChatAudioOutputModel(model: string): boolean {
  const lowerId = model.toLowerCase();
  // Match exact name or dated snapshots like gpt-4o-audio-preview-2024-10-01
  return CHAT_AUDIO_OUTPUT_MODELS.some(m => lowerId === m || lowerId.startsWith(m + "-"));
}

export async function chatCompletionStream(req: UnifiedChatRequest): Promise<Response> {
  let apiKey = getEnv("OPENAI_API_KEY");
  let baseURL = "https://api.openai.com/v1/chat/completions";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  // Azure Handling
  if (req.model.includes("azure") || getEnv("AZURE_OPENAI_ENDPOINT")) {
     const azureEndpoint = getEnv("AZURE_OPENAI_ENDPOINT");
     const apiVersion = getEnv("AZURE_OPENAI_API_VERSION") || "2024-02-15-preview";
     
     // Deployment Mapping
     // 1. Check explicit map "model:deployment,model2:deployment2"
     const deploymentMapStr = getEnv("AZURE_DEPLOYMENT_MAP");
     let deployment = req.model;
     
     if (deploymentMapStr) {
        const map = Object.fromEntries(deploymentMapStr.split(',').map(p => p.split(':')));
        if (map[req.model]) {
            deployment = map[req.model];
        }
     }
     
     // 2. Fallback to global deployment variable if simple setup
     if ((!deploymentMapStr || !deploymentMapStr.includes(req.model)) && getEnv("AZURE_DEPLOYMENT_NAME")) {
         deployment = getEnv("AZURE_DEPLOYMENT_NAME");
     }

     if (azureEndpoint && deployment) {
         baseURL = `${azureEndpoint}openai/deployments/${deployment}/chat/completions?api-version=${apiVersion}`;
         apiKey = requireEnv("AZURE_OPENAI_KEY");
         headers["api-key"] = apiKey;
     }
  } 
  // OpenRouter Handling
  else if (req.model.startsWith("openrouter/") || req.model.startsWith("openai/") || req.model.startsWith("google/") || req.model.startsWith("anthropic/")) {
      if (getEnv("OPENROUTER_API_KEY")) {
        baseURL = "https://openrouter.ai/api/v1/chat/completions";
        apiKey = requireEnv("OPENROUTER_API_KEY");
        headers["HTTP-Referer"] = getEnv("APP_FRONTEND_ORIGIN") || "http://localhost:4200";
        headers["X-Title"] = "Deno CAP";
      }
  }

  if (!headers["api-key"]) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }

  // Build request body
  const requestBody: Record<string, unknown> = {
    model: req.model,
    messages: req.messages,
    stream: true,
    tools: req.tools,
    tool_choice: req.tool_choice
  };

  // Add audio-specific parameters for audio output models
  // Only gpt-4o-audio-preview supports modalities: ["text", "audio"] in Chat Completions
  const isAudio = isChatAudioOutputModel(req.model);
  console.log(`[OpenAI] Model: ${req.model}, isChatAudioOutputModel: ${isAudio}`);
  
  if (isAudio) {
    requestBody.modalities = ["text", "audio"];
    requestBody.audio = {
      voice: "alloy", // Default voice, could be made configurable
      format: "mp3"   // Using mp3 for better browser compatibility
    };
    console.log(`[OpenAI] Added audio parameters:`, requestBody.modalities, requestBody.audio);
  }

  console.log(`[OpenAI] Request body:`, JSON.stringify(requestBody, null, 2));

  const response = await fetch(baseURL, {
    method: "POST",
    headers,
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const text = await response.text();
    console.error(`OpenAI/Provider Error (${response.status}): ${text}`);
    throw new Error(`Provider responded with ${response.status}: ${text}`);
  }

  return response;
}
