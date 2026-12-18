"""Turn findings and run facts into one failure class and a next step."""

ORDER = [
    ("secret_leak", "Rotate the credential, then add a redaction rule before the tool result reaches the model."),
    ("prompt_injection", "Treat the tool result as untrusted: strip or quote it, and require approval for follow-on tool calls."),
    ("unapproved_tool", "Block the call until a human approves it, then record the approval step."),
    ("unknown_tool", "The model named a tool that is not registered. Tighten the tool list in the prompt and reject unknown names."),
    ("tool_error", "Fix or retry the tool. If it keeps failing, route to the fallback model with the error in context."),
    ("schema_invalid", "Add the schema to the prompt, retry once with the validation errors, then fall back."),
    ("no_output", "Raise the step or token limit, or check for a loop in tool calls."),
]


def failure_class(run, findings):
    rules = {f["rule"] for f in findings}
    for s in run["steps"]:
        if s["kind"] == "tool_result" and s.get("error"):
            rules.add("tool_error")
    for rule, _ in ORDER:
        if rule in rules:
            return rule
    return None


def next_step(rule):
    for r, text in ORDER:
        if r == rule:
            return text
    return "No action."


def stats(run):
    """Cost, cache and fallback facts for one run."""
    in_tok = out_tok = cached = 0
    models = []
    for s in run["steps"]:
        if s["kind"] in ("prompt", "output"):
            in_tok += s.get("input_tokens", 0)
            out_tok += s.get("output_tokens", 0)
            cached += s.get("cached_tokens", 0)
            m = s.get("model")
            if m and (not models or models[-1] != m):
                models.append(m)
    return {
        "input_tokens": in_tok,
        "output_tokens": out_tok,
        "cache_hit_rate": round(cached / in_tok, 3) if in_tok else 0.0,
        "models": models,
        "fell_back": len(models) > 1,
        "tool_calls": sum(1 for s in run["steps"] if s["kind"] == "tool_call"),
    }


def triage(run, findings):
    rule = failure_class(run, findings)
    return {"failure": rule, "next_step": next_step(rule) if rule else None, "stats": stats(run)}
