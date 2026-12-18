import { describe, expect, it } from "vitest";
import runs from "../../fixtures/runs.json";
import policy from "../../fixtures/policy.json";
import schema from "../../fixtures/schema.json";
import cases from "../../fixtures/evals.json";
import expected from "../../fixtures/expected.json";
import { analyze, runSuite, validate } from "./engine";
import type { Case, Run } from "./types";

describe("parity with the Python engine", () => {
  for (const run of runs as Run[]) {
    it(`run ${run.id}`, () => {
      const a = analyze(run, policy, schema);
      const want = (expected.runs as any)[run.id];
      expect(a.findings.map((f) => `${f.rule}:${f.severity}:${f.step}:${f.detail}`).sort()).toEqual(want.findings);
      expect(a.triage.failure).toBe(want.failure);
      expect(a.triage.stats.models).toEqual(want.stats.models);
      expect(a.triage.stats.fell_back).toBe(want.stats.fell_back);
      expect(a.triage.stats.tool_calls).toBe(want.stats.tool_calls);
      expect(a.triage.stats.input_tokens).toBe(want.stats.input_tokens);
      expect(a.triage.stats.cache_hit_rate).toBeCloseTo(want.stats.cache_hit_rate, 3);
    });
  }
  it("eval suite", () => {
    const res = runSuite(cases as Case[], runs as Run[], { policy, schema });
    const got = Object.fromEntries(res.cases.map((c) => [c.case, c.results.map((r) => [r.type, r.passed, r.reason])]));
    expect(got).toEqual(expected.evals);
  });
});

describe("validate", () => {
  it("matches the Python messages", () => {
    const s = { type: "object", required: ["a"], properties: { a: { type: "integer", minimum: 1 }, b: { enum: ["x"] } } };
    expect(validate({ a: 2, b: "x" }, s)).toEqual([]);
    expect(validate({}, s)).toEqual(["$.a: missing"]);
    expect(validate({ a: 0 }, s)).toEqual(["$.a: below minimum 1"]);
    expect(validate({ a: 1.5 }, s)).toEqual(["$.a: expected integer"]);
    expect(validate({ a: 1, b: "y" }, s)).toEqual(["$.b: not in enum"]);
  });
});
