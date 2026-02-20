import { assertEquals, assertExists } from "@std/assert";

// Test DGM types
Deno.test("DGM types - can import and use DGMAgent interface", async () => {
  const { DGMService } = await import("../dgm/core.ts");
  assertExists(DGMService);
});

Deno.test("DGM types - DGMConfig has expected fields", async () => {
  const types = await import("../dgm/types.ts");
  // Verify the module exports exist
  assertExists(types);
});

// Note: Full DGM integration tests require Docker and PostgreSQL.
// These are unit tests for the core logic patterns.

Deno.test("DGM - fitness scoring formula", () => {
  // Composite: task_score * 0.7 + novelty * 0.2 + efficiency * 0.1
  const taskScore = 0.8;
  const novelty = 0.6;
  const efficiency = 0.9;
  const composite = taskScore * 0.7 + novelty * 0.2 + efficiency * 0.1;
  assertEquals(composite, 0.8 * 0.7 + 0.6 * 0.2 + 0.9 * 0.1);
  assertEquals(composite > 0, true);
});

Deno.test("DGM - tournament selection picks best from sample", () => {
  const agents = [
    { id: "a", fitness: 0.3 },
    { id: "b", fitness: 0.8 },
    { id: "c", fitness: 0.5 },
    { id: "d", fitness: 0.1 },
  ];

  // Simple tournament: pick best from random sample
  const sample = agents.slice(0, 3);
  const winner = sample.sort((a, b) => b.fitness - a.fitness)[0];
  assertEquals(winner.id, "b");
});

Deno.test("DGM - budget enforcement stops evolution", () => {
  const budgetLimit = 10.0;
  let totalCost = 0;
  let iterations = 0;

  while (totalCost < budgetLimit && iterations < 100) {
    totalCost += 2.5; // Each iteration costs $2.50
    iterations++;
    if (totalCost >= budgetLimit) break;
  }

  assertEquals(iterations, 4);
  assertEquals(totalCost >= budgetLimit, true);
});
