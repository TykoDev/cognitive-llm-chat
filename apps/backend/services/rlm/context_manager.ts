import { StoredMessage } from "../db.ts";
import { chunkText } from "../chunking.ts";

export interface ContextVariable {
  name: string;
  value: string;
  type: "text" | "code" | "data" | "summary";
  length: number;
}

export interface BufferedContext {
  messages: StoredMessage[];
  windowSize: number;
  totalMessages: number;
}

/**
 * ContextManager manages the RLM's view of conversation context.
 *
 * It provides a sliding window over recent messages (BufferedChatContext),
 * allows loading/saving named context variables, and handles chunking
 * of large inputs for recursive sub-LM processing.
 */
export class ContextManager {
  private variables: Map<string, ContextVariable> = new Map();
  private buffer: StoredMessage[] = [];
  private windowSize: number;

  constructor(windowSize = 20) {
    this.windowSize = windowSize;
  }

  /**
   * Load conversation context from a thread's message history
   */
  loadFromMessages(messages: StoredMessage[]): BufferedContext {
    this.buffer = messages;
    const window = messages.slice(-this.windowSize);
    return {
      messages: window,
      windowSize: this.windowSize,
      totalMessages: messages.length,
    };
  }

  /**
   * Set a named context variable (like a REPL variable)
   */
  setVariable(name: string, value: string, type: ContextVariable["type"] = "text"): void {
    this.variables.set(name, { name, value, type, length: value.length });
  }

  /**
   * Get a named context variable
   */
  getVariable(name: string): ContextVariable | undefined {
    return this.variables.get(name);
  }

  /**
   * Peek into a context variable (view a slice without loading it all)
   */
  peekVariable(name: string, offset = 0, length = 500): string | null {
    const variable = this.variables.get(name);
    if (!variable) return null;
    return variable.value.slice(offset, offset + length);
  }

  /**
   * List all context variables
   */
  listVariables(): ContextVariable[] {
    return Array.from(this.variables.values()).map((v) => ({
      ...v,
      value: v.value.slice(0, 100) + (v.value.length > 100 ? "..." : ""),
    }));
  }

  /**
   * Chunk a large text for sub-LM processing
   */
  chunkForProcessing(text: string): string[] {
    const chunks = chunkText(text);
    return chunks.map((c) => c.content);
  }

  /**
   * Get the buffered conversation context as a formatted string
   */
  getFormattedContext(): string {
    const window = this.buffer.slice(-this.windowSize);
    return window.map((m) => {
      const content = typeof m.content === "string"
        ? m.content
        : Array.isArray(m.content)
        ? m.content.map((p) => p.text || "").join(" ")
        : "";
      return `[${m.role}]: ${content}`;
    }).join("\n\n");
  }

  /**
   * Clear all context variables
   */
  clear(): void {
    this.variables.clear();
    this.buffer = [];
  }
}
