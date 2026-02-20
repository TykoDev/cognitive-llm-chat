import { assertEquals } from "@std/assert";

Deno.test("LoopLM JSD computation", () => {
  // Test the JSD computation logic directly
  function computeJSD(p: number[], q: number[]): number {
    const eps = 1e-10;
    const pSum = p.reduce((a, b) => a + b, 0);
    const qSum = q.reduce((a, b) => a + b, 0);

    let jsd = 0;
    for (let i = 0; i < Math.min(p.length, q.length); i++) {
      const pi = Math.max(p[i] / pSum, eps);
      const qi = Math.max(q[i] / qSum, eps);
      const mi = 0.5 * (pi + qi);
      jsd += 0.5 * (pi * Math.log(pi / mi) + qi * Math.log(qi / mi));
    }
    return jsd;
  }

  // Identical distributions should have JSD = 0
  const p = [0.1, 0.2, 0.3, 0.4];
  const jsdSame = computeJSD(p, p);
  assertEquals(Math.abs(jsdSame) < 1e-6, true);

  // Different distributions should have JSD > 0
  const q = [0.4, 0.3, 0.2, 0.1];
  const jsdDiff = computeJSD(p, q);
  assertEquals(jsdDiff > 0, true);

  // JSD should be symmetric
  const jsdReverse = computeJSD(q, p);
  assertEquals(Math.abs(jsdDiff - jsdReverse) < 1e-10, true);
});

Deno.test("LoopLM effective depth calculation", () => {
  // prelude (10 layers) + loops * recurrent (13 layers) + coda (9 layers)
  const prelude = 10;
  const recurrentPerLoop = 13;
  const coda = 9;

  assertEquals(prelude + 1 * recurrentPerLoop + coda, 32); // 1 loop
  assertEquals(prelude + 3 * recurrentPerLoop + coda, 58); // 3 loops
  assertEquals(prelude + 5 * recurrentPerLoop + coda, 84); // 5 loops
});

Deno.test("LoopLM convergence detection", () => {
  const threshold = 0.01;
  const jsdValues = [0.5, 0.15, 0.03, 0.008];

  let convergedAt: number | null = null;
  for (let i = 0; i < jsdValues.length; i++) {
    if (jsdValues[i] < threshold) {
      convergedAt = i;
      break;
    }
  }

  assertEquals(convergedAt, 3);
  assertEquals(jsdValues[convergedAt!] < threshold, true);
});
