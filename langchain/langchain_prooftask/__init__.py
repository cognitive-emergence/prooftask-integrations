"""ProofTask delivery verification for LangChain and LangGraph."""

from typing import Any, Literal

from langchain_core.tools import BaseTool
from pydantic import BaseModel, Field

from .checks import check_delivery


class DeliveryInput(BaseModel):
    """Public template and local evidence references."""

    scenario: Literal["chatbot", "website", "software", "n8n"]
    evidence: dict[str, str] = Field(
        default_factory=dict,
        description="Criterion IDs mapped to local reference labels.",
    )
    optional: list[str] = Field(
        default_factory=list, description="Additional optional criterion IDs in scope."
    )


class ProofTaskDeliveryTool(BaseTool):
    """List evidence requirements and check coverage before buyer review."""

    name: str = "prooftask_delivery_verification"
    description: str = (
        "Check local evidence references against a versioned ProofTask checklist. "
        "Use empty evidence to discover IDs. Never approves delivery."
    )
    args_schema: type[BaseModel] = DeliveryInput

    def _run(
        self,
        scenario: str,
        evidence: dict[str, str] | None = None,
        optional: list[str] | None = None,
    ) -> dict[str, Any]:
        return check_delivery(scenario, {} if evidence is None else evidence, optional)


__all__ = ["ProofTaskDeliveryTool", "check_delivery"]
