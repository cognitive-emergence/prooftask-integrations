# ProofTask delivery verification for CrewAI

Install `crewai==1.15.54` on a supported platform and run from this directory. No API key or LLM is needed for the check.

```python
from prooftask_tool import ProofTaskDeliveryTool

tool = ProofTaskDeliveryTool()
report = tool.run(scenario="chatbot", evidence={"handoff": "ticket-export-r2"})
print(report["status"], report["missing"])
```

Use `tools=[tool]` on an Agent to discover requirements. For a mandatory preflight, set `guardrail=evidence_guardrail("chatbot", refs)` from [guardrail.py](guardrail.py) and `guardrail_max_retries=0` on the Task. Bind references from a trusted export for this run. If the guardrail fails, stop and collect evidence before creating a fresh task. Do not let the model fill in missing references or approve a delivery. On success, send the evidence to the buyer for review.

Before using any criteria, the tool recomputes the SHA-256 digest of the public template content and stops if it differs from the locally pinned value.

The tool calls one fixed public ProofTask template over HTTPS. It never transmits reference labels to ProofTask. CrewAI, tracing and model providers may record tool inputs, so use opaque labels. The checklist only checks presence, not file contents or business outcomes. See [supported templates and scope](../langchain/README.md).

Run `python -m pytest test_prooftask_tool.py` with pytest installed.
