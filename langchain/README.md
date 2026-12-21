# ProofTask delivery verification for LangChain and LangGraph

Check which evidence references are missing before a human reviews a delivery. No API key, model or ProofTask account is needed. Python 3.10 or later.

## Install from PyPI

```sh
python -m pip install "langchain-prooftask>=0.1.1"
```

To run the [graph examples](https://github.com/cognitive-emergence/prooftask-integrations/tree/main/tutorials), also install `langgraph>=1,<2`.

### Install from source

```sh
python -m pip install "langchain-prooftask @ git+https://github.com/cognitive-emergence/prooftask-integrations.git@main#subdirectory=langchain"
```

## Use as a LangChain tool

```python
from langchain_prooftask import ProofTaskDeliveryTool

tool = ProofTaskDeliveryTool()
print(tool.invoke({"scenario": "chatbot", "evidence": {"handoff": "ticket-export-r2"}}))
```

Attach the tool to an agent to discover requirements. To enforce the check, run a required graph node with inputs from your own trusted system. [Run the LangGraph example](https://github.com/cognitive-emergence/prooftask-integrations/tree/main/tutorials) with LangGraph 1.x.

| Scenario | Public template |
| --- | --- |
| chatbot | customer-support-agent v4 |
| website | website-build v3 |
| software | software-implementation v3 |
| n8n | business-automation v3 |

Start with empty evidence to see criterion IDs and requirements. Supply an object of criterion IDs and nonblank reference labels. Use the optional argument to add optional IDs from the agreement. Before using any criteria, the tool recomputes the SHA-256 digest of the public template content and stops if it differs from the locally pinned value. It does not authenticate evidence.

On HOLD, collect the missing references. On READY_FOR_REVIEW, verify the underlying results, the exact build and the buyer's decision. Invalid input or template failures raise an error. Stop the workflow on error. Use this tool only if the pinned checklist matches the agreement.

Only the preset slug and version go to prooftask.com via HTTPS. No evidence is submitted or retrieved. Models, application logs and tracing may record inputs. Avoid sensitive values. To record a real review, see the [authorized workspace guide](https://prooftask.com/developers/verifiable-acceptance/mcp).

From this directory, install with `python -m pip install ".[test]"` and run `python -m pytest tests`. Integration tests call the public API.
