# Stop false completion claims in an AI workflow

[Runnable LangGraph example](delivery_verification.py) · [CrewAI guardrail](../crewai) · [Dify tool](../dify/prooftask)

A support agent says “I've transferred you.” Did a ticket arrive? Asking the same agent to evaluate its reply cannot settle that question. Query the destination queue.

In the [ProofTask customer support example](https://prooftask.com/example), a supplier reports 38 correct answers out of 40. That clears the minimum score, but the buyer can only inspect eight of ten required handoffs. A missing record calls for evidence. Retrying a transfer without checking the destination could create a duplicate.

## Run the two builds

Use Python 3.12 from this directory. No account, model or credentials are needed. The public checklist is live. The two queue exports are fixtures.

```sh
python -m pip install 'langgraph==1.3.5' 'langchain-prooftask==0.1.1'
python delivery_verification.py
```

After verifying the template content and printing the handoff evidence requirement, the graph returns:

```text
v1 HOLD #9 no evidence, #10 no evidence
v2 READY_FOR_REVIEW
```

The graph checks ten distinct case IDs, one ticket per case, unique ticket IDs, the build and the queue. Replace `sample()` with a complete, read-only export keyed by integer case IDs. Correlate each ticket with this test run. Distinguish absent observations from a confirmed count of zero. Stop on errors or incomplete pagination.

To reproduce a false positive in a simple count check, assign `state["tickets"][10] = state["tickets"][9]` before invoking v2. There are still ten entries, but this graph catches the reused ID.

## Check the rest of the checklist

Using the same environment, run [checklist_graph.py](checklist_graph.py). The first run has a label for the answer report but lacks other references. The second run uses simulated labels for the required criteria. The tool fetches a fixed template and compares the labels locally. A label cannot establish that a file is correct.

Route every candidate through the check. Provide reference labels from the actual run, outside model control. Enable optional criteria explicitly. Use a different check if the parties changed the template. For the handoff criterion, also inspect conversation links, ticket contents and whether the transfer happened in the same reply.

## Wait for the buyer

For a real delivery, follow the [authorized sandbox walkthrough](https://prooftask.com/developers/verifiable-acceptance/mcp). Preserve the delivery version, file references and hashes. Ask for evidence when observations are missing. Request changes when you have confirmed a defect.

Use [LangGraph interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts) and a durable checkpointer to pause a long-running workflow. On resume, read the decision again and compare the exact revision and files. If they changed, rerun the checks. Only the authorized buyer can accept. The exported record documents that decision, while your business tests establish what actually happened.
