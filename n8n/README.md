# n8n delivery handover and acceptance

Start with the [client sign-off form](CLIENT_SIGNOFF.md). Import [client-signoff.json](client-signoff.json), open its form, name the project, add the files for each agreed criterion and confirm once. n8n computes the file digests, the client decides in ProofTask, and a [scheduled check](client-signoff-status.json) or a [signed webhook](client-signoff-notify.json) tells you the decision. There is no spreadsheet to keep and no JSON to write.

| You are | Use | Guide |
| --- | --- | --- |
| A consultant or freelancer sending a few deliveries a month | The client sign-off form (22 nodes; 19 without the optional workflow export) | [CLIENT_SIGNOFF.md](CLIENT_SIGNOFF.md) |
| A team tracking many deliveries in Google Sheets with an internal Slack review | The team queue, [importable workflow #21159](delivery-lifecycle.json) | [DELIVERY_LIFECYCLE.md](DELIVERY_LIFECYCLE.md) |

The team queue, [delivery-lifecycle.json](delivery-lifecycle.json), starts with a three-row demo and includes a read-only queue audit. Both produce CSV lists for recovery work and internal review. It prepares deliveries from Sheet rows, submits the version an operator reviewed and syncs the buyer’s decision back to the same rows. Choose it when several people share one queue and want every revision as a row.

These workflows use built-in n8n nodes and the existing ProofTask API. Import JSON using n8n's import-from-file action. The ProofTask address is set once per workflow: `baseUrl` in its **ProofTask settings** or **Configuration** node (default `https://prooftask.com`). Workflows that send Slack or email messages also have `locale` there (`en` by default; `zh-CN`, `ja`, `ko`, `ar`, `es`, `pt-BR`) for the language of those messages. The three building blocks prepare-job.json, send-job.json and events.json are byte-identical copies of the files the site publishes and use https://prooftask.com directly. All exports are inactive and contain no credentials or real delivery data.

## 1. Try public discovery

Import [discover-templates.json](discover-templates.json) and run it manually. To search for something other than automation, change the value of the `q` query parameter on the **Find delivery templates** node (for example `chatbot`); leave it empty to list every public template. The public catalog supplies versioned templates and completion criteria. No account or Agent grant is needed. This is a read-only starting workflow.

The team queue, [delivery-lifecycle.json](delivery-lifecycle.json), offers optional signed record downloads during manual sync. The [download instructions](DELIVERY_LIFECYCLE.md#download-a-signed-record-during-sync) explain how to enable the default-off setting. The [previous preparation export](../channels/n8n-prepare-client-delivery.json) is available for teams comparing their existing setup.

## 2. Connect an existing delivery

The client sign-off form above covers this for most people. The single-purpose exports below are building blocks for your own workflow.

Open the [Agent connection guide](https://prooftask.com/developers?utm_source=partner&utm_campaign=n8n_integrations). A human chooses the exact projects, actions and expiry. Store `Authorization: Bearer <scoped token>` as an n8n Header Auth credential and select it on every authenticated HTTP Request node. Never paste tokens into Code nodes or exported JSON.

- [prepare-job.json](prepare-job.json): map an existing project, original workflow reference, criterion IDs and actual materials. Create and durably save one UUID request ID before the first run. The API persists the prepared job; save its returned job ID in your own durable task store.
- [send-job.json](send-job.json): load that saved job ID. Set `confirmed: true` only after deliberately reviewing the submission. Keep the same ID on retries; reconcile uncertain outcomes through readback rather than creating another job.
- [events.json](events.json): select the scoped credential and register your HTTPS production webhook through the existing subscription API. The subscription ID arrives with each event in the `prooftask-subscription-id` header; set it by hand only if a proxy removes that header. Verify exact event bytes, then read saved jobs before updating an external task.
- [sync-job-status.json](sync-job-status.json): manually read saved-job results and update the same Google Sheets rows, including already-notified deliveries. Add the documented status columns and configure the original grant and Sheet credentials. It never submits or decides acceptance; failed reads write UNKNOWN. See [setup and acceptance](DELIVERY_LOOP.md#5-sync-the-result-to-the-same-queue).

The receiver's final node is a mapping boundary. Add your actual CRM/task update node, store deduplication identities durably, and reject older sequences. A workflow export cannot supply that external persistence automatically. Rotate or renew subscriptions through the supported API and review current permissions.

## 3. Keep buyer decisions explicit

The buyer reviews the submitted version through their ProofTask link. Requests for changes or evidence need a new reviewed submission. A callback, successful execution or elapsed deadline does not establish acceptance or payment.

## Useful material

- [Automation acceptance guide](https://prooftask.com/guides/automation-acceptance?utm_source=partner&utm_campaign=n8n_integrations)
- [Live project-event guide](https://prooftask.com/developers/project-events.md)
- [Live prepare-job export](https://prooftask.com/developers/n8n/prepare-job.json)
- [Live send-job export](https://prooftask.com/developers/n8n/send-job.json)
- [Live event receiver export](https://prooftask.com/developers/n8n/events.json)

The standalone exports are product snapshots. Check the live version you intend to run and complete the [production acceptance checks](DELIVERY_LOOP.md#production-acceptance) with your own authorized services.
