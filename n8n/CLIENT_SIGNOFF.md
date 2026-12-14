# Send a delivery to your client for sign-off from n8n

Import [client-signoff.json](client-signoff.json). You open a form, name the project, add the files for each agreed criterion, check the exact delivery and confirm once. Your client accepts or asks for changes in ProofTask, and you are told when they decide.

This is the starting point for a consultant or freelancer who hands over a few deliveries a month. If your team tracks many deliveries in a Google Sheet, use the [team queue workflow](DELIVERY_LIFECYCLE.md) instead.

| Workflow | What it does | Needed |
| --- | --- | --- |
| [client-signoff.json](client-signoff.json) | The form: gather files, show the delivery, confirm, send, link you to the project | Yes |
| [client-signoff-status.json](client-signoff-status.json) | Checks every 15 minutes and messages you when a client decided | Pick this one or the next |
| [client-signoff-notify.json](client-signoff-notify.json) | Messages you the moment a client decides, through a signed webhook | Needs a public HTTPS n8n URL |

All three are inactive exports with no credentials and no real IDs. They use built-in n8n nodes only. The form workflow has 22 nodes, 19 if you remove the optional workflow export; the scheduled check has 9 and the webhook receiver 10.

Each workflow has one **ProofTask settings** node. Its `baseUrl` is the ProofTask address every request and link uses. Keep `https://prooftask.com` unless ProofTask gave you another address, for example a sandbox; change it there and nowhere else.

In the two notification workflows, the same node has `locale`: the language of the Slack and email messages. Use `en` (default), `zh-CN`, `ja`, `ko`, `ar`, `es` or `pt-BR`, the languages of the ProofTask app; any other value gives English. The wording follows the app's terms (for example 买方 for the client and 结果记录 for the result record in Chinese). The status, the duplicate check, IDs and links are the same in every language, so changing `locale` does not send a decision again. Names, project titles, criterion titles and comments typed by the parties are wrapped in Unicode isolation marks (U+2068 … U+2069), so an Arabic or Hebrew title inside an English sentence, or a Latin name inside an Arabic one, keeps the sentence in order. The marks are invisible in Slack and email; a program that compares message text should strip them first.

## What you need

