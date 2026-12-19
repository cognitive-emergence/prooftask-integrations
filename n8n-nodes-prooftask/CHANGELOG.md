# Changelog

## 0.2.0

Published on [npm](https://www.npmjs.com/package/n8n-nodes-prooftask/v/0.2.0). From this version the `n8n-nodes-prooftask` directory of
prooftask-integrations is the single publishing source; it replaces the 0.1.1 TypeScript scaffold built with
`@n8n/node-cli`. The package is plain CommonJS with no build step, and `npm run release` type-checks and publishes
with provenance.

Adds the ProofTask API credential, the **ProofTask** node (saved job prepare, send, get and get many; project get;
event history and event verify) and the **ProofTask Trigger** (signed project events). The public template node of
0.1.1 is kept with the same node type (`n8n-nodes-prooftask.prooftask`), resource, operations and parameters, so
existing workflows keep working; only its display name changes to *ProofTask Public Templates*. It still needs no
credential and writes nothing. License: Apache-2.0 (0.1.1 was published under MIT).

## 0.1.1

Public specification search and pinned version reads, published through the GitHub OIDC publisher with provenance.
No private credentials or write operations.

## 0.1.0

Staged candidate, never published.
