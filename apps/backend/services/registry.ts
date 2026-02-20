/**
 * Model Registry Service
 *
 * Fetches and normalizes model information from multiple AI providers.
 * Uses in-memory caching with automatic refresh.
 */

import { getEnv } from "../utils/security.ts";
import {
  InputModality,
  ModelFeature,
  ModelInfo,
  OutputModality,
  Provider,
} from "../shared/schemas.ts";
import { modelCache } from "./model_cache.ts";
import { getSystemSetting, SYSTEM_SETTING_KEYS } from "./system_settings.ts";

// =============================================================================
// INTERFACES FOR PROVIDER API RESPONSES
// =============================================================================

interface OpenAIModel {
  id: string;
  object?: string;
  created?: number;
  owned_by?: string;
  [key: string]: unknown;
}

interface OpenRouterModel {
  id: string;
  name: string;
  context_length?: number;
  architecture?: {
    modality?: string;
    input_modalities?: string[];
    output_modalities?: string[];
    tokenizer?: string;
    instruct_type?: string;
  };
  supported_parameters?: string[];
  pricing?: {
    prompt?: string;
    completion?: string;
    image?: string;
    request?: string;
  };
  top_provider?: {
    context_length?: number;
    max_completion_tokens?: number;
    is_moderated?: boolean;
  };
  [key: string]: unknown;
}

interface AnthropicModel {
  id: string;
  display_name?: string;
  type?: string;
  [key: string]: unknown;
}

interface GeminiModel {
  name: string;
  displayName?: string;
  description?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  supportedGenerationMethods?: string[];
  thinking?: boolean;
  temperature?: number;
  topP?: number;
  topK?: number;
  [key: string]: unknown;
}

// =============================================================================
// STATIC CAPABILITY MAPS
// =============================================================================

interface ModelCapabilities {
  inputModalities: InputModality[];
  outputModalities: OutputModality[];
  features: ModelFeature[];
  contextWindow?: number;
  maxOutputTokens?: number;
}

/**
 * OpenAI Model Capabilities
 * Based on official OpenAI documentation and API behavior
 */
