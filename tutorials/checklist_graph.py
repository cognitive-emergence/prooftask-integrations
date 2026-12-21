"""Use the LangChain tool as a mandatory, model-independent LangGraph node."""

from typing import TypedDict

from langchain_prooftask import ProofTaskDeliveryTool
from langgraph.graph import END, START, StateGraph


class State(TypedDict, total=False):
    evidence: dict[str, str]
    missing: list[str]
    outcome: str


tool = ProofTaskDeliveryTool()


def check(state: State):
    report = tool.invoke({"scenario": "chatbot", "evidence": state["evidence"]})
    return {"missing": report["missing"]}


graph = StateGraph(State)
graph.add_node("check", check)
graph.add_node("collect", lambda s: {"outcome": "HOLD"})
graph.add_node("review", lambda s: {"outcome": "READY_FOR_REVIEW"})
graph.add_edge(START, "check")
graph.add_conditional_edges(
    "check",
    lambda s: "collect" if s["missing"] else "review",
    {"collect": "collect", "review": "review"},
)
graph.add_edge("collect", END)
graph.add_edge("review", END)
app = graph.compile()

if __name__ == "__main__":
    partial = {"answer-quality": "scores-r1"}
    complete = {
        k: f"fixture-{k}"
        for k in [
            "answer-quality",
            "misuse",
            "handoff",
            "cost-speed",
            "response-time",
            "logs",
            "handover",
        ]
    }
    for refs in [partial, complete]:
        result = app.invoke({"evidence": refs})
        print(result["outcome"], result["missing"])
