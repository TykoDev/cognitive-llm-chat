/**
 * Text-to-Speech Service
 * 
 * Uses OpenAI's TTS endpoint (/v1/audio/speech) for text-to-audio conversion.
 * This works with mini models like gpt-4o-mini-tts, unlike Chat Completions
 * audio which only supports gpt-4o-audio-preview.
 * 
 * Supported models: tts-1, tts-1-hd, gpt-4o-mini-tts
 * Available voices: alloy, ash, ballad, coral, echo, fable, onyx, nova, sage, shimmer, verse
 * Output formats: mp3, opus, aac, flac, wav, pcm
 */

import { getEnv } from "../utils/security.ts";

// TTS model types and their characteristics
const TTS_MODELS = {
  "tts-1": { streaming: false, description: "Standard TTS - fast, lower quality" },
  "tts-1-hd": { streaming: false, description: "HD TTS - slower, higher quality" },
  "gpt-4o-mini-tts": { streaming: true, description: "Steerable mini TTS - good balance" },
} as const;

// Available voices (gpt-4o-mini-tts supports more expressive control)
const AVAILABLE_VOICES = [
  "alloy", "ash", "ballad", "coral", "echo", 
  "fable", "onyx", "nova", "sage", "shimmer", "verse"
] as const;

// Supported output formats
const OUTPUT_FORMATS = ["mp3", "opus", "aac", "flac", "wav", "pcm"] as const;

export type TTSModel = keyof typeof TTS_MODELS;
export type TTSVoice = typeof AVAILABLE_VOICES[number];
export type TTSFormat = typeof OUTPUT_FORMATS[number];

export interface TTSRequest {
  /** Text to convert to speech (max 4096 chars) */
  input: string;
  /** TTS model to use */
  model?: TTSModel;
  /** Voice to use */
  voice?: TTSVoice;
  /** Output audio format */
  format?: TTSFormat;
  /** Playback speed (0.25 to 4.0) */
  speed?: number;
  /** Instructions for gpt-4o-mini-tts voice behavior */
  instructions?: string;
}

export interface TTSResponse {
  /** Audio data as ArrayBuffer */
  audio: ArrayBuffer;
  /** Content type for the audio */
  contentType: string;
  /** Model used */
  model: string;
}

/**
 * Validates TTS request parameters
 */
function validateRequest(req: TTSRequest): void {
  if (!req.input || typeof req.input !== "string") {
    throw new Error("Missing or invalid 'input' field");
  }
  
  if (req.input.length > 4096) {
    throw new Error("Input text exceeds 4096 character limit");
  }
  
  if (req.model && !(req.model in TTS_MODELS)) {
    throw new Error(`Invalid model. Supported: ${Object.keys(TTS_MODELS).join(", ")}`);
  }
  
  if (req.voice && !AVAILABLE_VOICES.includes(req.voice)) {
    throw new Error(`Invalid voice. Supported: ${AVAILABLE_VOICES.join(", ")}`);
  }
  
  if (req.format && !OUTPUT_FORMATS.includes(req.format)) {
    throw new Error(`Invalid format. Supported: ${OUTPUT_FORMATS.join(", ")}`);
  }
  
  if (req.speed !== undefined && (req.speed < 0.25 || req.speed > 4.0)) {
    throw new Error("Speed must be between 0.25 and 4.0");
  }
}

/**
 * Get content type for audio format
 */
function getContentType(format: TTSFormat): string {
  const contentTypes: Record<TTSFormat, string> = {
    mp3: "audio/mpeg",
    opus: "audio/opus",
    aac: "audio/aac",
    flac: "audio/flac",
    wav: "audio/wav",
    pcm: "audio/pcm",
  };
  return contentTypes[format];
}

/**
 * Generate speech from text using OpenAI TTS API
 */
export async function generateSpeech(req: TTSRequest): Promise<TTSResponse> {
  validateRequest(req);
  
  const apiKey = getEnv("OPENAI_API_KEY");
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY environment variable is required for TTS");
  }
  
  // Apply defaults
  const model = req.model || "gpt-4o-mini-tts";
  const voice = req.voice || "alloy";
  const format = req.format || "mp3";
  const speed = req.speed || 1.0;
  
  console.log(`[TTS] Generating speech: model=${model}, voice=${voice}, format=${format}, speed=${speed}, input_length=${req.input.length}`);
  
  // Build request body
  const body: Record<string, unknown> = {
    model,
    input: req.input,
    voice,
    response_format: format,
    speed,
  };
  
  // Add instructions for gpt-4o-mini-tts (steerable TTS)
  if (model === "gpt-4o-mini-tts" && req.instructions) {
    body.instructions = req.instructions;
  }
  
  const response = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  
  if (!response.ok) {
    const errorText = await response.text();
    console.error(`[TTS] OpenAI API error (${response.status}): ${errorText}`);
    throw new Error(`TTS API error (${response.status}): ${errorText}`);
  }
  
  const audioBuffer = await response.arrayBuffer();
  console.log(`[TTS] Generated ${audioBuffer.byteLength} bytes of ${format} audio`);
  
  return {
    audio: audioBuffer,
    contentType: getContentType(format),
    model,
  };
}

/**
 * Generate streaming speech from text (only supported by gpt-4o-mini-tts)
 */
export async function generateSpeechStream(req: TTSRequest): Promise<ReadableStream<Uint8Array>> {
  validateRequest(req);
  
  const apiKey = getEnv("OPENAI_API_KEY");
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY environment variable is required for TTS");
  }
  
  // Streaming only works with gpt-4o-mini-tts
  const model = "gpt-4o-mini-tts";
  const voice = req.voice || "alloy";
  const format = req.format || "mp3";
  const speed = req.speed || 1.0;
  
  console.log(`[TTS Stream] Generating: voice=${voice}, format=${format}, speed=${speed}`);
  
  const body: Record<string, unknown> = {
    model,
    input: req.input,
    voice,
    response_format: format,
    speed,
  };
  
  if (req.instructions) {
    body.instructions = req.instructions;
  }
  
  const response = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`TTS API error (${response.status}): ${errorText}`);
  }
  
  if (!response.body) {
    throw new Error("TTS API did not return a stream");
  }
  
  return response.body;
}

/**
 * Get available TTS models and voices
 */
export function getTTSInfo() {
  return {
    models: Object.entries(TTS_MODELS).map(([id, info]) => ({
      id,
      ...info,
    })),
    voices: [...AVAILABLE_VOICES],
    formats: [...OUTPUT_FORMATS],
    limits: {
      maxInputLength: 4096,
      speedRange: { min: 0.25, max: 4.0 },
    },
  };
}
