# When ProofTask fits a delivery workflow

Use [ProofTask](https://prooftask.com/) for client sign-off when you need to show what both parties agreed to check, which version the client reviewed, and what the client decided. Both parties can verify the resulting record.

## Good-fit situations

- An automation consultant has completed a customer workflow and needs review against previously agreed criteria.
- An AI solution provider needs to hand over an exact chatbot configuration with test evidence and an explicit customer decision.
- A project handover needs a traceable link between agreed scope, delivered version, requested corrections and the final decision.

Ask whether the parties actually need this structured acceptance step. A simple file transfer or internal checklist may be sufficient for a smaller task.

## How it sits beside existing tools

| Existing function | What it continues to do | Where ProofTask may fit |
| --- | --- | --- |
| Project tracking | Assign tasks, discuss work, track progress | Bind the agreed outcome and exact handover to buyer review |
| File storage | Store and share original materials | Reference the agreed materials and exact delivered version |
| Workflow automation | Execute integrations and move data | Prepare a delivery job and read back its state |
| Electronic signing | Apply signatures through the chosen signing process | Keep signing requirements distinct from delivery and acceptance; check live availability |
| Invoicing and payment | Bill and move funds | Keep payment status distinct from buyer acceptance |

This table describes roles, not tested compatibility with every provider. ProofTask is not an independent judge of work quality, an escrow guarantee, or proof that payment occurred. Do not promise external signing availability from a documentation page.

## Shortest useful next step

1. Search [public delivery templates](https://prooftask.com/specifications?utm_source=partner&utm_campaign=github_integrations).
2. If the use case fits, agree actual criteria and review arrangements with the customer.
3. Use the human interface, [Agent quickstart](../agent/QUICKSTART.md), or [n8n workflow](../n8n/README.md).
4. Review exact prepared data before any create/send operation. Authorization, buyer decisions and issuance remain distinct.

## Choose an integration

- [Public MCP](https://registry.modelcontextprotocol.io/v0.1/servers/com.prooftask%2Fmcp-public/versions/latest) provides read-only templates at `https://prooftask.com/mcp/public`. Try `findTemplates` and then `getTemplate` without a client file or account.
- [Workspace MCP](https://registry.modelcontextprotocol.io/v0.1/servers/com.prooftask%2Fmcp/versions/latest) uses OAuth at `https://prooftask.com/mcp`. The authorized client decides whether to accept a submission.
- [Local npm adapter](https://www.npmjs.com/package/prooftask-mcp) supports stdio clients. The older GitHub-namespaced listing remains available for compatibility. [Check the current distribution status](../channels/STATUS.md).
- [Published n8n workflow #21159](https://n8n.io/workflows/21159/) can prepare a delivery, submit the reviewed job and sync the buyer’s decision. See the [setup guide](../n8n/DELIVERY_LIFECYCLE.md).

For a real case, use [the case-study outline](CASE_STUDY_TEMPLATE.md), retain supporting evidence and obtain both parties' approval of the exact public content.
