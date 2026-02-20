/// <reference lib="deno.unstable" />

import { ContentPart } from "../types.ts";
import { getPool } from "./postgres.ts";
import { getEnv } from "../utils/security.ts";

export interface ChatThread {
  id: string;
  title: string;
  updatedAt: number;
  preview: string;
  modelId?: string;
  userId?: string;
  toolUsage?: string[];
}

export interface StoredMessage {
  role: string;
  content: string | ContentPart[] | null;
  tool_calls?: unknown[];
}

export interface ThreadDetails {
  id: string;
  messages: StoredMessage[];
  createdAt: number;
  modelId?: string;
  userId?: string;
  toolUsage?: string[];
}

// Open the default KV store (hot cache layer)
export const kv = await Deno.openKv();

// Check if PostgreSQL is configured
function isPgEnabled(): boolean {
  return !!getEnv("DATABASE_URL");
}

export async function saveThread(
  id: string,
  messages: StoredMessage[],
  modelId?: string,
  userId?: string,
  toolUsage?: string[],
) {
  const now = Date.now();

  // Generate a title from the first user message
  const firstUserMsg = messages.find((m) => m.role === "user");

  let textContent = "";
  if (firstUserMsg?.content) {
    if (typeof firstUserMsg.content === "string") {
      textContent = firstUserMsg.content;
    } else {
      textContent = firstUserMsg.content.map((p) => p.text || "").join(" ");
    }
  }

  const preview = textContent.slice(0, 50) + "..." || "New Chat";
  const title = textContent.slice(0, 30) || "Chat";

  // Try to get existing meta to preserve title
  const existingMeta = await kv.get<ChatThread>(["thread_meta", id]);

  const threadMeta: ChatThread = {
    id,
    title: existingMeta.value?.title || title,
    updatedAt: now,
    preview,
    modelId: modelId || existingMeta.value?.modelId,
    userId: userId || existingMeta.value?.userId,
    toolUsage: toolUsage || existingMeta.value?.toolUsage,
  };

  const threadDetails: ThreadDetails = {
    id,
    messages,
    createdAt: existingMeta.value ? (await getThread(id))?.createdAt || now : now,
    modelId: modelId || existingMeta.value?.modelId,
    userId: userId || existingMeta.value?.userId,
    toolUsage: toolUsage || existingMeta.value?.toolUsage,
  };

  // Always write to KV (hot cache)
  await kv.set(["thread_meta", id], threadMeta);
  await kv.set(["thread_content", id], threadDetails);

  // Dual-write to PostgreSQL if configured
  if (isPgEnabled()) {
    try {
      const sql = await getPool();
      await sql.begin(async (tx: typeof sql) => {
        // Upsert thread
        await tx`
          INSERT INTO threads (id, user_id, title, model, created_at, updated_at)
          VALUES (${id}, ${userId || null}, ${threadMeta.title}, ${modelId || null}, ${new Date(threadDetails.createdAt).toISOString()}, ${new Date(now).toISOString()})
          ON CONFLICT (id) DO UPDATE SET
            title = EXCLUDED.title,
            model = EXCLUDED.model,
            updated_at = EXCLUDED.updated_at
        `;

        // Delete existing messages for this thread and re-insert
        await tx`DELETE FROM messages WHERE thread_id = ${id}`;

        for (const msg of messages) {
          await tx`
            INSERT INTO messages (thread_id, role, content, tool_calls)
            VALUES (${id}, ${msg.role}, ${JSON.stringify(msg.content)}, ${msg.tool_calls ? JSON.stringify(msg.tool_calls) : null})
          `;
        }
      });
    } catch (error) {
      console.warn("[DB] PostgreSQL write failed, KV still updated:", error);
    }
  }
}

export async function deleteThread(id: string) {
  // Delete from KV
  await kv.delete(["thread_meta", id]);
  await kv.delete(["thread_content", id]);

  // Delete from PostgreSQL if configured
  if (isPgEnabled()) {
    try {
      const sql = await getPool();
      await sql`DELETE FROM threads WHERE id = ${id}`;
    } catch (error) {
      console.warn("[DB] PostgreSQL delete failed:", error);
    }
  }
}

export async function listThreads(): Promise<ChatThread[]> {
  // Try KV first (fast)
  const entries = kv.list<ChatThread>({ prefix: ["thread_meta"] });
  const threads: ChatThread[] = [];
  for await (const entry of entries) {
    threads.push(entry.value);
  }

  if (threads.length > 0) {
    return threads.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  // Fallback to PostgreSQL if KV is empty
  if (isPgEnabled()) {
    try {
      const sql = await getPool();
      const rows = await sql`
        SELECT id, title, model as "modelId",
               EXTRACT(EPOCH FROM updated_at) * 1000 as "updatedAt"
        FROM threads
        ORDER BY updated_at DESC
        LIMIT 100
      `;
      return rows.map((r: Record<string, unknown>) => ({
        id: r.id as string,
        title: (r.title as string) || "Chat",
        updatedAt: Number(r.updatedAt),
        preview: "",
        modelId: r.modelId as string | undefined,
      }));
    } catch (error) {
      console.warn("[DB] PostgreSQL list failed:", error);
    }
  }

  return [];
}

export async function getThread(id: string): Promise<ThreadDetails | null> {
  // Try KV first (fast)
  const result = await kv.get<ThreadDetails>(["thread_content", id]);
  if (result.value) return result.value;

  // Fallback to PostgreSQL
  if (isPgEnabled()) {
    try {
      const sql = await getPool();
      const [thread] = await sql`SELECT * FROM threads WHERE id = ${id}`;
      if (!thread) return null;

      const msgs = await sql`
        SELECT role, content, tool_calls, tool_call_id
        FROM messages
        WHERE thread_id = ${id}
        ORDER BY created_at ASC
      `;

      const threadDetails: ThreadDetails = {
        id,
        messages: msgs.map((m: Record<string, unknown>) => ({
          role: m.role as string,
          content: JSON.parse(m.content as string),
          tool_calls: m.tool_calls ? JSON.parse(m.tool_calls as string) : undefined,
        })),
        createdAt: new Date(thread.created_at as string).getTime(),
        modelId: thread.model as string | undefined,
        userId: thread.user_id as string | undefined,
      };

      // Backfill KV cache
      await kv.set(["thread_content", id], threadDetails);
      return threadDetails;
    } catch (error) {
      console.warn("[DB] PostgreSQL get failed:", error);
    }
  }

  return null;
}