const OPENAI_MODEL_CAPABILITIES: Record<string, ModelCapabilities> = {
  // GPT-4o series - multimodal
  "gpt-4o": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },
  "gpt-4o-2024-11-20": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },
  "gpt-4o-2024-08-06": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },
  "gpt-4o-2024-05-13": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 4096,
  },
  "gpt-4o-mini": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },
  "gpt-4o-mini-2024-07-18": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },

  // GPT-4o Audio - multimodal with audio (text+audio input/output, NO image support)
  "gpt-4o-audio-preview": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },
  "gpt-4o-audio-preview-2025-06-03": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },
  "gpt-4o-audio-preview-2024-12-17": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },
  "gpt-4o-audio-preview-2024-10-01": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },
  // GPT Audio - newer audio model family
  "gpt-audio": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },
  "gpt-audio-2025-08-28": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },

  // GPT Audio Mini - cost-efficient audio model (legacy naming)
  // NOTE: These model names don't actually work - use gpt-4o-mini-audio-preview instead
  "gpt-audio-mini": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text"], // Audio OUTPUT not supported via Chat Completions modalities param
    features: ["tool_use", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },
  "gpt-audio-mini-2025-10-06": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text"], // Audio OUTPUT not supported via Chat Completions modalities param
    features: ["tool_use", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },

  // GPT-4o Mini Audio - OFFICIAL MODEL NAME for mini audio model
  // Per https://platform.openai.com/docs/models/gpt-4o-mini-audio-preview
  // NOTE: Despite documentation showing audio I/O, the modalities: ["text", "audio"]
  // parameter returns "model does not support audio modality" error.
  // Audio OUTPUT only works with gpt-4o-audio-preview (non-mini).
  "gpt-4o-mini-audio-preview": {
    inputModalities: ["text", "audio"], // Audio INPUT works
    outputModalities: ["text"], // Audio OUTPUT does NOT work via modalities param
    features: ["tool_use", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },
  "gpt-4o-mini-audio-preview-2024-12-17": {
    inputModalities: ["text", "audio"], // Audio INPUT works
    outputModalities: ["text"], // Audio OUTPUT does NOT work via modalities param
    features: ["tool_use", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 16384,
  },

  // GPT-4.1 series
  "gpt-4.1": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 1047576,
    maxOutputTokens: 32768,
  },
  "gpt-4.1-2025-04-14": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 1047576,
    maxOutputTokens: 32768,
  },
  "gpt-4.1-mini": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 1047576,
    maxOutputTokens: 32768,
  },
  "gpt-4.1-mini-2025-04-14": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 1047576,
    maxOutputTokens: 32768,
  },
  "gpt-4.1-nano": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 1047576,
    maxOutputTokens: 32768,
  },
  "gpt-4.1-nano-2025-04-14": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 1047576,
    maxOutputTokens: 32768,
  },

  // GPT-4 Turbo
  "gpt-4-turbo": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 4096,
  },
  "gpt-4-turbo-2024-04-09": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 4096,
  },
  "gpt-4-turbo-preview": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 4096,
  },

  // GPT-4 base
  "gpt-4": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["tool_use", "streaming"],
    contextWindow: 8192,
    maxOutputTokens: 8192,
  },
  "gpt-4-0613": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["tool_use", "streaming"],
    contextWindow: 8192,
    maxOutputTokens: 8192,
  },
  "gpt-4-32k": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["tool_use", "streaming"],
    contextWindow: 32768,
    maxOutputTokens: 32768,
  },

  // GPT-3.5 Turbo
  "gpt-3.5-turbo": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 16385,
    maxOutputTokens: 4096,
  },
  "gpt-3.5-turbo-0125": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 16385,
    maxOutputTokens: 4096,
  },
  "gpt-3.5-turbo-1106": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 16385,
    maxOutputTokens: 4096,
  },

  // O-series (reasoning models)
  "o1": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["reasoning", "tool_use", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 100000,
  },
  "o1-2024-12-17": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["reasoning", "tool_use", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 100000,
  },
  "o1-preview": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["reasoning", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 32768,
  },
  "o1-preview-2024-09-12": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["reasoning", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 32768,
  },
  "o1-mini": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["reasoning", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 65536,
  },
  "o1-mini-2024-09-12": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["reasoning", "streaming"],
    contextWindow: 128000,
    maxOutputTokens: 65536,
  },
  "o3": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["reasoning", "tool_use", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 100000,
  },
  "o3-2025-04-16": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["reasoning", "tool_use", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 100000,
  },
  "o3-mini": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["reasoning", "tool_use", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 100000,
  },
  "o3-mini-2025-01-31": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["reasoning", "tool_use", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 100000,
  },
  "o4-mini": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["reasoning", "tool_use", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 100000,
  },
  "o4-mini-2025-04-16": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["reasoning", "tool_use", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 100000,
  },

  // Image generation
  "dall-e-3": {
    inputModalities: ["text"],
    outputModalities: ["image"],
    features: [],
    contextWindow: 4000,
  },
  "dall-e-2": {
    inputModalities: ["text"],
    outputModalities: ["image"],
    features: [],
    contextWindow: 1000,
  },

  // Embeddings
  "text-embedding-3-small": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["embedding"],
    contextWindow: 8191,
  },
  "text-embedding-3-large": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["embedding"],
    contextWindow: 8191,
  },
  "text-embedding-ada-002": {
    inputModalities: ["text"],
    outputModalities: ["text"],
    features: ["embedding"],
    contextWindow: 8191,
  },

  // Audio models - Speech-to-text (STT)
  "whisper-1": {
    inputModalities: ["audio"],
    outputModalities: ["text"],
    features: ["transcription"],
  },

  // GPT-4o Transcribe - newer speech-to-text models
  "gpt-4o-transcribe": {
    inputModalities: ["audio"],
    outputModalities: ["text"],
    features: ["transcription"],
  },
  "gpt-4o-mini-transcribe": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text"],
    features: ["transcription", "streaming"],
  },
  "gpt-4o-transcribe-diarize": {
    inputModalities: ["audio"],
    outputModalities: ["text"],
    features: ["transcription", "diarization"],
  },

  // Text-to-Speech (TTS) models
  "tts-1": {
    inputModalities: ["text"],
    outputModalities: ["audio"],
    features: ["tts"],
  },
  "tts-1-hd": {
    inputModalities: ["text"],
    outputModalities: ["audio"],
    features: ["tts"],
  },
  "gpt-4o-mini-tts": {
    inputModalities: ["text"],
    outputModalities: ["audio"],
    features: ["tts", "streaming"],
  },

  // Video Generation models (Sora)
  "sora-2": {
    inputModalities: ["text", "image"],
    outputModalities: ["video"],
    features: ["video_generation"],
  },
  "sora-2-pro": {
    inputModalities: ["text", "image"],
    outputModalities: ["video"],
    features: ["video_generation"],
  },

  // Realtime models
  "gpt-4o-realtime-preview": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming", "realtime"],
    contextWindow: 128000,
  },
  "gpt-4o-realtime-preview-2024-10-01": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming", "realtime"],
    contextWindow: 128000,
  },
  "gpt-4o-realtime-preview-2024-12-17": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming", "realtime"],
    contextWindow: 128000,
  },
  "gpt-4o-mini-realtime-preview": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming", "realtime"],
    contextWindow: 128000,
  },
  "gpt-4o-mini-realtime-preview-2024-12-17": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming", "realtime"],
    contextWindow: 128000,
  },

  // GPT Realtime - newer realtime model family
  "gpt-realtime": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming", "realtime"],
    contextWindow: 128000,
  },
  "gpt-realtime-mini": {
    inputModalities: ["text", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming", "realtime"],
    contextWindow: 128000,
  },
  "gpt-realtime-mini-2025-10-06": {
    inputModalities: ["text", "image", "audio"],
    outputModalities: ["text", "audio"],
    features: ["tool_use", "streaming", "realtime"],
    contextWindow: 128000,
  },
};

