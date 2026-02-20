/**
 * Video Generation Service
 * 
 * Uses OpenAI's Video API (Sora) for video generation.
 * Endpoint: /v1/videos
 * 
 * Supported models: sora-2, sora-2-pro
 * Durations: 4, 8, 12 seconds
 * Resolutions: 720x1280, 1280x720, 1024x1792, 1792x1024
 */

import { getEnv } from "../utils/security.ts";

// Video generation models
const VIDEO_MODELS = ["sora-2", "sora-2-pro"] as const;

// Allowed durations in seconds
const ALLOWED_DURATIONS = [4, 8, 12] as const;

// Allowed resolutions
const ALLOWED_RESOLUTIONS = [
  "720x1280",   // Portrait (9:16)
  "1280x720",   // Landscape (16:9)
  "1024x1792",  // Portrait tall
  "1792x1024",  // Landscape wide
] as const;

export type VideoModel = typeof VIDEO_MODELS[number];
export type VideoDuration = typeof ALLOWED_DURATIONS[number];
export type VideoResolution = typeof ALLOWED_RESOLUTIONS[number];

// Video job status
export type VideoStatus = "queued" | "in_progress" | "completed" | "failed";

export interface VideoJob {
  id: string;
  object: "video";
  model: string;
  status: VideoStatus;
  progress: number;
  created_at: number;
  completed_at?: number;
  expires_at?: number;
  size: string;
  seconds: string;
  prompt: string;
  error?: {
    code: string;
    message: string;
  };
}

export interface CreateVideoRequest {
  /** Text prompt describing the video to generate */
  prompt: string;
  /** Model to use: sora-2 or sora-2-pro */
  model?: VideoModel;
  /** Duration in seconds: 4, 8, or 12 */
  seconds?: VideoDuration;
  /** Resolution: 720x1280, 1280x720, 1024x1792, or 1792x1024 */
  size?: VideoResolution;
}

export interface VideoGenerationResult {
  /** Video job ID for polling */
  jobId: string;
  /** Current status */
  status: VideoStatus;
  /** Progress percentage (0-100) */
  progress: number;
  /** Video URL if completed (base64 data URL or blob URL) */
  videoUrl?: string;
  /** Video blob if completed */
  videoBlob?: Blob;
  /** Error message if failed */
  error?: string;
}

/**
 * Validate video generation request
 */
function validateRequest(req: CreateVideoRequest): void {
  if (!req.prompt || typeof req.prompt !== "string") {
    throw new Error("Missing or invalid 'prompt' field");
  }

  if (req.prompt.length > 2000) {
    throw new Error("Prompt exceeds 2000 character limit");
  }

  if (req.model && !VIDEO_MODELS.includes(req.model)) {
    throw new Error(`Invalid model. Supported: ${VIDEO_MODELS.join(", ")}`);
  }

  if (req.seconds && !ALLOWED_DURATIONS.includes(req.seconds)) {
    throw new Error(`Invalid duration. Supported: ${ALLOWED_DURATIONS.join(", ")} seconds`);
  }

  if (req.size && !ALLOWED_RESOLUTIONS.includes(req.size)) {
    throw new Error(`Invalid resolution. Supported: ${ALLOWED_RESOLUTIONS.join(", ")}`);
  }
}

/**
 * Create a new video generation job
 */
export async function createVideo(req: CreateVideoRequest): Promise<VideoJob> {
  validateRequest(req);

  const apiKey = getEnv("OPENAI_API_KEY");
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY environment variable is required for video generation");
  }

  const model = req.model || "sora-2";
  const seconds = req.seconds || 4;
  const size = req.size || "1280x720"; // Default to landscape

  console.log(`[Video] Creating video: model=${model}, seconds=${seconds}, size=${size}, prompt="${req.prompt.slice(0, 50)}..."`);

  // Use FormData for the request (as shown in OpenAI docs)
  const formData = new FormData();
  formData.append("model", model);
  formData.append("prompt", req.prompt);
  formData.append("seconds", seconds.toString());
  formData.append("size", size);

  const response = await fetch("https://api.openai.com/v1/videos", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
    },
    body: formData,
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error(`[Video] OpenAI API error (${response.status}): ${errorText}`);
    throw new Error(`Video API error (${response.status}): ${errorText}`);
  }

  const job = await response.json() as VideoJob;
  console.log(`[Video] Created job: id=${job.id}, status=${job.status}`);

  return job;
}

