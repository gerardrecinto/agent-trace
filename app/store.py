import json
import sqlite3


class Store:
    """Runs and eval cases in SQLite. Pass ':memory:' for tests."""

    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.execute("CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, created INTEGER, body TEXT NOT NULL)")
        self.db.execute("CREATE TABLE IF NOT EXISTS cases (id TEXT PRIMARY KEY, body TEXT NOT NULL)")
        self.db.commit()

    def add_run(self, run):
        cur = self.db.execute("SELECT COALESCE(MAX(created), 0) + 1 FROM runs")
        order = cur.fetchone()[0]
        self.db.execute("INSERT INTO runs (id, created, body) VALUES (?, ?, ?)", (run["id"], order, json.dumps(run)))
        self.db.commit()

    def get_run(self, run_id):
        row = self.db.execute("SELECT body FROM runs WHERE id = ?", (run_id,)).fetchone()
        return json.loads(row[0]) if row else None

    def list_runs(self):
        return [json.loads(r[0]) for r in self.db.execute("SELECT body FROM runs ORDER BY created")]

    def count_runs(self):
        return self.db.execute("SELECT COUNT(*) FROM runs").fetchone()[0]

    def put_case(self, case):
        self.db.execute("INSERT OR REPLACE INTO cases (id, body) VALUES (?, ?)", (case["id"], json.dumps(case)))
        self.db.commit()

    def list_cases(self):
        return [json.loads(r[0]) for r in self.db.execute("SELECT body FROM cases ORDER BY id")]