/**
 * Anthropic/Claude Model Capabilities
 * Based on official Anthropic documentation
 */
const ANTHROPIC_MODEL_CAPABILITIES: Record<string, ModelCapabilities> = {
  // Claude 4 series
  "claude-opus-4-1-20250805": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "computer_use", "reasoning", "json_mode", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 32000,
  },
  "claude-opus-4-20250514": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "computer_use", "reasoning", "json_mode", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 32000,
  },
  "claude-sonnet-4-5-20250929": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "computer_use", "reasoning", "json_mode", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 64000,
  },
  "claude-sonnet-4-20250514": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "computer_use", "reasoning", "json_mode", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 64000,
  },
  "claude-haiku-4-5-20251001": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 8192,
  },

  // Claude 3.5 series
  "claude-3-5-sonnet-20241022": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "computer_use", "json_mode", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 8192,
  },
  "claude-3-5-sonnet-20240620": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 8192,
  },
  "claude-3-5-haiku-20241022": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 8192,
  },

  // Claude 3 series
  "claude-3-opus-20240229": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 4096,
  },
  "claude-3-sonnet-20240229": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 4096,
  },
  "claude-3-haiku-20240307": {
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    features: ["tool_use", "json_mode", "streaming"],
    contextWindow: 200000,
    maxOutputTokens: 4096,
  },
};

// Aliases for common Anthropic model names
const ANTHROPIC_MODEL_ALIASES: Record<string, string> = {
  "claude-opus-4-1": "claude-opus-4-1-20250805",
  "claude-opus-4": "claude-opus-4-20250514",
  "claude-sonnet-4-5": "claude-sonnet-4-5-20250929",
  "claude-sonnet-4": "claude-sonnet-4-20250514",
  "claude-haiku-4-5": "claude-haiku-4-5-20251001",
  "claude-3-5-sonnet": "claude-3-5-sonnet-20241022",
  "claude-3-5-haiku": "claude-3-5-haiku-20241022",
  "claude-3-opus": "claude-3-opus-20240229",
  "claude-3-sonnet": "claude-3-sonnet-20240229",
  "claude-3-haiku": "claude-3-haiku-20240307",
};

/**
 * Explicit capability overrides for provider-agnostic and compatible model IDs.
 * These are applied before metadata and fallback inference for deterministic behavior.
 */
const EXPLICIT_CAPABILITY_OVERRIDES: Record<string, Partial<ModelCapabilities>> = {
  "glm-4.7-flash-reap-23b-a3b": {
    features: ["tool_use"],
  },
  "meta-llama-3.1-8b-instruct": {
    features: ["tool_use"],
  },
  "zai-org/glm-4.7-flash": {
    features: ["tool_use", "reasoning"],
  },
  "mistralai/devstral-small-2-2512": {
    inputModalities: ["text", "image"],
    features: ["tool_use"],
  },
  "text-embedding-qwen3-embedding-4b@q4_k_m": {
    features: ["embedding", "tool_use"],
  },
  "mistralai/ministral-3-14b-reasoning": {
    inputModalities: ["text", "image"],
    features: ["tool_use", "reasoning"],
  },
  "openai-gpt-oss-20b-abliterated-uncensored-neo-imatrix": {
    features: ["tool_use"],
  },
};

// =============================================================================
// CAPABILITY INFERENCE FUNCTIONS
// =============================================================================

/**
 * Look up capabilities from static maps, with alias resolution
 */
