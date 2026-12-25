# agent-trace

**[Live demo](https://gerardrecinto.github.io/agent-trace/)** runs entirely in your browser, no install.

Trace, guard and eval AI agent runs. Post a run (prompts, tool calls, tool results, output) and get back what went wrong, why, and what to do next.

![agent-trace UI](docs/screenshot.png)

## What it checks

| Check | Catches | Where |
|---|---|---|
| Prompt injection | "ignore previous instructions", exfil requests in tool results (high) or user text (medium) | `app/guard.py` |
| Tool policy | tools not on the allow list (hallucinated), approval-gated tools called with no approval step | `app/guard.py` |
| Structured output | last output is not JSON or breaks the JSON Schema | `app/schema.py` |
| Secret leaks | AWS keys, GitHub tokens, private keys in any step | `app/guard.py` |
| Triage | one failure class per run, ranked by risk, with a next step | `app/triage.py` |
| Cost facts | token totals, cache hit rate, model fallback chain, tool call count | `app/triage.py` |
| Evals | acceptance criteria per run: no findings, tool called, token and tool-call limits, output field, judge | `app/evals.py` |

The eval judge is a plain function `(run, rubric) -> (passed, reason)`. The default is a keyword rubric so results repeat in CI. Pass your own to use a model as judge.

Two of the six sample eval cases fail on purpose (an injected run, a looping run). That is the point of the suite: it should catch them.

## Run it

API (Python 3.10+):

```bash
pip install -r requirements.txt
python -m pytest -q
AGENT_TRACE_SEED=1 uvicorn app.main:app --port 8000
```

UI (Node 20.19+ or 22.12+), pointed at the API:

```bash
cd web
npm install
npm run dev
# open http://localhost:5173/?api=http://localhost:8000
```

Without `?api=` the UI uses the same sample runs in the browser.

## API

| Method | Path | Does |
|---|---|---|
| POST | `/runs` | store a run, return findings and triage (409 on duplicate id, 422 on bad input) |
| GET | `/runs`, `/runs/{id}` | list runs, or one run with findings and triage |
| POST | `/cases` | add an eval case |
| POST | `/evals/run` | run every case, return pass rate and per-criterion reasons |
| GET | `/stats` | run count, failures by class, fallbacks, tokens |
| GET | `/policy`, `/schema` | tool policy and output schema in use |

Runs are stored in SQLite (`AGENT_TRACE_DB=path`, default in memory). Policy and schema load from `fixtures/` or `AGENT_TRACE_CONFIG`.

## One engine, two languages

The checks exist in Python (`app/`) and TypeScript (`web/src/engine.ts`) so the demo can run without a server. `fixtures/expected.json` holds the findings, failure class, stats and eval results from the Python side, and `web/src/engine.test.ts` asserts the TypeScript port produces the same. 19 pytest tests and 9 vitest tests run in CI.

## Limits

- Injection detection is pattern based. It catches the common phrasings and will miss a paraphrase. Treat it as one layer, with approval gates for tools that change things.
- Auth is not built in. Put the API behind your gateway.
- The in-browser demo keeps runs in memory and resets on reload.

MIT
