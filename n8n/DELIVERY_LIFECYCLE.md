# Manage client delivery reviews in one n8n workflow (team queue)

This is the team version: a shared Google Sheets queue with an internal Slack review. If you send a few deliveries a month yourself, start with the [client sign-off form](CLIENT_SIGNOFF.md) instead; it needs no Sheet and no hand-written materials.

Import [delivery-lifecycle.json](delivery-lifecycle.json). The same canvas prepares a delivery, submits the saved job after operator review and syncs the buyer’s decision to the original Google Sheets row.

[Replay a completed client sign-off](examples/client-signoff/README.md). A test buyer requested a correction for a duplicate ticket in revision 1, reran the same input on revision 2 and accepted it. The example includes both runnable workflows, the signed record and its offline verification instructions.

## Who it helps and what changes

An automation consultant can track each client delivery revision in Google Sheets. Configure the workflow once and select a mode for each manual run. Submission refreshes the original row. A later sync shows whether review is pending, the buyer requested a correction, the buyer accepted that revision or the status could not be verified. A corrected delivery gets its own row so the earlier review stays with its original version.

For a ready-to-run personal simulation environment, see [Local n8n lab](LOCAL_LAB.md). The lab uses fake credentials and does not require connecting your Google or Slack accounts.

## Try the three-row example

Import the workflow and leave **Configuration → operation** on **demo**. Run it manually and inspect **Show fixes before sending**. The three fictional rows reproduce a common handover problem. Two deliveries need attention for different reasons.

| Row | Expected result | What to do |
| --- | --- | --- |
| client-42-v1 | FORMAT_OK | Check the real originals and project permissions before preparing. |
| client-43-v1 | FIX_INPUT | Supply an original HTTPS reference with matching file metadata. |
| client-44-v1 | RECONCILE | Recover the original request and its ID together. Generating a new ID could duplicate a job after a timeout. |

### Hand off the work

Open **Binary** on **Download follow-up CSV** and **Download review CSV**. The demo produces two files.

* In `delivery-follow-up.csv`, Operations gets the interrupted request first, then the delivery author gets the missing reference. Recover the saved request before retrying and ask for the original file before preparing the incomplete row.
* In `delivery-review.csv`, the reviewer gets one candidate. Confirm the actual files, client criteria and project access. The sheet flag records whether the row was marked YES. A candidate may still be on hold.

With your own data, both files are optional. An empty branch produces no file. **Item** counts returned rows starting at 1. **Task** prefixes the text ID with “Task ” to preserve values such as 001 or -123 when opened in a spreadsheet. Keep both files internal. They omit material links, frozen requests and job credentials. Never import them over the original queue.

Try copying a row in a test sheet. One duplicate ID moves every row to follow-up. Resolve the duplicate against the originals and rerun the audit. The corrected candidates return to review. No CSV approves or submits a job.

The demo branch does not call another service. To check a real queue, set **operation** to **audit**, enter the spreadsheet ID and numeric tab ID, and connect **Read queue without changing it** to Google Sheets. Only a read is performed. No reminders, cell updates or ProofTask requests run on that path. Keep the results inside the authorized team.

Audit checks the format of up to 200 rows, including rows on hold. A duplicate or invalid task ID flags the entire queue with FIX_IDS_FIRST. A saved request can be retried with its existing ID. A saved job can resume internal review. An already notified job should go to sync. Inspect Slack history before retrying any uncertain notification. The audit cannot check file contents, current permissions or buyer decisions.

## Connect the delivery services

Reuse existing authorized credentials where available. Otherwise, choose the setup matching your n8n hosting below and review the requested permissions before authorizing. Store secrets only in n8n Credentials, never in the Sheet, workflow export or chat. The separate project-scoped ProofTask Header Auth setup remains in **Configure once**.