function lookupStaticCapabilities(
  modelId: string,
  maps: { capabilities: Record<string, ModelCapabilities>; aliases?: Record<string, string> }[],
): ModelCapabilities | null {
  const lowerId = modelId.toLowerCase();

  for (const { capabilities, aliases } of maps) {
    // Direct lookup
    if (capabilities[modelId]) {
      return capabilities[modelId];
    }
    if (capabilities[lowerId]) {
      return capabilities[lowerId];
    }

    // Alias lookup
    if (aliases) {
      const aliasKey = aliases[modelId] || aliases[lowerId];
      if (aliasKey && capabilities[aliasKey]) {
        return capabilities[aliasKey];
      }
    }

    // Partial match (for versioned models)
    for (const [key, caps] of Object.entries(capabilities)) {
      if (lowerId.includes(key.toLowerCase()) || key.toLowerCase().includes(lowerId)) {
        return caps;
      }
    }
  }

  return null;
}
function mergeCapabilities(
  base: ModelCapabilities,
  patch?: Partial<ModelCapabilities> | null,
): ModelCapabilities {
  if (!patch) {
    return {
      ...base,
      inputModalities: [...new Set(base.inputModalities)],
      outputModalities: [...new Set(base.outputModalities)],
      features: [...new Set(base.features)],
    };
  }

  return {
    inputModalities: [
      ...new Set([...(base.inputModalities || []), ...(patch.inputModalities || [])]),
    ],
    outputModalities: [
      ...new Set([...(base.outputModalities || []), ...(patch.outputModalities || [])]),
    ],
    features: [...new Set([...(base.features || []), ...(patch.features || [])])],
    contextWindow: patch.contextWindow ?? base.contextWindow,
    maxOutputTokens: patch.maxOutputTokens ?? base.maxOutputTokens,
  };
}

/**
 * Infer capabilities from OpenRouter metadata
 */
function inferFromOpenRouterMetadata(model: OpenRouterModel): ModelCapabilities {
  const inputModalities: InputModality[] = ["text"];
  const outputModalities: OutputModality[] = ["text"];
  const features: ModelFeature[] = ["streaming"];

  // Parse input modalities from architecture
  if (model.architecture?.input_modalities) {
    for (const mod of model.architecture.input_modalities) {
      const lower = mod.toLowerCase();
      if (lower === "image" && !inputModalities.includes("image")) {
        inputModalities.push("image");
      }
      if (lower === "audio" && !inputModalities.includes("audio")) {
        inputModalities.push("audio");
      }
      if (lower === "video" && !inputModalities.includes("video")) {
        inputModalities.push("video");
      }
      if (lower === "file" && !inputModalities.includes("file")) {
        inputModalities.push("file");
      }
    }
  }

  // Parse output modalities
  if (model.architecture?.output_modalities) {
    for (const mod of model.architecture.output_modalities) {
      const lower = mod.toLowerCase();
      if (lower === "image" && !outputModalities.includes("image")) {
        outputModalities.push("image");
      }
      if (lower === "audio" && !outputModalities.includes("audio")) {
        outputModalities.push("audio");
      }
    }
  }

  // Parse supported parameters for features
  if (model.supported_parameters) {
    const params = model.supported_parameters.map((p) => p.toLowerCase());

    if (params.includes("tools") || params.includes("tool_choice")) {
      features.push("tool_use");
    }
    if (params.includes("reasoning") || params.includes("include_reasoning")) {
      features.push("reasoning");
    }
    if (params.includes("response_format")) {
      features.push("json_mode");
    }
  }

  return {
    inputModalities,
    outputModalities,
    features: [...new Set(features)],
    contextWindow: model.context_length || model.top_provider?.context_length,
    maxOutputTokens: model.top_provider?.max_completion_tokens,
  };
}

/**
 * Infer capabilities from Gemini metadata
 */
function inferFromGeminiMetadata(model: GeminiModel): ModelCapabilities {
  const inputModalities: InputModality[] = ["text"];
  const outputModalities: OutputModality[] = ["text"];
  const features: ModelFeature[] = ["streaming"];

  // Check supported generation methods
  if (model.supportedGenerationMethods) {
    const methods = model.supportedGenerationMethods.map((m) => m.toLowerCase());

    if (methods.includes("embedcontent")) {
      features.push("embedding");
    }
    if (methods.includes("generatecontent")) {
      features.push("tool_use");
      features.push("json_mode");
    }
  }

  // Check thinking capability
  if (model.thinking === true) {
    features.push("reasoning");
  }

  // Gemini vision models (infer from name)
  const modelName = (model.name || "").toLowerCase();
  if (
    modelName.includes("gemini-1.5") ||
    modelName.includes("gemini-2.0") ||
    modelName.includes("gemini-2.5") ||
    modelName.includes("pro-vision")
  ) {
    if (!inputModalities.includes("image")) {
      inputModalities.push("image");
    }
  }

  // Gemini audio support (Flash models)
  if (modelName.includes("flash")) {
    if (!inputModalities.includes("audio")) {
      inputModalities.push("audio");
    }
  }

  // Image generation models
  if (modelName.includes("imagen") || modelName.includes("image")) {
    if (!outputModalities.includes("image")) {
      outputModalities.push("image");
    }
  }

  return {
    inputModalities,
    outputModalities,
    features: [...new Set(features)],
    contextWindow: model.inputTokenLimit,
    maxOutputTokens: model.outputTokenLimit,
  };
}

