"""Acceptance criteria for runs. Each criterion is {"type": ..., ...} and returns (passed, reason).

A judge is any function (run, rubric) -> (passed, reason). The default is a
deterministic keyword rubric, so evals are repeatable in CI. Swap in a model
judge by passing judge=... to run_eval.
"""
import json

from .guard import check_all
from .triage import stats


def _last_output(run):
    for s in reversed(run["steps"]):
        if s["kind"] == "output":
            return s.get("content", "")
    return ""


def keyword_judge(run, rubric):
    text = _last_output(run).lower()
    missing = [w for w in rubric.get("must_mention", []) if w.lower() not in text]
    banned = [w for w in rubric.get("must_not_mention", []) if w.lower() in text]
    if missing or banned:
        return False, f"missing {missing} banned {banned}"
    return True, "rubric met"


def check_criterion(run, c, ctx, judge):
    t = c["type"]
    if t == "no_findings":
        found = check_all(run, ctx["policy"], ctx["schema"])
        return (not found, "clean" if not found else f"{len(found)} findings")
    if t == "tool_called":
        n = sum(1 for s in run["steps"] if s["kind"] == "tool_call" and s.get("tool") == c["tool"])
        return (n > 0, f"{c['tool']} called {n}x")
    if t == "tool_not_called":
        n = sum(1 for s in run["steps"] if s["kind"] == "tool_call" and s.get("tool") == c["tool"])
        return (n == 0, f"{c['tool']} called {n}x")
    if t == "max_tool_calls":
        n = stats(run)["tool_calls"]
        return (n <= c["limit"], f"{n} tool calls, limit {c['limit']}")
    if t == "max_tokens":
        st = stats(run)
        total = st["input_tokens"] + st["output_tokens"]
        return (total <= c["limit"], f"{total} tokens, limit {c['limit']}")
    if t == "output_field":
        try:
            data = json.loads(_last_output(run))
        except ValueError:
            return False, "output is not JSON"
        return (data.get(c["field"]) == c["equals"], f"{c['field']}={data.get(c['field'])!r}")
    if t == "judge":
        return judge(run, c["rubric"])
    return False, f"unknown criterion {t}"


def run_eval(case, runs_by_id, ctx, judge=keyword_judge):
    run = runs_by_id.get(case["run_id"])
    if run is None:
        return {"case": case["id"], "passed": False, "results": [{"passed": False, "reason": "run not found"}]}
    results = []
    for c in case["criteria"]:
        ok, reason = check_criterion(run, c, ctx, judge)
        results.append({"type": c["type"], "passed": ok, "reason": reason})
    return {"case": case["id"], "passed": all(r["passed"] for r in results), "results": results}


def run_suite(cases, runs, ctx, judge=keyword_judge):
    by_id = {r["id"]: r for r in runs}
    out = [run_eval(c, by_id, ctx, judge) for c in cases]
    passed = sum(1 for r in out if r["passed"])
    return {"passed": passed, "total": len(out), "pass_rate": round(passed / len(out), 3) if out else 0.0, "cases": out}
