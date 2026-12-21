# ProofTask delivery verification for Dify

Check which evidence references are missing before handing work to a reviewer. This free tool uses four pinned public ProofTask checklists. No account, API key or model is needed.

## Setup

Install the package in Dify Plugins. Allow outbound HTTPS to `prooftask.com` on port 443. In a Workflow, add a Tool node, choose ProofTask → Delivery verification, then select Customer support v4, Website v3, Software v3 or Business automation v3. Choose a template only if its scope matches your agreement.

## Usage

1. Set Evidence references to `{}` to see IDs and evidence requirements in the JSON output.
2. Connect a trusted upstream step that produces an object serialized as a JSON string. For Customer support v4, try `{"handoff":"report-r2"}`. Use opaque labels. Never include secrets or customer records. Add any agreed optional IDs as a JSON array such as `["defect-period"]`.
3. Branch on the tool's text output. On `HOLD`, show the reviewer the JSON field `missing`. On `READY_FOR_REVIEW`, ask the buyer to inspect the actual evidence and version. On any tool error stop and retry after checking connectivity and input IDs.

Before using any criteria, the tool recomputes the SHA-256 digest of the public template content and stops if it differs from the locally pinned value.

Only the presence of nonblank references is checked. The tool cannot validate file contents, confirm work, or approve a delivery. It only reads public templates. Dify may keep workflow inputs in run logs. See [privacy](PRIVACY.md).

[Source code](https://github.com/cognitive-emergence/prooftask-integrations/tree/main/dify/prooftask) · [Public templates](https://prooftask.com/specifications) · Support at support@prooftask.com
