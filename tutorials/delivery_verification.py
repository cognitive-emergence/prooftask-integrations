"""Read-only LangGraph example. No workspace writes or customer data."""

from typing import TypedDict

from langchain_prooftask import check_delivery
from langgraph.graph import END, START, StateGraph

CASES = set(range(1, 11))


def load_rule():
    """Read the handoff evidence requirement after checking the pinned content."""
    return check_delivery("chatbot", {})["evidence_required"]["handoff"]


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
    print("ProofTask customer-support-agent v4 / handoff")
    print(rule)
    app = build_graph()
    for state in [sample("v1", 8), sample("v2", 10)]:
        result = app.invoke(state)
        print(state["build"], result["outcome"], ", ".join(result["issues"]))
