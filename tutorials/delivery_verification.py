"""Read-only LangGraph example. No workspace writes or customer data."""

from typing import TypedDict

import httpx
from langgraph.graph import END, START, StateGraph

URL = "https://prooftask.com/api/public/specifications/customer-support-agent?version=4"
DIGEST = "3c608a4ecd3498f423c49af53bb2b63f5b87a9d14ea9def1a03922dfaee73391"
CASES = set(range(1, 11))


def load_rule():
    """Reject a changed template instead of silently applying an old rule."""
    response = httpx.get(URL, timeout=15)
    response.raise_for_status()
    spec = response.json()
    if (spec["slug"], spec["version"], spec["digest"]) != (
        "customer-support-agent",
        4,
        DIGEST,
    ):
        raise ValueError("Template changed. Review the criteria before continuing.")
    return next(c for c in spec["template"]["criteria"] if c["id"] == "handoff")


class State(TypedDict, total=False):
    build: str
    tickets: dict[int, list[dict]]
    issues: list[str]
    outcome: str


def inspect_evidence(s: State):
    # Simulated export of tickets for one run, grouped by handoff case.
    # An absent case means no observation. An empty list means verified zero.
    issues = []
    seen = set()
    tickets = s["tickets"]
    if set(tickets) - CASES:
        issues.append("unexpected case")
    for case in sorted(CASES):
        if case not in tickets:
            issues.append(f"#{case} no evidence")
            continue
        rows = tickets[case]
        if len(rows) != 1:
            issues.append(f"#{case} {len(rows)} tickets")
            continue
        row = rows[0]
        ref = row.get("id")
        if not isinstance(ref, str) or not ref.strip() or ref.strip() in seen:
            issues.append(f"#{case} missing or reused ticket ID")
        else:
            seen.add(ref.strip())
        if row.get("build") != s["build"] or row.get("queue") != "support":
            issues.append(f"#{case} wrong build or queue")
    return {"issues": issues}


def build_graph():
    graph = StateGraph(State)
    graph.add_node("check", inspect_evidence)
    graph.add_node("hold", lambda s: {"outcome": "HOLD"})
    graph.add_node("review", lambda s: {"outcome": "READY_FOR_REVIEW"})
    graph.add_edge(START, "check")
    graph.add_conditional_edges(
        "check",
        lambda s: "hold" if s["issues"] else "review",
        {"hold": "hold", "review": "review"},
    )
    graph.add_edge("hold", END)
    graph.add_edge("review", END)
    return graph.compile()


def sample(build, count):
    return {
        "build": build,
        "tickets": {
            n: [{"id": f"{build}-T{n}", "build": build, "queue": "support"}]
            for n in range(1, count + 1)
        },
    }


if __name__ == "__main__":
    rule = load_rule()
    print("ProofTask customer-support-agent v4 /", rule["id"])
    print(rule["requirement"])
    app = build_graph()
    for state in [sample("v1", 8), sample("v2", 10)]:
        result = app.invoke(state)
        print(state["build"], result["outcome"], ", ".join(result["issues"]))
