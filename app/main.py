import json
import os
from pathlib import Path
from typing import List, Literal, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .evals import run_suite
from .guard import check_all
from .store import Store
from .triage import triage

CONFIG = Path(os.environ.get("AGENT_TRACE_CONFIG", Path(__file__).resolve().parent.parent / "fixtures"))


class Step(BaseModel):
    kind: Literal["user", "prompt", "tool_call", "tool_result", "approval", "output"]
    content: str = ""
    tool: Optional[str] = None
    model: Optional[str] = None
    error: bool = False
    input_tokens: int = Field(0, ge=0)
    output_tokens: int = Field(0, ge=0)
    cached_tokens: int = Field(0, ge=0)


class Run(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    task: str = ""
    steps: List[Step] = Field(min_length=1, max_length=500)


class Criterion(BaseModel):
    model_config = {"extra": "allow"}
    type: str


class Case(BaseModel):
    id: str
    run_id: str
    criteria: List[Criterion] = Field(min_length=1)


def _load(name):
    return json.loads((CONFIG / name).read_text())


def create_app(db_path=None, seed=None):
    store = Store(db_path or os.environ.get("AGENT_TRACE_DB", ":memory:"))
    policy, schema = _load("policy.json"), _load("schema.json")
    if (seed if seed is not None else os.environ.get("AGENT_TRACE_SEED") == "1") and store.count_runs() == 0:
        for r in _load("runs.json"):
            store.add_run(r)
        for c in _load("evals.json"):
            store.put_case(c)

    app = FastAPI(title="agent-trace", version="0.1.0")
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"], allow_headers=["*"])

    def analyze(run):
        findings = check_all(run, policy, schema)
        return {"run": run, "findings": findings, "triage": triage(run, findings)}

    @app.get("/healthz")
    def healthz():
        return {"ok": True}

    @app.post("/runs", status_code=201)
    def add_run(run: Run):
        body = run.model_dump(exclude_none=True)
        if store.get_run(body["id"]):
            raise HTTPException(409, f"run {body['id']} already exists")
        store.add_run(body)
        return analyze(body)

    @app.get("/runs")
    def list_runs():
        out = []
        for r in store.list_runs():
            a = analyze(r)
            out.append({"id": r["id"], "task": r["task"], "steps": len(r["steps"]),
                        "failure": a["triage"]["failure"], "findings": len(a["findings"]),
                        "stats": a["triage"]["stats"]})
        return out

    @app.get("/runs/{run_id}")
    def get_run(run_id: str):
        run = store.get_run(run_id)
        if run is None:
            raise HTTPException(404, "run not found")
        return analyze(run)

    @app.post("/cases", status_code=201)
    def add_case(case: Case):
        store.put_case(case.model_dump())
        return case

    @app.post("/evals/run")
    def evals():
        return run_suite(store.list_cases(), store.list_runs(), {"policy": policy, "schema": schema})

    @app.get("/stats")
    def stats():
        runs = store.list_runs()
        analyzed = [analyze(r) for r in runs]
        failed = [a for a in analyzed if a["triage"]["failure"]]
        by_class = {}
        for a in failed:
            k = a["triage"]["failure"]
            by_class[k] = by_class.get(k, 0) + 1
        in_tok = sum(a["triage"]["stats"]["input_tokens"] for a in analyzed)
        return {
            "runs": len(runs),
            "failed": len(failed),
            "by_class": by_class,
            "fallbacks": sum(1 for a in analyzed if a["triage"]["stats"]["fell_back"]),
            "input_tokens": in_tok,
        }

    @app.get("/policy")
    def get_policy():
        return policy

    @app.get("/schema")
    def get_schema():
        return schema

    return app


app = create_app()