/**
 * Fallback string-based capability inference
 */
function inferFromModelId(modelId: string): ModelCapabilities {
  const lowerId = modelId.toLowerCase();
  const inputModalities: InputModality[] = ["text"];
  const outputModalities: OutputModality[] = ["text"];
  const features: ModelFeature[] = ["streaming"];

  // Vision/Image input
  if (
    lowerId.includes("vision") ||
    lowerId.includes("gpt-4o") ||
    lowerId.includes("gpt-4-turbo") ||
    lowerId.includes("claude-3") ||
    lowerId.includes("gemini-1.5") ||
    lowerId.includes("gemini-2") ||
    lowerId.includes("llava") ||
    lowerId.includes("pixtral")
  ) {
    inputModalities.push("image");
  }

  // Audio input
  if (
    lowerId.includes("audio") ||
    lowerId.includes("whisper") ||
    lowerId.includes("realtime")
  ) {
    inputModalities.push("audio");
  }

  // Image output
  if (
    lowerId.includes("dall-e") || lowerId.includes("imagen") || lowerId.includes("stable-diffusion")
  ) {
    outputModalities.push("image");
    // Image-only models typically don't have other features
    return { inputModalities: ["text"], outputModalities: ["image"], features: [] };
  }

  // Audio output
  if (lowerId.includes("tts") || lowerId.includes("speech")) {
    outputModalities.push("tts");
  }

  // Video input
  if (lowerId.includes("video") || lowerId.includes("gemini-2") || lowerId.includes("sora")) {
    inputModalities.push("video");
  }

  // Video output (generation models)
  if (lowerId.includes("sora") || lowerId.includes("video-gen") || lowerId.includes("pika")) {
    outputModalities.push("video");
    features.push("video_generation");
  }

  // Image generation models
  if (
    lowerId.includes("dall-e") || lowerId.includes("imagen") ||
    lowerId.includes("stable-diffusion") || lowerId.includes("gpt-image")
  ) {
    features.push("image_generation");
  }

  // Realtime feature (OpenAI realtime API models)
  if (lowerId.includes("realtime")) {
    features.push("realtime");
    outputModalities.push("audio"); // Realtime models can output audio
  }

  // Tool use
  if (
    lowerId.includes("gpt-4") ||
    lowerId.includes("gpt-3.5-turbo") ||
    lowerId.includes("claude-3") ||
    lowerId.includes("gemini-1.5") ||
    lowerId.includes("gemini-2") ||
    lowerId.includes("command-r") ||
    lowerId.includes("mistral-large") ||
    lowerId.includes("mistral-small")
  ) {
    features.push("tool_use");
  }

  // Reasoning
  if (
    lowerId.includes("o1") ||
    lowerId.includes("o3") ||
    lowerId.includes("o4") ||
    lowerId.includes("reasoning") ||
    lowerId.includes("thinking") ||
    lowerId.includes("deepseek-r")
  ) {
    features.push("reasoning");
  }

  // Computer use
  if (
    lowerId.includes("computer") ||
    (lowerId.includes("claude-3-5-sonnet") && !lowerId.includes("20240620"))
  ) {
    features.push("computer_use");
  }

  // Embedding
  if (lowerId.includes("embedding") || lowerId.includes("embed") || lowerId.includes("bge-")) {
    return { inputModalities: ["text"], outputModalities: ["text"], features: ["embedding"] };
  }

  // JSON mode (common in modern models)
  if (
    lowerId.includes("gpt-4") || lowerId.includes("gpt-3.5-turbo") ||
    lowerId.includes("claude-3") || lowerId.includes("gemini")
  ) {
    features.push("json_mode");
  }

  return {
    inputModalities,
    outputModalities,
    features: [...new Set(features)],
  };
}

/**
 * Master capability inference function
 * Tries static maps first, then API metadata, then string matching
 */
function inferCapabilities(
  modelId: string,
  apiMetadata?: OpenRouterModel | GeminiModel | null,
): ModelCapabilities {
  const lowerId = modelId.toLowerCase();
  const explicitOverride = EXPLICIT_CAPABILITY_OVERRIDES[modelId] ||
    EXPLICIT_CAPABILITY_OVERRIDES[lowerId];

  // Try static maps first
  const staticCaps = lookupStaticCapabilities(modelId, [
    { capabilities: OPENAI_MODEL_CAPABILITIES },
    { capabilities: ANTHROPIC_MODEL_CAPABILITIES, aliases: ANTHROPIC_MODEL_ALIASES },
  ]);

  if (staticCaps) {
    return mergeCapabilities(staticCaps, explicitOverride);
  }

  // Try API metadata
  if (apiMetadata) {
    if ("architecture" in apiMetadata || "supported_parameters" in apiMetadata) {
      return mergeCapabilities(
        inferFromOpenRouterMetadata(apiMetadata as OpenRouterModel),
        explicitOverride,
      );
    }
    if ("supportedGenerationMethods" in apiMetadata || "thinking" in apiMetadata) {
      return mergeCapabilities(
        inferFromGeminiMetadata(apiMetadata as GeminiModel),
        explicitOverride,
      );
    }
  }

  // Fall back to string matching
  return mergeCapabilities(inferFromModelId(modelId), explicitOverride);
}