/**
 * Get the status of a video generation job
 */
export async function getVideoStatus(videoId: string): Promise<VideoJob> {
  const apiKey = getEnv("OPENAI_API_KEY");
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY environment variable is required");
  }

  const response = await fetch(`https://api.openai.com/v1/videos/${videoId}`, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to get video status (${response.status}): ${errorText}`);
  }

  return await response.json() as VideoJob;
}

/**
 * Download the video content as ArrayBuffer
 */
export async function downloadVideoContent(videoId: string): Promise<ArrayBuffer> {
  const apiKey = getEnv("OPENAI_API_KEY");
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY environment variable is required");
  }

  const response = await fetch(`https://api.openai.com/v1/videos/${videoId}/content`, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to download video (${response.status}): ${errorText}`);
  }

  return await response.arrayBuffer();
}

/**
 * Poll for video completion with timeout
 */
export async function waitForVideoCompletion(
  videoId: string,
  maxWaitMs: number = 300000, // 5 minutes default
  pollIntervalMs: number = 5000 // 5 seconds
): Promise<VideoJob> {
  const startTime = Date.now();

  while (Date.now() - startTime < maxWaitMs) {
    const job = await getVideoStatus(videoId);

    console.log(`[Video] Polling job ${videoId}: status=${job.status}, progress=${job.progress}%`);

    if (job.status === "completed") {
      return job;
    }

    if (job.status === "failed") {
      throw new Error(job.error?.message || "Video generation failed");
    }

    // Wait before next poll
    await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(`Video generation timed out after ${maxWaitMs / 1000} seconds`);
}

/**
 * Generate a video and wait for completion, returning the video data
 */
export async function generateVideo(req: CreateVideoRequest): Promise<{
  job: VideoJob;
  videoData: ArrayBuffer;
}> {
  // Create the video job
  const job = await createVideo(req);

  // Wait for completion
  const completedJob = await waitForVideoCompletion(job.id);

  // Download the video content
  const videoData = await downloadVideoContent(job.id);

  console.log(`[Video] Generated ${videoData.byteLength} bytes of video`);

  return {
    job: completedJob,
    videoData,
  };
}

/**
 * List all video jobs
 */
export async function listVideos(limit?: number): Promise<VideoJob[]> {
  const apiKey = getEnv("OPENAI_API_KEY");
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY environment variable is required");
  }

  const url = new URL("https://api.openai.com/v1/videos");
  if (limit) {
    url.searchParams.set("limit", limit.toString());
  }

  const response = await fetch(url.toString(), {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to list videos (${response.status}): ${errorText}`);
  }

  const data = await response.json();
  return data.data as VideoJob[];
}

/**
 * Delete a video
 */
export async function deleteVideo(videoId: string): Promise<void> {
  const apiKey = getEnv("OPENAI_API_KEY");
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY environment variable is required");
  }

  const response = await fetch(`https://api.openai.com/v1/videos/${videoId}`, {
    method: "DELETE",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to delete video (${response.status}): ${errorText}`);
  }
}

/**
 * Get available video generation info
 */
export function getVideoInfo() {
  return {
    models: [...VIDEO_MODELS],
    durations: [...ALLOWED_DURATIONS],
    resolutions: [...ALLOWED_RESOLUTIONS],
    limits: {
      maxPromptLength: 2000,
    },
  };
}
