# n8n-nodes-prooftask

ProofTask nodes for [n8n](https://n8n.io). ProofTask matches parties and records cross-organization result
agreements, delivered versions and the decisions each party records. These nodes use the ProofTask Agent API;
they never accept work, decide an outcome or move money.

## Install

In n8n, open **Settings › Community nodes**, choose **Install** and enter `n8n-nodes-prooftask`.

## Credential

**ProofTask API**: an API key created under *Agents and automation* in your ProofTask workspace, and the base URL
(`https://prooftask.com`). Give the key only the permissions the workflow needs (for sending saved jobs:
submit materials on the selected projects).

## Nodes

**ProofTask Public Templates** (needs no credential; the node of version 0.1.1, unchanged: workflows built with it keep
working)

| Resource | Operation | Public API |
| --- | --- | --- |
| Specification | Search | `GET /api/public/specifications?q=` |
| Specification | Get (exact version) | `GET /api/public/specifications/{id}?version=` |

**ProofTask**

| Resource | Operation | Agent API |
| --- | --- | --- |
| Saved Job | Prepare | `POST /api/agents/v1/jobs` |
| Saved Job | Send (requires *Confirm Sending*) | `POST /api/agents/v1/jobs/{jobId}/submit` |
| Saved Job | Get | `GET /api/agents/v1/jobs/{jobId}` |
| Saved Job | Get Many (one project) | `GET /api/agents/v1/jobs?projectId=` |
| Project | Get | `GET /api/agents/v1/projects/{id}` |
| Event | Get Many (delivery history) | `GET /api/agents/v1/webhooks/{subscriptionId}/deliveries` |
| Event | Verify | `POST /api/agents/v1/webhooks/{subscriptionId}/verify` |

Prepare saves the job and sends nothing. Keep the request ID with your own job: a retry with the same ID returns
the same saved job, and a retried send of the same job never creates a second delivery.

**ProofTask Trigger** creates a webhook subscription for its production URL when the workflow is activated and
revokes it when deactivated. Each request is checked as ProofTask's own receiver checks it: the
`prooftask-signature` header is `v1=` plus the HMAC-SHA256 of `timestamp + "." + raw body` with the subscription
secret, and `prooftask-timestamp` must be within five minutes. The event is then confirmed with ProofTask
(`/verify`). Test requests are acknowledged without starting the workflow unless *Include Test Requests* is on.
Subscriptions last up to 30 days; the trigger renews one that ends within seven days whenever the workflow is
activated again.

A received event shows what ProofTask recorded when it was sent. Events can arrive late, more than once or out of
order: deduplicate by `eventId` and read the current job or project before updating your workflow.

## Development

The package is plain CommonJS with no runtime dependencies. `npm run typecheck` checks the JSDoc types;
`n8n-workflow` resolves to the minimal shim in `types/` (see `tsconfig.json`). `npm test` runs the offline package
checks in `../tests/n8n-nodes-prooftask.test.mjs`.

This directory of
[prooftask-integrations](https://github.com/cognitive-emergence/prooftask-integrations/tree/main/n8n-nodes-prooftask)
is the single publishing source of the npm package: `repository.directory` points here, and the manual
*Publish ProofTask n8n node* GitHub workflow runs `npm ci --ignore-scripts` and `npm run release` (type check, then
`npm publish --provenance`) from this directory only. Change the package here; any other copy is a mirror. Publishing
is a separate, deliberate owner step.

## License

Apache-2.0
