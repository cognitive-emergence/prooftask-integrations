"""Run the check on trusted inputs, ignoring the agent's own claims."""

from collections.abc import Callable
from typing import Any

from prooftask_tool import ProofTaskDeliveryTool


def evidence_guardrail(
    scenario: str, evidence: dict[str, str], optional: list[str] | None = None
) -> Callable[[Any], tuple[bool, str]]:
    """Bind a task guardrail to one delivery's evidence snapshot."""
    refs = dict(evidence)
    extra = list(optional or [])
    tool = ProofTaskDeliveryTool()

    def review(output: Any) -> tuple[bool, str]:
        report = tool.run(scenario=scenario, evidence=refs, optional=extra)
        if report["missing"]:
            return False, "Collect evidence for " + ", ".join(report["missing"])
        return True, output.raw

    return review
