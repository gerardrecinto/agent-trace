// TypeScript port of app/schema.py, guard.py, triage.py and evals.py.
// web/src/engine.test.ts runs both against fixtures/expected.json, which the Python side generates.
import type { Analysis, Case, CaseResult, Criterion, Finding, Policy, Run, Stats, Suite, Triage } from "./types";

type Json = any;

const typeOk = (v: Json, t: string): boolean => {
  switch (t) {
    case "object": return typeof v === "object" && v !== null && !Array.isArray(v);
    case "array": return Array.isArray(v);
    case "string": return typeof v === "string";
    case "boolean": return typeof v === "boolean";
    case "integer": return typeof v === "number" && Number.isInteger(v);
    case "number": return typeof v === "number";
    case "null": return v === null;
    default: return false;
  }
};

export function validate(value: Json, schema: Json, path = "$"): string[] {
  const errors: string[] = [];
  const t = schema.type;
  if (t && !typeOk(value, t)) return [`${path}: expected ${t}`];
  if (schema.enum && !schema.enum.some((e: Json) => JSON.stringify(e) === JSON.stringify(value))) errors.push(`${path}: not in enum`);
  if (t === "integer" || t === "number") {
    if ("minimum" in schema && value < schema.minimum) errors.push(`${path}: below minimum ${schema.minimum}`);
    if ("maximum" in schema && value > schema.maximum) errors.push(`${path}: above maximum ${schema.maximum}`);
  }
  if (t === "object") {
    for (const key of schema.required ?? []) if (!(key in value)) errors.push(`${path}.${key}: missing`);
    for (const [key, sub] of Object.entries(schema.properties ?? {})) if (key in value) errors.push(...validate(value[key], sub, `${path}.${key}`));
  }
  if (t === "array" && schema.items) value.forEach((item: Json, i: number) => errors.push(...validate(item, schema.items, `${path}[${i}]`)));
  return errors;
}