**Google Sheets:** Follow [n8n’s Google credential guide](https://docs.n8n.io/integrations/builtin/credentials/google/oauth-single-service/).

- **n8n Cloud, Managed OAuth2:** Choose **Sign in with Google** in the Google Sheets credential; no custom Google Cloud app is required.
- **Self-hosted, or Cloud with Custom OAuth2:** Choose an authorized Google Cloud project, enable both **Google Sheets API** and **Google Drive API**, and configure the OAuth consent screen. For an External app in Testing, add the intended account as a test user. Create a **Web application** OAuth client and register the exact callback URL copied from your own n8n credential. Enter its Client ID and Client Secret directly in that credential, then complete Google authorization. Do not copy another instance’s callback URL.

Use the connected account’s authorized queue with read/write access; select that credential on every Sheet node below.

**Slack:** The current export uses **Slack API / Access Token**, not the OAuth2 credential. Reuse an authorized bot, or create a Slack app with reviewed bot scope [`chat:write`](https://docs.slack.dev/reference/scopes/chat.write/), install it in the authorized workspace, and invite the bot to an owner-controlled private test channel. Copy its channel ID into Configuration and paste the bot token only into n8n’s Slack API credential.

The [n8n Slack credential guide](https://docs.n8n.io/integrations/builtin/credentials/slack/) also documents OAuth2: Cloud offers **Connect my account**; self-hosted setup needs an app’s Client ID/Secret, the exact n8n callback and workspace installation. That alternative requires deliberately changing the Slack node’s authentication; it does not connect this export unchanged. Review scopes rather than copying the guide’s broad manifest: this workflow posts to a known channel ID with `chat:write`.

Before enabling the workflow, complete the production acceptance checks below with your authorized test destinations.

## Configure once

1. Import [delivery-lifecycle-example.csv](delivery-lifecycle-example.csv) into Google Sheets. It includes preparation and review columns. All sample IDs and file references are fictional; sample rows start with `ready_for_review=NO`.
2. Use an existing, mutually agreed ProofTask project. Connect its supplier Agent with project-scoped `SUBMIT_MATERIALS`; retain the original grant for saved-job reads. In n8n, select the same Header Auth credential on the five delivery HTTP nodes. If you enable signed record export, also select it on **Read signed result file**. Store the token only in Credentials.
3. Select the same Google Sheets OAuth credential on every Sheet node. Set `spreadsheetId`, numeric `sheetId` and the authorized internal `slackChannelId` in **Configuration**. Keep `baseUrl` at `https://prooftask.com` unless ProofTask gave you another address; every request and link uses it. Select the internal bot credential on the Slack node (`chat:write`, bot added to the channel). Set `locale` to the language of the Slack reminder: `en` (default), `zh-CN`, `ja`, `ko`, `ar`, `es` or `pt-BR`. **Validate configuration** refuses any other value. Only the reminder text changes; task and job IDs, links, Sheet columns and `review_*` values stay the same in every language.
4. Replace the sample materials with actual references, criterion mappings and file metadata. Existing [material preparation and failure recovery](DELIVERY_QUEUE.md) applies. Run `node agent/fingerprint-file.mjs /path/to/original https://your-original-reference` to compute metadata from the actual original file rather than inventing a digest. The helper only reads your local file; it does not upload it.
5. Use at most 200 queue rows and operate only one execution per queue at a time. Automatic triggers and concurrent runs are not configured.

## Run the complete scenario

| Stage | Operator action | Observable result |
| --- | --- | --- |
| Prepare | Set `operation: 'prepare'`, keep `submitConfirmed: false`, mark an actual row ready and execute. | The original row receives a frozen request and job ID; Slack receives an internal review reminder. No submission. |
| Review | Read the saved `request_json` and original files. | Reviewer identifies exactly which task, request and job they approve. Slack is a reminder, not an approval control. |
| Submit | Set `operation: 'submit'`, `reviewedTaskId`, `reviewedRequestId`, `reviewedJobId` and `submitConfirmed: true` after that review; execute. | The workflow re-reads the queue, requires unique task identity and matching saved IDs, submits that job and runs a fresh queue sync. |
| Reset | Set `submitConfirmed: false` after the deliberate submission run. | A later accidental submit-mode run fails its explicit approval check. |
| Buyer review | The authorized buyer opens the project in ProofTask and records their decision there. | The buyer's actual decision applies to the exact submitted version. |
| Sync | Set `operation: 'sync'` and execute after buyer action. | The original rows receive `review_*` fields. Notified rows are included. No new submission occurs. |
| Correct | Follow the buyer's requested changes, add a new `task_id` row and repeat preparation and review. | The earlier row and saved identity remain intact. An old acceptance is not inherited by the new delivery. |

Do not leave submit mode and confirmation enabled as an unattended approval mechanism. Approval is operator configuration for this deliberate run, not a Sheet cell, Slack response or automatic buyer decision. The existing API enforces current grant, project and version checks at submission.

`review_accepted=YES` requires exact current acceptance for that saved submission. Pending or correction reads produce NO. Failed or mismatched reads produce UNKNOWN and replace an older acceptance observation. Read `review_next_action`; observation time is not signed acceptance time. When the agreement ended by termination (`review_state` `TERMINATED`, or for a milestone job an agreement-level termination), `review_accepted` is NO and `review_note` says the agreement ended, that this is not acceptance and that no further delivery can be sent under it; open `review_url` to see whether its result record is issued.

If submission times out or fails, the workflow stops before automatic status sync. Set `operation: 'sync'` to reconcile the saved job before retrying the same identity. Never clear request/job IDs to work around an uncertain result. A later status-write failure does not undo a successful submission; sync again. The existing preparation recovery and Slack duplicate-notification limitations still apply.

## Download a signed record during sync

Import the [current workflow JSON](delivery-lifecycle.json). Signed record export defaults to off. For a run that needs a file, set the boolean `exportSignedRecord` to `true` in **Configuration**, select `operation = sync`, and execute. A row must have a fresh acceptance for its exact saved submission. The export uses that readback’s agreement digest, event hash and review ID, plus a new nonce. Preparing or submitting a delivery never requests a file.

Open **Sync · Status sync complete** in the current execution. On an exported item, download the **record** binary as `prooftask-record-<job ID>.json`. The file contains the issuer’s signed record and status. Save it to an authorized destination during the run. The workflow sends only the usual review fields to Sheets and keeps the file out of Slack. Set the switch back to false for ordinary syncs.

A completed buyer review can precede issuance. An accepted row with `NOT_ISSUED` has no file yet. `EXPORT_FAILED` means the request failed, and `INVALID_RESPONSE` means the returned file could not be matched to that reviewed version. The status writeback completes before export. Check the project or the scoped credential and repeat sync when ready. Export only reads the record. For offline checks, use an independently trusted issuer key and a verifier that supports the issued record format. The verifier bundled with SDK 0.1.4 rejects newer records with `UNSUPPORTED_SD_JWT_TYPE`. Keep that result unverified. Check the issuer and verifier version before making a new verification attempt. A successful download alone cannot establish authenticity.

## Controlled three-row readiness case

`ready_for_review=YES` selects a row for preparation; it is not human submission approval. The controlled native-engine readiness case uses two valid YES rows and one otherwise-valid NO row. Its first execution injects an explicit Slack rejection after saving the first job; the recovery execution resumes that same job, prepares the second YES row and confirms two internal reminders. A further normal replay preserves both saved identities and creates no additional job or confirmed reminder. The NO row stays unchanged, and project delivery/acceptance events never increase.

The earlier [targeted native readiness evidence](../evidence/n8n-three-row-readiness-native-20261104.json) records 34 mocked provider requests, two prepared jobs and two confirmed reminders; it is retained as a historical record with its original runner hash. Run only this new case with:

```sh
N8N_PROVIDER_TRANSPORT=native N8N_ENGINE_CASE=readiness-three-row \
N8N_PROVIDER_EVIDENCE=/private/readiness-result.json \
PROOFTASK_SOURCE_ROOT=/path/to/prooftask N8N_CLI=/path/to/n8n/bin/n8n \
node scripts/test-n8n-delivery-lifecycle-engine.mjs
```
Omitting that selector runs the full existing inventory plus this readiness case; no prior scenario is removed. Native Google Sheets/Slack implementations still use fake credentials and local contract transports. A rejected reminder is different from Slack accepting a message whose acknowledgement or marker is lost: that uncertain case can still duplicate a reminder and requires reconciliation.

This evidence does not justify describing the rows as “approved.” Submission still requires the separate deliberate exact task/request/job approval. Any customer criterion using “approved rows” must be clarified and explicitly agreed before invitation or signing; this test does not amend an existing agreement.

## Reviewer demonstration

Use an authorized disposable project, Sheet and internal channel. Record only redacted/non-customer material:

1. Show a valid row and a missing-material row; run prepare. Show saved request/job, actionable feedback and Slack reminder.
2. Rerun prepare; show stable saved IDs and skipped confirmed reminder.
3. Try submit with `submitConfirmed: false`; show the guard prevents submission. Then review and approve the exact saved job and submit.
4. Show fresh queue status as pending, not accepted. Have the authorized buyer request changes; sync and show the next action.
5. Prepare a corrected row with a new identity, explicitly submit it, then have the buyer accept that exact version. Sync and show YES only on the matching delivery.
6. Demonstrate failed/mismatched status read in a disposable fixture, showing UNKNOWN rather than an old YES.

The recording has not been made. Add a real YouTube embed only once the video exists; do not insert a fictional video ID.

## Verification and remaining acceptance

The candidate reuses the existing preparation and status mappers. Local tests cover identity recovery, exact-version acceptance, revoked/mismatched reads, submission approval binding, exclusive branch wiring, namespaced node references and reproducible export. `node scripts/check.mjs` checks Code syntax, graph targets, inactive exports, provenance hashes and MCP startup.

Run:

```sh
node --test tests/n8n-delivery-queue.test.mjs tests/n8n-job-status.test.mjs tests/n8n-delivery-lifecycle.test.mjs
node scripts/check.mjs
```

The [full native inventory record](../evidence/n8n-full-native-readiness-inventory-20261104.json) includes the observed `N8N_CLI --version` result before workflow execution, the new three-row case and every prior engine scenario. That full run passed with 164 mocked provider requests, six saved jobs and six confirmed reminders overall; the readiness case remains separately scoped to two jobs/two reminders. Its runner hash differs from the preserved earlier targeted record.

The earlier workflow revision passed import and execution in n8n 2.39.8 against an isolated actual ProofTask API while retaining the native Google Sheets and Slack nodes. Their API calls used fake credentials and local contract simulations. The [native-node evidence](../evidence/n8n-native-provider-engine-20261102.json) records 130 provider requests and the exact export digest. Browser execution and repeat-run results are in the [local lab evidence](../evidence/n8n-local-lab-20261102.json). Real OAuth, workspace permissions and vendor delivery remain unverified; complete the [production acceptance scenarios](DELIVERY_LOOP.md#production-acceptance) before operational use. The owner authorized simulated validation for this review revision. No live customer decision, signature or payment was performed.

To run the combined canvas in an isolated real n8n engine (n8n 2.39.8), provide a local ProofTask source checkout and the installed CLI. Before importing credentials/workflows or executing a scenario, the runner invokes that exact `N8N_CLI --version`, requires the reported version to equal the pinned `2.39.8`, and records the observation in new evidence:

```sh
N8N_PROVIDER_TRANSPORT=native PROOFTASK_SOURCE_ROOT=/path/to/prooftask N8N_CLI=/path/to/n8n/bin/n8n node scripts/test-n8n-delivery-lifecycle-engine.mjs
```

To check the downloaded file with SDK 0.1.4 as part of the full run, install `@prooftask/sdk@0.1.4` in a test directory and set `N8N_EXPORT_SDK` to the absolute path of its `dist/index.js`. The runner sends the finished binary to a local test receiver and checks it against the fixture issuer key.

For the current record format, set `N8N_EXPORT_VERIFIER=source` alongside `N8N_EXPORT_SDK` in the full run. This explicitly selects `scripts/verify-conformity.mjs` from the same trusted ProofTask checkout that runs the isolated service. The default, `bundled`, tests the verifier shipped with the SDK. There is no automatic fallback. Both paths require complete closure and must reject a tampered file. A verdict of `VERIFIED_WITH_LIMITATIONS` still requires reading the limitations in the report.

That harness reads the exported JSON, replaces Google Sheets/Slack transport only in a disposable copy, imports it into an isolated n8n database and checks preparation, feedback, retries, approval blocking, saved-job submission/replay, automatic pending-status writeback, correction with a new saved delivery, exact acceptance and revoked readback against the actual isolated ProofTask API. It reports the original export digest. It cannot establish real Google/Slack OAuth or destination writes.