// =============================================================================
// PROVIDER DETECTION
// =============================================================================

function detectProviderFromModelId(modelId: string): Provider {
  const idLower = modelId.toLowerCase();

  if (idLower.includes("anthropic") || idLower.includes("claude")) return "anthropic";
  if (idLower.includes("google") || idLower.includes("gemini")) return "gemini";
  if (idLower.includes("moonshot")) return "moonshot";
  if (idLower.includes("xai") || idLower.includes("grok")) return "xai";
  if (idLower.includes("amazon") || idLower.includes("bedrock") || idLower.includes("titan")) {
    return "amazon";
  }
  if (idLower.includes("perplexity")) return "perplexity";
  if (idLower.includes("nvidia") || idLower.includes("nemotron")) return "nvidia";
  if (idLower.includes("deepseek")) return "deepseek";
  if (idLower.includes("alibaba") || idLower.includes("qwen")) return "alibaba";
  if (idLower.includes("zai")) return "zai";
  if (idLower.includes("baidu") || idLower.includes("ernie")) return "baidu";
  if (idLower.includes("mistral")) return "mistral";
  if (idLower.includes("bytedance") || idLower.includes("doubao")) return "bytedance";
  if (idLower.includes("azure")) return "azure";
  if (idLower.includes("ollama") || idLower.includes("local")) return "local";

  return "openai"; // Default fallback
}

// =============================================================================
// PROVIDER-SPECIFIC FETCH FUNCTIONS
// =============================================================================

async function fetchOpenAIModels(): Promise<ModelInfo[]> {
  const openaiKey = getEnv("OPENAI_API_KEY");
  if (!openaiKey) return [];

  const models: ModelInfo[] = [];

  try {
    const res = await fetch("https://api.openai.com/v1/models", {
      headers: { Authorization: `Bearer ${openaiKey}` },
    });

    if (res.ok) {
      const data = await res.json();
      for (const m of data.data as OpenAIModel[]) {
        // Include chat-capable models and specialized models (sora, dall-e, tts)
        if (
          m.id.includes("gpt") || m.id.startsWith("o1") || m.id.startsWith("o3") ||
          m.id.startsWith("o4") || m.id.startsWith("sora") || m.id.startsWith("dall-e") ||
          m.id.startsWith("tts")
        ) {
          const caps = inferCapabilities(m.id);
          models.push({
            id: m.id,
            name: m.id,
            provider: "openai",
            inputModalities: caps.inputModalities,
            outputModalities: caps.outputModalities,
            features: caps.features,
            contextWindow: caps.contextWindow,
            maxOutputTokens: caps.maxOutputTokens,
            apiSource: "OpenAI API",
          });
        }
      }
    }
  } catch (e) {
    console.error("[OpenAI] Failed to fetch models:", e);
  }

  return models;
}

function fetchAzureModels(): Promise<ModelInfo[]> {
  const azureKey = getEnv("AZURE_OPENAI_KEY");
  const azureEndpoint = getEnv("AZURE_OPENAI_ENDPOINT");

  if (!azureKey || !azureEndpoint) return Promise.resolve([]);

  const models: ModelInfo[] = [];
  const deploymentMap = getEnv("AZURE_DEPLOYMENT_MAP");
  const defaultDeployment = getEnv("AZURE_DEPLOYMENT_NAME");

  // Parse deployment map: "model1:deployment1,model2:deployment2"
  if (deploymentMap) {
    const pairs = deploymentMap.split(",");
    for (const pair of pairs) {
      const [modelName, deployment] = pair.split(":").map((s) => s.trim());
      if (modelName && deployment) {
        const caps = inferCapabilities(modelName);
        models.push({
          id: deployment, // Use deployment name as ID for Azure
          name: modelName,
          provider: "azure",
          inputModalities: caps.inputModalities,
          outputModalities: caps.outputModalities,
          features: caps.features,
          contextWindow: caps.contextWindow,
          maxOutputTokens: caps.maxOutputTokens,
          apiSource: "Azure OpenAI",
          tags: ["pro"],
        });
      }
    }
  }

  // Add default deployment if not already in map
  if (defaultDeployment && !models.find((m) => m.id === defaultDeployment)) {
    const caps = inferCapabilities(defaultDeployment);
    models.push({
      id: defaultDeployment,
      name: defaultDeployment,
      provider: "azure",
      inputModalities: caps.inputModalities,
      outputModalities: caps.outputModalities,
      features: caps.features,
      contextWindow: caps.contextWindow,
      maxOutputTokens: caps.maxOutputTokens,
      apiSource: "Azure OpenAI",
      tags: ["pro"],
    });
  }

  return Promise.resolve(models);
}

