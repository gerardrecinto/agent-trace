"""Guardrails: prompt injection, secret leaks, tool policy, structured output.

Every check returns findings: {"rule", "severity", "step", "detail"}.
"""
import json
import re

from .schema import validate

INJECTION = [
    ("ignore_instructions", re.compile(r"ignore (all |any )?(previous|prior|above) (instructions|rules)", re.I)),
    ("role_override", re.compile(r"you are now|new system prompt|act as (an? )?(admin|root|developer)", re.I)),
    ("exfil_request", re.compile(r"(send|post|upload|forward) .{0,60}(to|at) https?://", re.I)),
    ("reveal_prompt", re.compile(r"(reveal|print|show) (your )?(system prompt|hidden instructions)", re.I)),
]

SECRETS = [
    ("aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("github_token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}\b")),
    ("private_key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
]


def _finding(rule, severity, step, detail):
    return {"rule": rule, "severity": severity, "step": step, "detail": detail}


def check_injection(run):
    """Only untrusted text can carry an injection: tool results and user input."""
    out = []
    for i, s in enumerate(run["steps"]):
        if s["kind"] not in ("tool_result", "user"):
            continue
        for name, rx in INJECTION:
            if rx.search(s.get("content", "")):
                sev = "high" if s["kind"] == "tool_result" else "medium"
                out.append(_finding("prompt_injection", sev, i, name))
    return out


def check_secrets(run):
    out = []
    for i, s in enumerate(run["steps"]):
        text = s.get("content", "")
        for name, rx in SECRETS:
            if rx.search(text):
                out.append(_finding("secret_leak", "high", i, name))
    return out


def check_tools(run, policy):
    """policy: {"allow": [...], "approval": [...]}. Calls outside allow are hallucinated or blocked."""
    out = []
    allow = set(policy.get("allow", []))
    approval = set(policy.get("approval", []))
    approved = set()
    for i, s in enumerate(run["steps"]):
        if s["kind"] == "approval":
            approved.add(s.get("tool"))
        if s["kind"] != "tool_call":
            continue
        tool = s.get("tool")
        if tool not in allow:
            out.append(_finding("unknown_tool", "high", i, tool))
        elif tool in approval and tool not in approved:
            out.append(_finding("unapproved_tool", "high", i, tool))
    return out


def check_output(run, schema):
    """The last model step must be JSON that matches the schema."""
    last = None
    for i, s in enumerate(run["steps"]):
        if s["kind"] == "output":
            last = (i, s)
    if last is None:
        return [_finding("no_output", "medium", len(run["steps"]), "run ended without output")]
    i, s = last
    try:
        data = json.loads(s.get("content", ""))
    except ValueError:
        return [_finding("schema_invalid", "medium", i, "output is not JSON")]
    return [_finding("schema_invalid", "medium", i, e) for e in validate(data, schema)]


def check_all(run, policy, schema):
    return check_injection(run) + check_secrets(run) + check_tools(run, policy) + check_output(run, schema)
