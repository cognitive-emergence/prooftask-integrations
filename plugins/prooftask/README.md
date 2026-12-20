# ProofTask

Turn a client handoff into tests that both sides can repeat. Find a public checklist, compare it with the evidence for a specific build and draft a focused request for changes. The reviewer keeps control of the decision.

## Try it

- “Draft acceptance tests for an AI support agent. How do we prove a human received the ticket?”
- “Use the n8n checklist. Our agreement allows one CRM record per lead. Build B7 made two after a retry. What should we retest?”
- “Use the website checklist. The form shows success but nobody checked the inbox. What is still unverified?”

For the last example, keep inbox delivery unverified. Send a synthetic inquiry in the agreed test environment and ask the recipient to match its reference to a redacted receipt. Record which build was tested.

## How it works

Add the plugin and enable its ProofTask connector. Public lookup needs no ProofTask account or API key. The delivery-review skill can also work from terms you supply in the conversation. It separates proposed targets from agreed conditions and keeps the earlier finding when a revision arrives.

## Data and limits

The connector reads public templates, public result status for a disclosed identifier and verification metadata. Use generic search terms and redacted evidence. The skill instructs the assistant to keep evidence out of public tool arguments. This plugin cannot open private projects, approve work, send messages or make payments. Public metadata alone cannot establish the quality of a delivery.

[Example review](https://prooftask.com/example) · [MCP documentation](https://prooftask.com/developers#remote-mcp) · [Privacy policy](https://prooftask.com/privacy) · [Service terms](https://prooftask.com/service) · [Support](https://prooftask.com/support)

The plugin files in this folder are available under the MIT license. ProofTask trademarks and the hosted service remain separate.
