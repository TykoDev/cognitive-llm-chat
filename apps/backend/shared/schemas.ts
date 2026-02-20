import { z } from "zod";

export const ContentPartSchema = z.object({
  type: z.enum(["text", "image_url"]),
  text: z.string().optional(),
  image_url: z.object({ url: z.string() }).optional(),
});

export type ContentPart = z.infer<typeof ContentPartSchema>;

export const ToolCallSchema = z.object({
  id: z.string(),
  type: z.literal("function"),
  function: z.object({
    name: z.string(),
    arguments: z.string(),
  }),
});

export type ToolCall = z.infer<typeof ToolCallSchema>;

export const ChatMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant", "tool"]),
  content: z.union([z.string(), z.array(ContentPartSchema), z.null()]),
  tool_calls: z.array(ToolCallSchema).optional(),
  tool_call_id: z.string().optional(),
  name: z.string().optional(),
});

export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const UnifiedChatRequestSchema = z.object({
  model: z.string(),
  messages: z.array(ChatMessageSchema),
  tools: z.array(z.any()).optional(),
  tool_choice: z.union([
    z.enum(["auto", "none"]),
    z.object({
      type: z.literal("function"),
      function: z.object({ name: z.string() }),
    }),
  ]).optional(),
  stream: z.boolean().optional(),
  threadId: z.string().nullish(),
  userId: z.string().nullish(),
});

export type UnifiedChatRequest = z.infer<typeof UnifiedChatRequestSchema>;

export const ToolCallDeltaSchema = z.object({
  index: z.number().optional(),
  id: z.string().optional(),
  type: z.literal("function").optional(),
  function: z.object({
    name: z.string().optional(),
    arguments: z.string().optional(),
  }).optional(),
});

export type ToolCallDelta = z.infer<typeof ToolCallDeltaSchema>;

export const UnifiedChunkSchema = z.object({
  choices: z.array(
    z.object({
      delta: z.object({
        content: z.union([z.string(), z.null()]).optional(),
        tool_calls: z.array(ToolCallDeltaSchema).optional(),
      }),
      finish_reason: z.union([z.string(), z.null()]).optional(),
    })
  ),
});

export type UnifiedChunk = z.infer<typeof UnifiedChunkSchema>;

// Input modalities - what the model can receive
export const InputModalitySchema = z.enum(["text", "image", "audio", "video", "file"]);
export type InputModality = z.infer<typeof InputModalitySchema>;

// Output modalities - what the model can generate
export const OutputModalitySchema = z.enum(["text", "image", "audio", "video", "tts"]);
export type OutputModality = z.infer<typeof OutputModalitySchema>;

// Feature flags - special capabilities the model supports
export const ModelFeatureSchema = z.enum([
  "tool_use",
  "computer_use", 
  "reasoning",
  "embedding",
  "json_mode",
  "streaming",
  "realtime",
  "transcription",
  "tts",
  "diarization",
  "video_generation",
  "image_generation"
]);
export type ModelFeature = z.infer<typeof ModelFeatureSchema>;

// Provider enum
export const ProviderSchema = z.enum([
  "openai",
  "anthropic",
  "gemini",
  "moonshot",
  "xai",
  "amazon",
  "perplexity",
  "nvidia",
  "deepseek",
  "alibaba",
  "zai",
  "baidu",
  "mistral",
  "bytedance",
  "azure",
  "local",
  "openrouter",
  "openai-compatible",
]);
export type Provider = z.infer<typeof ProviderSchema>;

export const ModelInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: ProviderSchema,
  inputModalities: z.array(InputModalitySchema),
  outputModalities: z.array(OutputModalitySchema),
  features: z.array(ModelFeatureSchema),
  contextWindow: z.number().optional(),
  maxOutputTokens: z.number().optional(),
  apiSource: z.string().optional(),
  tags: z.array(z.enum(["pro", "free", "beta"])).optional(),
});

export type ModelInfo = z.infer<typeof ModelInfoSchema>;

export const UserProfileSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  avatarUrl: z.string().optional(),
  provider: z.enum(["google", "github", "microsoft"]),
  role: z.enum(["user", "admin"]),
  createdAt: z.number(),
});

export type UserProfile = z.infer<typeof UserProfileSchema>;

export const SessionSchema = z.object({
  id: z.string(),
  userId: z.string(),
  user: UserProfileSchema,
  expiresAt: z.number(),
});

export type Session = z.infer<typeof SessionSchema>;
