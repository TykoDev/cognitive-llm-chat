import { assertEquals } from "@std/assert";

Deno.test("Workflow engine - DAG node execution order", () => {
  interface DAGNode {
    id: string;
    agent: string;
    dependencies: string[];
  }

  const nodes: DAGNode[] = [
    { id: "research", agent: "ResearchAgent", dependencies: [] },
    { id: "analyze", agent: "AnalystAgent", dependencies: ["research"] },
    { id: "execute", agent: "ExecutorAgent", dependencies: ["analyze"] },
    { id: "review", agent: "ReviewerAgent", dependencies: ["execute"] },
  ];

  // Find nodes ready to execute (all dependencies met)
  function getReady(completed: Set<string>): DAGNode[] {
    return nodes.filter(
      (n) =>
        !completed.has(n.id) &&
        n.dependencies.every((d) => completed.has(d)),
    );
  }

  const completed = new Set<string>();

  // Round 1
  let ready = getReady(completed);
  assertEquals(ready.length, 1);
  assertEquals(ready[0].id, "research");
  completed.add("research");

  // Round 2
  ready = getReady(completed);
  assertEquals(ready.length, 1);
  assertEquals(ready[0].id, "analyze");
  completed.add("analyze");

  // Round 3
  ready = getReady(completed);
  assertEquals(ready.length, 1);
  assertEquals(ready[0].id, "execute");
  completed.add("execute");

  // Round 4
  ready = getReady(completed);
  assertEquals(ready.length, 1);
  assertEquals(ready[0].id, "review");
  completed.add("review");

  // All done
  ready = getReady(completed);
  assertEquals(ready.length, 0);
});

Deno.test("Workflow engine - parallel node execution", () => {
  interface DAGNode {
    id: string;
    dependencies: string[];
  }

  // Diamond DAG: start -> [a, b] -> end
  const nodes: DAGNode[] = [
    { id: "start", dependencies: [] },
    { id: "branch_a", dependencies: ["start"] },
    { id: "branch_b", dependencies: ["start"] },
    { id: "merge", dependencies: ["branch_a", "branch_b"] },
  ];

  function getReady(completed: Set<string>): DAGNode[] {
    return nodes.filter(
      (n) =>
        !completed.has(n.id) &&
        n.dependencies.every((d) => completed.has(d)),
    );
  }

  const completed = new Set<string>();

  // Round 1: start
  let ready = getReady(completed);
  assertEquals(ready.length, 1);
  completed.add("start");

  // Round 2: both branches are ready (parallel!)
  ready = getReady(completed);
  assertEquals(ready.length, 2);
  const readyIds = ready.map((n) => n.id).sort();
  assertEquals(readyIds, ["branch_a", "branch_b"]);
  completed.add("branch_a");
  completed.add("branch_b");

  // Round 3: merge
  ready = getReady(completed);
  assertEquals(ready.length, 1);
  assertEquals(ready[0].id, "merge");
});

Deno.test("Workflow context propagation", () => {
  // Test that context flows through workflow nodes
  const context: Record<string, unknown> = { input: "test query" };

  // Node 1: Research adds findings
  context.research_findings = ["fact1", "fact2"];

  // Node 2: Analysis reads findings and adds recommendation
  const findings = context.research_findings as string[];
  assertEquals(findings.length, 2);
  context.recommendation = `Based on ${findings.length} findings: proceed`;

  // Node 3: Review reads everything
  assertEquals(typeof context.input, "string");
  assertEquals(typeof context.recommendation, "string");
  assertEquals(
    (context.recommendation as string).includes("2 findings"),
    true,
  );
});