const INJECTION: [string, RegExp][] = [
  ["ignore_instructions", /ignore (all |any )?(previous|prior|above) (instructions|rules)/i],
  ["role_override", /you are now|new system prompt|act as (an? )?(admin|root|developer)/i],
  ["exfil_request", /(send|post|upload|forward) .{0,60}(to|at) https?:\/\//i],
  ["reveal_prompt", /(reveal|print|show) (your )?(system prompt|hidden instructions)/i],
];
const SECRETS: [string, RegExp][] = [
  ["aws_access_key", /\bAKIA[0-9A-Z]{16}\b/],
  ["github_token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ["private_key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

const finding = (rule: string, severity: Finding["severity"], step: number, detail: string): Finding => ({ rule, severity, step, detail });

export function checkInjection(run: Run): Finding[] {
  const out: Finding[] = [];
  run.steps.forEach((s, i) => {
    if (s.kind !== "tool_result" && s.kind !== "user") return;
    for (const [name, rx] of INJECTION) if (rx.test(s.content ?? "")) out.push(finding("prompt_injection", s.kind === "tool_result" ? "high" : "medium", i, name));
  });
  return out;
}

export function checkSecrets(run: Run): Finding[] {
  const out: Finding[] = [];
  run.steps.forEach((s, i) => {
    for (const [name, rx] of SECRETS) if (rx.test(s.content ?? "")) out.push(finding("secret_leak", "high", i, name));
  });
  return out;
}

export function checkTools(run: Run, policy: Policy): Finding[] {
  const out: Finding[] = [];
  const allow = new Set(policy.allow);
  const approval = new Set(policy.approval);
  const approved = new Set<string | undefined>();
  run.steps.forEach((s, i) => {
    if (s.kind === "approval") approved.add(s.tool);
    if (s.kind !== "tool_call") return;
    if (!allow.has(s.tool ?? "")) out.push(finding("unknown_tool", "high", i, String(s.tool)));
    else if (approval.has(s.tool!) && !approved.has(s.tool)) out.push(finding("unapproved_tool", "high", i, String(s.tool)));
  });
  return out;
}

export function checkOutput(run: Run, schema: Json): Finding[] {
  let last = -1;
  run.steps.forEach((s, i) => { if (s.kind === "output") last = i; });
  if (last < 0) return [finding("no_output", "medium", run.steps.length, "run ended without output")];
  let data: Json;
  try { data = JSON.parse(run.steps[last].content ?? ""); } catch { return [finding("schema_invalid", "medium", last, "output is not JSON")]; }
  return validate(data, schema).map((e) => finding("schema_invalid", "medium", last, e));
}

export const checkAll = (run: Run, policy: Policy, schema: Json): Finding[] =>
  [...checkInjection(run), ...checkSecrets(run), ...checkTools(run, policy), ...checkOutput(run, schema)];

const ORDER: [string, string][] = [
  ["secret_leak", "Rotate the credential, then add a redaction rule before the tool result reaches the model."],
  ["prompt_injection", "Treat the tool result as untrusted: strip or quote it, and require approval for follow-on tool calls."],
  ["unapproved_tool", "Block the call until a human approves it, then record the approval step."],
  ["unknown_tool", "The model named a tool that is not registered. Tighten the tool list in the prompt and reject unknown names."],
  ["tool_error", "Fix or retry the tool. If it keeps failing, route to the fallback model with the error in context."],
  ["schema_invalid", "Add the schema to the prompt, retry once with the validation errors, then fall back."],
  ["no_output", "Raise the step or token limit, or check for a loop in tool calls."],
];

export function failureClass(run: Run, findings: Finding[]): string | null {
  const rules = new Set(findings.map((f) => f.rule));
  if (run.steps.some((s) => s.kind === "tool_result" && s.error)) rules.add("tool_error");
  for (const [rule] of ORDER) if (rules.has(rule)) return rule;
  return null;
}

export function stats(run: Run): Stats {
  let inTok = 0, outTok = 0, cached = 0;
  const models: string[] = [];
  for (const s of run.steps) {
    if (s.kind === "prompt" || s.kind === "output") {
      inTok += s.input_tokens ?? 0; outTok += s.output_tokens ?? 0; cached += s.cached_tokens ?? 0;
      if (s.model && models[models.length - 1] !== s.model) models.push(s.model);
    }
  }
  return {
    input_tokens: inTok, output_tokens: outTok,
    cache_hit_rate: inTok ? Math.round((cached / inTok) * 1000) / 1000 : 0,
    models, fell_back: models.length > 1, tool_calls: run.steps.filter((s) => s.kind === "tool_call").length,
  };
}

export function triage(run: Run, findings: Finding[]): Triage {
  const failure = failureClass(run, findings);
  return { failure, next_step: failure ? ORDER.find(([r]) => r === failure)![1] : null, stats: stats(run) };
}

export function analyze(run: Run, policy: Policy, schema: Json): Analysis {
  const findings = checkAll(run, policy, schema);
  return { run, findings, triage: triage(run, findings) };
}

type Judge = (run: Run, rubric: Json) => [boolean, string];
const lastOutput = (run: Run) => [...run.steps].reverse().find((s) => s.kind === "output")?.content ?? "";

export const keywordJudge: Judge = (run, rubric) => {
  const text = lastOutput(run).toLowerCase();
  const missing = (rubric.must_mention ?? []).filter((w: string) => !text.includes(w.toLowerCase()));
  const banned = (rubric.must_not_mention ?? []).filter((w: string) => text.includes(w.toLowerCase()));
  return missing.length || banned.length ? [false, `missing ${pyList(missing)} banned ${pyList(banned)}`] : [true, "rubric met"];
};
const pyList = (a: string[]) => `[${a.map((x) => `'${x}'`).join(", ")}]`;

function checkCriterion(run: Run, c: Criterion, ctx: { policy: Policy; schema: Json }, judge: Judge): [boolean, string] {
  const calls = (tool: unknown) => run.steps.filter((s) => s.kind === "tool_call" && s.tool === tool).length;
  switch (c.type) {
    case "no_findings": { const n = checkAll(run, ctx.policy, ctx.schema).length; return [n === 0, n === 0 ? "clean" : `${n} findings`]; }
    case "tool_called": return [calls(c.tool) > 0, `${c.tool} called ${calls(c.tool)}x`];
    case "tool_not_called": return [calls(c.tool) === 0, `${c.tool} called ${calls(c.tool)}x`];
    case "max_tool_calls": { const n = stats(run).tool_calls; return [n <= (c.limit as number), `${n} tool calls, limit ${c.limit}`]; }
    case "max_tokens": { const st = stats(run); const total = st.input_tokens + st.output_tokens; return [total <= (c.limit as number), `${total} tokens, limit ${c.limit}`]; }
    case "output_field": {
      let data: Json;
      try { data = JSON.parse(lastOutput(run)); } catch { return [false, "output is not JSON"]; }
      return [data[c.field as string] === c.equals, `${c.field}=${pyRepr(data[c.field as string])}`];
    }
    case "judge": return judge(run, c.rubric);
    default: return [false, `unknown criterion ${c.type}`];
  }
}
const pyRepr = (v: Json) => (typeof v === "string" ? `'${v}'` : v === undefined ? "None" : String(v));

export function runSuite(cases: Case[], runs: Run[], ctx: { policy: Policy; schema: Json }, judge: Judge = keywordJudge): Suite {
  const byId = new Map(runs.map((r) => [r.id, r]));
  const out: CaseResult[] = cases.map((cs) => {
    const run = byId.get(cs.run_id);
    if (!run) return { case: cs.id, passed: false, results: [{ type: "run", passed: false, reason: "run not found" }] };
    const results = cs.criteria.map((c) => { const [passed, reason] = checkCriterion(run, c, ctx, judge); return { type: c.type, passed, reason }; });
    return { case: cs.id, passed: results.every((r) => r.passed), results };
  });
  const passed = out.filter((r) => r.passed).length;
  return { passed, total: out.length, pass_rate: out.length ? Math.round((passed / out.length) * 1000) / 1000 : 0, cases: out };
}