- An n8n instance, Cloud or self-hosted. The workflows were run on n8n 2.39.8. The form uses the n8n Form Trigger with form pages defined from JSON, so use a current n8n 2.x.
- A ProofTask project that you and your client have both confirmed. The agreement lists the acceptance criteria; the form reads them from the project.
- A project-scoped Agent token with **Submit materials**. A person grants it in ProofTask for exact projects and an expiry; see the [Agent connection guide](https://prooftask.com/developers?utm_source=partner&utm_campaign=n8n_integrations).
- Optional: a Google Drive account for the originals, and Slack or SMTP email for notifications.

## Set up in about five minutes

1. In ProofTask, authorize an Agent for your project with **Submit materials** and copy the token. One token can cover several projects.
2. In n8n, create a **Header Auth** credential: Name `Authorization`, Value `Bearer <token>`. Keep the token in the credential only. Never paste it into a node, a note or an export.
3. Import `client-signoff.json` and select that credential on the four HTTP Request nodes: **Read project**, **Prepare saved job**, **Submit saved job** and **Read project back**.
4. Decide where the original files are kept (next section).
5. Publish the workflow, open the **Send a delivery for sign-off** node and copy its **Production URL**. That is your form. Bookmark it.

The form URL ends in `prooftask-client-signoff` until you change it. Anyone who can open the form and knows one of your project IDs could send a delivery with your token, so set **Form Path** in the form trigger to a private value or turn on **Basic Auth** there.

Use the Production URL, not the editor's test run. n8n keeps a workflow's saved data only for published runs, and this flow relies on that to recognise a repeated run.

## Where the original files are kept

ProofTask stores each file's name, size, SHA-256 and a reference to where the original is. It does not store the file. A reference is an `https://` link or a `urn:` name, without credentials or signed access parameters.

- **Google Drive (default).** On **Keep original in Google Drive**, select your Google Drive credential and a folder that you share with your client. Each uploaded file is stored there and the delivery carries its Drive link. Your client opens the link and can compare the file with the recorded digest. Sharing the folder is your step; the workflow does not change permissions.
- **No extra account.** Deactivate the **Keep original in Google Drive** node (select it and press `D`). Each file is then referenced as `urn:sha256:<digest>`. You send the files to your client yourself, for example by email, and they check them against the digests in ProofTask.

Every reference needs a file with a digest behind it. A link on its own, such as a screen recording page, cannot be a material; attach a file for each criterion and mention the link in your statement.

## Send a delivery

1. Open the form. Paste the project link or ID, and write a short summary for the client (10 to 4000 characters).
2. The next page has one section per criterion of your agreement, with its title, requirement and agreed evidence. For each one, write what shows it is done and add one to twenty files.
3. n8n computes each file's size and SHA-256 from the uploaded bytes, stores the originals, and saves the delivery in ProofTask as a job. Nothing has been sent yet.
4. The last page shows exactly that saved job: every statement, file name, size, digest and reference. Choose **Send job … to <client> for sign-off** to send it, or **Do not send**.
5. The result page says **Sent** only after the workflow has read the project back and found this exact delivery. It links to your project page in ProofTask, where you follow the client's review.

### Attach an n8n workflow export

To hand over a workflow that lives on the same n8n, fill the third field on the first page with its ID or URL, and select an **n8n API** credential on **Get workflow from this n8n**. The workflow is exported without credential bindings, pinned data or instance IDs, and you choose which criterion it belongs to. Values typed directly into node parameters are not removed, so keep secrets in credentials. Leave the field empty if you do not use this; the node then never runs and needs no credential.

## What your client sees

Your client opens the project in ProofTask, signs in with their own account and sees the agreement, your summary and the materials for each criterion. They accept, ask for changes or more evidence, or reject. Each decision applies to the exact files you sent. ProofTask issues a signed record that either of you can verify offline.

Sending is not acceptance. A successful run, a notification or a passed deadline is not acceptance either. Only the client's explicit decision counts, and it is not a payment.

## When your client decides

Choose one way to be told. Both read the saved delivery fresh, tie the decision to the exact delivery you sent, and include the client's comments and the project link.

The messages say:

| Status | When | Message |
| --- | --- | --- |
| Accepted, Changes requested, Evidence requested, Rejected | The client recorded that decision on the delivery you sent | The decision, the client's comments with the criteria not met (all criteria for an acceptance) and the project link |
| Agreement ended | The agreement ended by termination: both parties agreed, or a termination request was left unanswered for 14 days and the requesting party recorded that | Which of the two it was, the last delivery you sent (or that none was sent), and that termination is not acceptance |
| Needs your review | Another change to check, such as a concern about or withdrawal of a decision | The state and the project link |
| UNKNOWN | ProofTask could not be read or the answer did not match | What failed; never an acceptance |

For an acceptance, a rejection or an ended agreement the message also gives the result record status read from the project (`recordIssuance`): issued, with its outcome; pending, and whether it waits for a credit that a person with billing access adds in ProofTask; or not issued yet. When the record is issued later, you get one more message saying so. Neither an issued record nor an ended agreement is a payment instruction.

**Scheduled check (works everywhere).** Import [client-signoff-status.json](client-signoff-status.json), select the Header Auth credential on its three HTTP Request nodes, select your Slack credential and channel on **Tell me in Slack** (or activate **Tell me by email** and set an SMTP credential, From and To), then publish. It reads the saved jobs of every project your token covers, so there is nothing else to configure. It only sees deliveries sent as saved jobs (by this form, the team queue or the jobs API); a delivery sent with the standalone prepare and submit adapters (`/developers/n8n/prepare.json`, `submit.json`) creates no saved job, so the check never reports its decision. The webhook receiver below reads saved jobs too; for those projects, read the decision with the `status.json` adapter instead. You get one message per decision. If ProofTask cannot be read, for example because the token expired, you get one message saying the status is UNKNOWN. It never reports acceptance from a failed read, and it never submits, accepts or pays.

**Webhook (immediate).** Import [client-signoff-notify.json](client-signoff-notify.json), select the same credentials and publish. Your n8n needs a public HTTPS address on port 443. Create a subscription for your project with the workflow's Production URL:

```sh
curl -X POST https://prooftask.com/api/agents/v1/webhooks \
  -H "Authorization: Bearer $PROOFTASK_TOKEN" -H "Content-Type: application/json" \
  -d '{"requestId":"<a new UUID v4>","target":"https://<your-n8n>/webhook/prooftask-client-decision","projectIds":["<project ID>"],"eventTypes":["changes.requested","acceptance.decided","record.changed","record.issued","result.state_changed"],"expiresAt":"<UTC time within 30 days>","confirmed":true}'
```

`record.issued` tells you when the result record is issued; `result.state_changed` tells you when the agreement ends by termination (and of other result state changes). Each event only starts a fresh read, so an extra event type never adds a message on its own. There is no ID to paste: ProofTask sends the subscription ID with each event in the `prooftask-subscription-id` header, and the **ProofTask settings** node uses it. Only if a proxy in front of your n8n removes that header, replace `REPLACE_SUBSCRIPTION_ID` there with the returned `wh_…` ID. The workflow sends the exact received bytes and signature to ProofTask for verification before it reads anything, so a forged or altered call is refused. Subscriptions list exact projects and expire within 30 days; see the [project event guide](https://prooftask.com/developers/project-events.md) for renewal. If that is more upkeep than you want, use the scheduled check.

## Send a correction

When the client asked for changes or more evidence, open the same form and enter the same project. The form shows what the client asked, their note on each criterion, and your earlier statements. Criteria the client marked as met keep their earlier files unless you upload new ones; the others need new files. ProofTask ties the revision to the earlier delivery and to the request it answers. You do not copy any ID.

## When a person must act

Some steps belong to a person: a personal signature on the agreement, accepting the agreement in the first place, or resuming a project that someone paused. When the project or the API says so, the form stops, tells you who must do what, and gives the link. Nothing is sent, and the workflow does not try again on its own. Run the form again after the step is done.

## If something goes wrong

- **You closed the page before confirming.** Nothing was sent. Run the form again with the same files; the same saved job comes back.
- **The result says Not sent or Not confirmed.** Run the form again with the same files. It reads the project first. If the delivery did arrive, it tells you it is already with the client and sends nothing; otherwise it returns to the same saved job. It does not create a second one.
- **An earlier unsent draft is out of date, or ProofTask refused the saved job.** The project changed after the delivery was first saved, for example it was paused and resumed. Nothing was sent. Run the form again; the delivery is saved afresh and the old draft stays unsent.
- **Already with the client.** A delivery is waiting for a decision, so the form will not send another. To replace a pending delivery, use ProofTask directly.
- **This token cannot read the project.** The token expired, was revoked, or was not granted for this project. Authorize it again in ProofTask and update the credential.

## Limits and what the flow does not do

- It never accepts, signs, pays or decides anything for your client, and it never submits without your confirmation on the last page.
- One person, one run at a time. Two runs for the same project at the same moment can overwrite each other's saved request identity.
- Each criterion needs one to twenty files, each up to 2 GiB for ProofTask. Your n8n's own upload limits apply first, and large files are held by n8n while the form is open.
- With Google Drive, running the form again uploads a new copy of each file. The delivery keeps the links from the first run, so the extra copies are unused.
- Execution data is not saved after a run finishes. While a form is open, n8n holds the uploaded files and your answers in its database.
- The request identity is kept in the workflow's saved data. Deleting or re-importing the workflow forgets it; ProofTask still refuses to record the same delivery twice for a project that is waiting for the client.
- Each decision is reported once. If Slack or your mail server refuses the message, the run fails in n8n's execution list and that decision is not sent again, so look at failed executions or open the project.
- Saved deliveries are limited to 500 per token.
- ProofTask's availability and pricing apply separately.

## How it was checked

`node --test tests/n8n-client-signoff.test.mjs` covers the mappings, including ended agreements, result record status, every `locale` and the isolation of party-supplied text. `scripts/test-n8n-client-signoff-engine.mjs` runs the published workflows on a real n8n 2.39.8 server against an isolated ProofTask service with separate synthetic buyer and supplier identities, using the six required criteria of the business-automation template. It drives the real form pages and covers a first delivery, a request for changes with its notification, a revision through the same form, acceptance reported for that exact revision, repeated runs, a lost response, a lost request and both human-pause paths. The [recorded run](../evidence/n8n-client-signoff-engine-20261129.json) lists each step.

```sh
PROOFTASK_SOURCE_ROOT=/path/to/prooftask N8N_CLI=/path/to/n8n/bin/n8n \
N8N_SIGNOFF_EVIDENCE=/private/signoff-result.json node scripts/test-n8n-client-signoff-engine.mjs
```

In that run Slack was a local simulation behind the real Slack node, Google Drive was a local stub, and email was not exercised. Real Google and Slack sign-in, n8n Cloud, and delivery to a public webhook have not been verified; try them with a disposable project before relying on them.
