export type Kind = "user" | "prompt" | "tool_call" | "tool_result" | "approval" | "output";

export interface Step {
  kind: Kind;
  content?: string;
  tool?: string;
  model?: string;
  error?: boolean;
  input_tokens?: number;
  output_tokens?: number;
  cached_tokens?: number;
}
export interface Run { id: string; task?: string; steps: Step[] }
export interface Finding { rule: string; severity: "low" | "medium" | "high"; step: number; detail: string }
export interface Policy { allow: string[]; approval: string[] }
export interface Stats {
  input_tokens: number; output_tokens: number; cache_hit_rate: number;
  models: string[]; fell_back: boolean; tool_calls: number;
}
export interface Triage { failure: string | null; next_step: string | null; stats: Stats }
export interface Criterion { type: string; [k: string]: unknown }
export interface Case { id: string; run_id: string; criteria: Criterion[] }
export interface CaseResult { case: string; passed: boolean; results: { type: string; passed: boolean; reason: string }[] }
export interface Suite { passed: number; total: number; pass_rate: number; cases: CaseResult[] }
export interface Analysis { run: Run; findings: Finding[]; triage: Triage }
