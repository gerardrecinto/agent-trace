import runsJson from "../../fixtures/runs.json";
import policyJson from "../../fixtures/policy.json";
import schemaJson from "../../fixtures/schema.json";
import casesJson from "../../fixtures/evals.json";
import { analyze, runSuite } from "./engine";
import type { Analysis, Case, Policy, Run, Suite } from "./types";

export interface Source {
  label: string;
  runs(): Promise<Analysis[]>;
  evals(): Promise<Suite>;
  add(run: Run): Promise<Analysis>;
}

const policy = policyJson as Policy;
const schema = schemaJson as any;

/** Everything runs in the browser with the same fixtures the Python API seeds. */
export function localSource(): Source {
  const runs: Run[] = [...(runsJson as Run[])];
  return {
    label: "in-browser demo",
    runs: async () => runs.map((r) => analyze(r, policy, schema)),
    evals: async () => runSuite(casesJson as Case[], runs, { policy, schema }),
    add: async (run) => {
      const i = runs.findIndex((r) => r.id === run.id);
      if (i >= 0) runs[i] = run; else runs.push(run);
      return analyze(run, policy, schema);
    },
  };
}

/** Same UI against the FastAPI service: open the page with ?api=http://localhost:8000 */
export function apiSource(base: string): Source {
  const get = async (path: string) => {
    const r = await fetch(base + path);
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  };
  return {
    label: `API ${base}`,
    runs: async () => {
      const list: { id: string }[] = await get("/runs");
      return Promise.all(list.map((r) => get(`/runs/${encodeURIComponent(r.id)}`)));
    },
    evals: async () => { const r = await fetch(base + "/evals/run", { method: "POST" }); if (!r.ok) throw new Error(`evals: ${r.status}`); return r.json(); },
    add: async (run) => {
      const r = await fetch(base + "/runs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(run) });
      if (!r.ok) throw new Error(r.status === 409 ? "a run with that id already exists" : `add: ${r.status}`);
      return r.json();
    },
  };
}

export function pickSource(): Source {
  const api = new URLSearchParams(location.search).get("api");
  return api ? apiSource(api.replace(/\/$/, "")) : localSource();
}
