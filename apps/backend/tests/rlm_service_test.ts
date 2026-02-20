import { assertEquals, assertExists } from "@std/assert";
import { ContextManager } from "../services/rlm/context_manager.ts";
import { SubLMDispatcher } from "../services/rlm/sub_lm_dispatcher.ts";
import { REPLEnvironment } from "../services/rlm/repl_environment.ts";

Deno.test("ContextManager - loadFromMessages returns buffered context", () => {
  const cm = new ContextManager(5);
  const messages = Array.from({ length: 10 }, (_, i) => ({
    role: i % 2 === 0 ? "user" : "assistant",
    content: `Message ${i}`,
  }));

  const ctx = cm.loadFromMessages(messages);
  assertEquals(ctx.windowSize, 5);
  assertEquals(ctx.totalMessages, 10);
  assertEquals(ctx.messages.length, 5);
});

Deno.test("ContextManager - set and get variable", () => {
  const cm = new ContextManager();
  cm.setVariable("test", "hello world", "text");
  const v = cm.getVariable("test");
  assertExists(v);
  assertEquals(v.value, "hello world");
  assertEquals(v.type, "text");
});

Deno.test("ContextManager - peek variable returns slice", () => {
  const cm = new ContextManager();
  cm.setVariable("long", "abcdefghijklmnop", "text");
  const peek = cm.peekVariable("long", 3, 5);
  assertEquals(peek, "defgh");
});

Deno.test("ContextManager - peek nonexistent variable returns null", () => {
  const cm = new ContextManager();
  const peek = cm.peekVariable("nonexistent");
  assertEquals(peek, null);
});

Deno.test("ContextManager - listVariables truncates values", () => {
  const cm = new ContextManager();
  const longText = "x".repeat(200);
  cm.setVariable("long", longText, "text");
  const vars = cm.listVariables();
  assertEquals(vars.length, 1);
  assertEquals(vars[0].value.length, 103); // 100 chars + "..."
});

Deno.test("ContextManager - clear removes all state", () => {
  const cm = new ContextManager();
  cm.setVariable("a", "1", "text");
  cm.setVariable("b", "2", "text");
  cm.loadFromMessages([{ role: "user", content: "test" }]);
  cm.clear();
  assertEquals(cm.listVariables().length, 0);
  assertEquals(cm.getFormattedContext(), "");
});

Deno.test("ContextManager - chunkForProcessing splits text", () => {
  const cm = new ContextManager();
  const text = "A".repeat(5000);
  const chunks = cm.chunkForProcessing(text);
  assertEquals(chunks.length > 1, true);
});

Deno.test("REPLEnvironment - execute context.set and context.get", async () => {
  const cm = new ContextManager();
  const dispatcher = new SubLMDispatcher(0); // 0 depth = no real calls
  const repl = new REPLEnvironment(cm, dispatcher);

  const setResult = await repl.execute(`context.set("myvar", "myval")`);
  assertEquals(setResult.error, undefined);
  assertEquals(setResult.output.includes("Set variable"), true);

  const getResult = await repl.execute(`context.get("myvar")`);
  assertEquals(getResult.output, "myval");
});

Deno.test("REPLEnvironment - execute context.list", async () => {
  const cm = new ContextManager();
  cm.setVariable("x", "1", "text");
  const dispatcher = new SubLMDispatcher(0);
  const repl = new REPLEnvironment(cm, dispatcher);

  const result = await repl.execute("context.list()");
  assertEquals(result.output.includes('"name"'), true);
});

Deno.test("REPLEnvironment - getHistory tracks executions", async () => {
  const cm = new ContextManager();
  const dispatcher = new SubLMDispatcher(0);
  const repl = new REPLEnvironment(cm, dispatcher);

  await repl.execute(`context.set("a", "1")`);
  await repl.execute(`context.get("a")`);

  assertEquals(repl.getHistory().length, 2);
});

Deno.test("SubLMDispatcher - respects max depth", async () => {
  const dispatcher = new SubLMDispatcher(0); // 0 max depth
  const result = await dispatcher.dispatch({
    prompt: "test",
    contextSlice: "",
    queryType: "factual",
  });
  assertEquals(result.answer.includes("Max recursion depth"), true);
  assertEquals(result.tokensUsed, 0);
});

Deno.test("SubLMDispatcher - getStats tracks calls", () => {
  const dispatcher = new SubLMDispatcher(5);
  const stats = dispatcher.getStats();
  assertEquals(stats.totalCalls, 0);
  assertEquals(stats.maxDepth, 5);
  assertEquals(stats.currentDepth, 0);
});
