from fastapi.testclient import TestClient

from app.main import create_app

client = TestClient(create_app(seed=True))


def test_list_runs_seeded_with_failure_classes():
    rows = {r["id"]: r for r in client.get("/runs").json()}
    assert len(rows) == 7
    assert rows["r-ok"]["failure"] is None
    assert rows["r-injection"]["failure"] == "prompt_injection"
    assert rows["r-fallback"]["stats"]["fell_back"] is True


def test_get_run_detail_and_404():
    body = client.get("/runs/r-secret").json()
    assert body["triage"]["failure"] == "secret_leak"
    assert client.get("/runs/nope").status_code == 404


def test_post_run_then_duplicate_conflict():
    run = {"id": "new-1", "task": "t", "steps": [{"kind": "output", "content": '{"segment":"a","size":1,"action":"none"}'}]}
    r = client.post("/runs", json=run)
    assert r.status_code == 201 and r.json()["triage"]["failure"] is None
    assert client.post("/runs", json=run).status_code == 409


def test_post_run_rejects_bad_input():
    assert client.post("/runs", json={"id": "", "steps": []}).status_code == 422
    assert client.post("/runs", json={"id": "z", "steps": [{"kind": "bogus"}]}).status_code == 422
    assert client.post("/runs", json={"id": "z", "steps": [{"kind": "user", "input_tokens": -1}]}).status_code == 422


def test_eval_endpoint_and_stats():
    ev = client.post("/evals/run").json()
    assert ev["total"] == 6 and ev["passed"] == 4
    st = client.get("/stats").json()
    assert st["fallbacks"] == 1 and st["by_class"]["prompt_injection"] == 1


def test_unseeded_app_is_empty():
    assert TestClient(create_app(seed=False)).get("/runs").json() == []