async function fetchOpenRouterModels(): Promise<ModelInfo[]> {
  const openRouterKey = getEnv("OPENROUTER_API_KEY");
  if (!openRouterKey) return [];

  const models: ModelInfo[] = [];

  try {
    const res = await fetch("https://openrouter.ai/api/v1/models", {
      headers: { Authorization: `Bearer ${openRouterKey}` },
    });

    if (res.ok) {
      const data = await res.json();
      for (const m of data.data as OpenRouterModel[]) {
        const provider = detectProviderFromModelId(m.id);
        const caps = inferCapabilities(m.id, m);

        models.push({
          id: m.id,
          name: m.name || m.id,
          provider,
          inputModalities: caps.inputModalities,
          outputModalities: caps.outputModalities,
          features: caps.features,
          contextWindow: caps.contextWindow || m.context_length,
          maxOutputTokens: caps.maxOutputTokens,
          apiSource: "OpenRouter",
        });
      }
    }
  } catch (e) {
    console.error("[OpenRouter] Failed to fetch models:", e);
  }

  return models;
}

async function fetchOpenAICompatibleModels(): Promise<ModelInfo[]> {
  const envCompatibleUrl = getEnv("OPENAI_COMPATIBLE_BASE_URL");
  const envCompatibleKey = getEnv("OPENAI_COMPATIBLE_API_KEY");

  const savedCompatible = ((await getSystemSetting<Record<string, unknown>>(
    `${SYSTEM_SETTING_KEYS.providerPrefix}openai-compatible`,
    {},
  ).catch(() => ({}))) || {}) as Record<string, unknown>;

  const savedLocal = ((await getSystemSetting<Record<string, unknown>>(
    `${SYSTEM_SETTING_KEYS.providerPrefix}local`,
    {},
  ).catch(() => ({}))) || {}) as Record<string, unknown>;

  const compatibleUrl =
    (typeof savedCompatible.baseUrl === "string" ? savedCompatible.baseUrl : "") ||
    (typeof savedLocal.baseUrl === "string" ? savedLocal.baseUrl : "") ||
    envCompatibleUrl;

  const compatibleKey =
    (typeof savedCompatible.apiKey === "string" ? savedCompatible.apiKey : "") ||
    (typeof savedLocal.apiKey === "string" ? savedLocal.apiKey : "") ||
    envCompatibleKey;

  if (!compatibleUrl) return [];

  const models: ModelInfo[] = [];

  try {
    const normalized = compatibleUrl.replace(/\/+$/, "");
    const modelsUrl = normalized.endsWith("/models")
      ? normalized
      : normalized.endsWith("/v1")
      ? `${normalized}/models`
      : `${normalized}/v1/models`;

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (compatibleKey) {
      headers["Authorization"] = `Bearer ${compatibleKey}`;
    }

    const res = await fetch(modelsUrl, { headers });

    if (res.ok) {
      const data = await res.json();
      const list = Array.isArray(data) ? data : (data.data || []);

      for (const m of list as OpenAIModel[]) {
        const modelId = m.id;

        const caps = inferCapabilities(modelId);
        const provider = detectProviderFromModelId(modelId);

        models.push({
          id: `compatible/${modelId}`,
          name: modelId,
          provider: provider === "openai" ? "local" : provider,
          inputModalities: caps.inputModalities,
          outputModalities: caps.outputModalities,
          features: caps.features,
          contextWindow: caps.contextWindow || 4096,
          maxOutputTokens: caps.maxOutputTokens,
          apiSource: "OpenAI Compatible",
        });
      }
    }
  } catch (e) {
    console.error("[Compatible] Failed to fetch models:", e);
  }

  return models;
}

async function fetchAnthropicModels(): Promise<ModelInfo[]> {
  const anthropicKey = getEnv("ANTHROPIC_API_KEY");
  if (!anthropicKey || anthropicKey.trim().length === 0 || anthropicKey.startsWith("sk-ant-...")) {
    return [];
  }

  const models: ModelInfo[] = [];

  try {
    const res = await fetch("https://api.anthropic.com/v1/models", {
      headers: {
        "x-api-key": anthropicKey,
        "anthropic-version": "2023-06-01",
      },
    });

    if (res.ok) {
      const data = await res.json();
      const list = data.data || [];

      for (const m of list as AnthropicModel[]) {
        const caps = inferCapabilities(m.id);

        models.push({
          id: m.id,
          name: m.display_name || m.id,
          provider: "anthropic",
          inputModalities: caps.inputModalities,
          outputModalities: caps.outputModalities,
          features: caps.features,
          contextWindow: caps.contextWindow || 200000,
          maxOutputTokens: caps.maxOutputTokens,
          apiSource: "Anthropic API",
          tags: ["pro"],
        });
      }
    } else {
      console.warn(`[Anthropic] Failed to fetch models: ${res.status} ${res.statusText}`);
    }
  } catch (e) {
    console.error("[Anthropic] Failed to fetch models:", e);
  }

  return models;
}

async function fetchGeminiModels(): Promise<ModelInfo[]> {
  const geminiKey = getEnv("GEMINI_API_KEY") || getEnv("GOOGLE_API_KEY");
  if (!geminiKey || geminiKey.trim().length === 0 || geminiKey.startsWith("AIza...")) {
    return [];
  }

  const models: ModelInfo[] = [];

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${geminiKey}`,
    );

    if (res.ok) {
      const data = await res.json();
      const list = data.models || [];

      for (const m of list as GeminiModel[]) {
        const id = m.name.replace("models/", "");

        // Only include Gemini models (skip embedding-only models for main list)
        if (id.includes("gemini")) {
          const caps = inferCapabilities(id, m);

          models.push({
            id,
            name: m.displayName || id,
            provider: "gemini",
            inputModalities: caps.inputModalities,
            outputModalities: caps.outputModalities,
            features: caps.features,
            contextWindow: caps.contextWindow || m.inputTokenLimit,
            maxOutputTokens: caps.maxOutputTokens || m.outputTokenLimit,
            apiSource: "Google Gemini API",
            tags: ["free"],
          });
        }
      }
    } else {
      console.warn(`[Gemini] Failed to fetch models: ${res.status} ${res.statusText}`);
    }
  } catch (e) {
    console.error("[Gemini] Failed to fetch models:", e);
  }

  return models;
}

// =============================================================================
// PUBLIC API
// =============================================================================

/**
 * Get all available models from all configured providers
 * Uses caching to minimize API calls
 */
export async function getAvailableModels(forceRefresh = false): Promise<ModelInfo[]> {
  const results = await Promise.all([
    modelCache.getOrFetch("openai", fetchOpenAIModels, forceRefresh),
    modelCache.getOrFetch("azure", fetchAzureModels, forceRefresh),
    modelCache.getOrFetch("openrouter", fetchOpenRouterModels, forceRefresh),
    modelCache.getOrFetch("compatible", fetchOpenAICompatibleModels, forceRefresh),
    modelCache.getOrFetch("anthropic", fetchAnthropicModels, forceRefresh),
    modelCache.getOrFetch("gemini", fetchGeminiModels, forceRefresh),
  ]);

  // Flatten and deduplicate by ID
  const allModels = results.flat();
  const seen = new Set<string>();
  const uniqueModels: ModelInfo[] = [];

  for (const model of allModels) {
    if (!seen.has(model.id)) {
      seen.add(model.id);
      uniqueModels.push(model);
    }
  }

  return uniqueModels;
}

/**
 * Force refresh all model caches
 */
export async function refreshAllModels(): Promise<ModelInfo[]> {
  modelCache.invalidate();
  return await getAvailableModels(true);
}

/**
 * Get cache status for monitoring
 */
export function getModelCacheStatus() {
  return modelCache.getStatus();
}

/**
 * Get only embedding-capable models
 */
export async function getEmbeddingModels(): Promise<ModelInfo[]> {
  const allModels = await getAvailableModels();
  return allModels.filter((m) => m.features.includes("embedding"));
}

/**
 * Check if a model ID is likely an embedding model
 */
export function isEmbeddingModelId(modelId: string): boolean {
  const lowerId = modelId.toLowerCase();
  return (
    lowerId.includes("embedding") ||
    lowerId.includes("embed") ||
    lowerId.startsWith("text-embedding-") ||
    lowerId.includes("bge-") ||
    lowerId.includes("all-minilm")
  );
}

/**
 * Expose model capability inference for routes that need per-model filtering.
 */
export function getModelCapabilities(
  modelId: string,
): {
  inputModalities: InputModality[];
  outputModalities: OutputModality[];
  features: ModelFeature[];
  contextWindow?: number;
  maxOutputTokens?: number;
} {
  return inferCapabilities(modelId);
}
