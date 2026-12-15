import { inspectDelivery } from './n8n-delivery-queue.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deliveryQueueWorkflow } from './build-n8n-delivery-queue.mjs';
import { addSignedExport } from './n8n-signed-export.mjs';
import { jobStatusWorkflow } from './build-n8n-job-status.mjs';
import { apiUrl } from './n8n-base-url.mjs';

// C-F4: the language of the Slack reminder (default en).
export const LOCALES = ['en', 'zh-CN', 'ja', 'ko', 'ar', 'es', 'pt-BR'];
// Run the same checks as preparation without constructing a live job or returning any materials.
export function auditQueue(items, inspect) {
  if (items.length > 200) throw new Error('Split the queue into groups of at most 200 rows.');
  const ids = items.map(item => String(item.json.task_id ?? '').trim());
  const counts = new Map();
  for (const id of ids) counts.set(id,(counts.get(id) || 0)+1);
  const blocked = items.some(({json}, i) => !/^[A-Za-z0-9:_-]{1,100}$/.test(ids[i]) || ids[i] !== json.task_id || counts.get(ids[i]) > 1);
  return items.map(({json:r},i) => {
    const id = ids[i], valid = /^[A-Za-z0-9:_-]{1,100}$/.test(id) && id === r.task_id;
    const out=(result,action)=>({json:{item:i+1,task:valid?id:'(invalid ID)',result,action,
      selected:String(r.ready_for_review??'').trim().toUpperCase()==='YES',queueIdentity:blocked?'FIX_IDS_FIRST':'OK'},pairedItem:{item:i}});
    if (!valid) return out('FIX_ID','Use a unique text task_id without spaces.');
    if (counts.get(id)>1) return out('DUPLICATE','Resolve duplicate task IDs against the originals before any write.');
    if (r.notified_job_id && r.notified_job_id !== r.job_id) return out('RECONCILE','Check the previous reminder against the original saved job. Preserve both IDs.');
    const check=inspect({...r,candidate_request_id:'00000000-0000-4000-8000-000000000000'});
    if (check.kind==='invalid') return out(r.request_id || r.request_json || r.job_id?'RECONCILE':'FIX_INPUT',check.handover_note);
    if (r.job_id && r.notified_job_id===r.job_id) return out('SYNC','Already notified. Sync this job before deciding on another revision.');
    if (r.job_id) return out('RESUME','Check Slack delivery history before retrying the reminder for this saved job.');
    if (r.request_id) return out('RETRY','Keep the original request ID and frozen data. Retry preparation once.');
    return out('FORMAT_OK','Check originals and project access. Only mark YES after reviewing the materials.');
  });
}

// The files are for people. Exclude raw materials, contact details and retry payloads.
export function planHandover(items) {
  const routes = {
    FIX_ID: [1, 'Queue owner'], DUPLICATE: [1, 'Queue owner'],
    RECONCILE: [2, 'Operations'], RETRY: [2, 'Operations'], RESUME: [2, 'Operations'],
    FIX_INPUT: [3, 'Delivery author'], SYNC: [4, 'Review lead'], FORMAT_OK: [5, 'Reviewer'],
  };
  return items.map(({ json: row }, i) => {
    const [priority, owner] = routes[row.result] ?? [1, 'Queue owner'];
    const blocked = row.queueIdentity !== 'OK';
    const review = !blocked && row.result === 'FORMAT_OK';
    const action = blocked && priority !== 1
      ? 'Hold this row. Fix missing or duplicate IDs across the sheet and run audit again.'
      : review && row.selected
        ? 'Already marked YES. Verify originals and permissions before running prepare.'
        : row.action;
    return { json: {
      list: review ? 'Review' : 'Follow-up', priority, owner, item: row.item,
      task: 'Task ' + row.task, result: row.result, sheetFlag: row.selected ? 'YES' : 'HOLD',
      queueIdentity: row.queueIdentity, nextStep: action,
    }, pairedItem: { item: i } };
  }).sort((a,b) => a.json.priority - b.json.priority || a.json.item - b.json.item);
}

export function validateConfiguration(value) {
  if (value.operation === 'demo') return value;
  if (!['audit','prepare', 'submit', 'sync'].includes(value.operation)) throw new Error('Choose demo, audit, prepare, submit or sync.');
  if (!/^https:\/\/[^\s/?#@]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(value.baseUrl ?? '').trim().replace(/\/+$/, ''))) throw new Error('Set baseUrl to the ProofTask address, for example https://prooftask.com.');
  // Embedded in a Code node, so the list is spelled out here (same as LOCALES).
  if (value.locale !== undefined && value.locale !== '' && !['en', 'zh-CN', 'ja', 'ko', 'ar', 'es', 'pt-BR'].includes(value.locale)) throw new Error('Set locale to en, zh-CN, ja, ko, ar, es or pt-BR.');
  if (!/^[a-zA-Z0-9_-]{20,}$/.test(value.spreadsheetId) || value.spreadsheetId.startsWith('REPLACE') || !/^\d+$/.test(value.sheetId)) throw new Error('Set spreadsheetId and numeric sheetId.');
  if (value.operation === 'prepare' && !/^[CG][A-Z0-9]+$/.test(value.slackChannelId)) throw new Error('Set the authorized Slack channel ID.');
  if (value.operation === 'submit' && (value.submitConfirmed !== true || !/^[A-Za-z0-9:_-]{1,100}$/.test(value.reviewedTaskId) || !/^job_[a-f0-9]{64}$/.test(value.reviewedJobId) || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.reviewedRequestId))) throw new Error('Review the frozen request and originals, then explicitly confirm the exact task, request and saved job.');
  return value;
}

export function selectReviewedJob(items, config) {
  if (items.length > 200) throw new Error('Use at most 200 queue rows before submitting or syncing.');
  const ids = new Set();
  for (const { json: row } of items) {
    if (!row.task_id || ids.has(row.task_id)) throw new Error('Queue task IDs must be present and unique.');
    ids.add(row.task_id);
  }
  const matches = items.filter(({ json }) => json.task_id === config.reviewedTaskId);
  if (matches.length !== 1) throw new Error('Reviewed task must still exist exactly once.');
  const row = matches[0].json;
  if (config.operation !== 'submit' || config.submitConfirmed !== true || row.job_id !== config.reviewedJobId || row.request_id !== config.reviewedRequestId) throw new Error('Explicit approval does not match this saved task, request and job.');
  let request;
  try { request = JSON.parse(row.request_json); } catch { throw new Error('Recover the frozen request before submission.'); }
  if (request.requestId !== row.request_id || request.projectId !== row.project_id || request.workflowReference !== 'sheet:' + row.task_id) throw new Error('Frozen request does not belong to the reviewed queue task.');
  return [{ json: { id: row.job_id, confirmed: true }, pairedItem: { item: items.indexOf(matches[0]) } }];
}

export function deliveryLifecycleWorkflow() {
  const nodes = [], connections = {};
  const add = (name, type, parameters, position, version = 2) => nodes.push({ id: 'pt-lifecycle-' + nodes.length, name, type: 'n8n-nodes-base.' + type, typeVersion: version, position, parameters });
  const edge = (from, to, output = 0) => { const main = (connections[from] ||= { main: [] }).main; (main[output] ||= []).push({ node: to, type: 'main', index: 0 }); };
  add('Run delivery lifecycle', 'manualTrigger', {}, [0, 0], 1);
  const defaults = { operation: 'demo', spreadsheetId: 'REPLACE_SPREADSHEET_ID', sheetId: '0', slackChannelId: 'REPLACE_SLACK_CHANNEL_ID', reviewedTaskId: '', reviewedJobId: '', reviewedRequestId: '', submitConfirmed: false, exportSignedRecord: false, baseUrl: 'https://prooftask.com', locale: 'en' };
  add('Configuration', 'set', { assignments: { assignments: Object.entries(defaults).map(([name, value]) => ({ id: 'config-' + name, name, value, type: typeof value })) }, options: {} }, [220, 0], 3.4);
  nodes.at(-1).notes = 'Run demo on three examples first. Use audit for read-only Sheets checks, prepare for internal review, submit for one approved job or sync to read back outcomes. spreadsheetId is the document ID; sheetId is the numeric tab ID. slackChannelId identifies the internal review channel. For submit only, copy the reviewed task_id, job_id and request_id into reviewedTaskId, reviewedJobId and reviewedRequestId; set submitConfirmed=true after reviewing the frozen request and actual originals. Reset it after running. Enable exportSignedRecord only for a manual sync that should return issued records. Keep baseUrl at https://prooftask.com unless ProofTask gave you another address, for example a sandbox. locale sets the language of the Slack reminder: en, zh-CN, ja, ko, ar, es or pt-BR.';
  nodes.at(-1).notesInFlow = true;
  add('Validate configuration', 'code', { jsCode: 'const validate=' + validateConfiguration.toString() + ';return [{json:validate($input.first().json)}];' }, [440, 0]);
  function condition(name, operation, position) {
    add(name, 'if', { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 }, conditions: [{ id: operation, leftValue: '={{ $json.operation }}', rightValue: operation, operator: { type: 'string', operation: 'equals' } }], combinator: 'and' }, options: {} }, position, 2.2);
  }
  condition('Prepare deliveries', 'prepare', [660, 0]);
  condition('Submit reviewed job', 'submit', [660, 900]);
  edge('Run delivery lifecycle', 'Configuration'); edge('Configuration', 'Validate configuration'); condition('Try three examples', 'demo', [440, -320]);
  condition('Check the sheet only', 'audit', [660, -320]);
  edge('Validate configuration', 'Try three examples');
  edge('Try three examples', 'Check the sheet only', 1);
  edge('Check the sheet only', 'Prepare deliveries', 1); edge('Prepare deliveries', 'Submit reviewed job', 1);

  // Namespace every component reference, including paired-item lookups inside code.
  function component(flow, prefix, offset) {
    const excluded = new Set(flow.nodes.filter(n => n.type.endsWith('.manualTrigger') || n.name === 'Configuration' || (n.type.endsWith('.stickyNote') && n.parameters.color === 1)).map(n => n.name));
    const mapping = new Map(flow.nodes.filter(n => !excluded.has(n.name)).map(n => [n.name, prefix + n.name]));
    const rename = value => {
      if (typeof value === 'string') {
        for (const [before, after] of mapping) value = value.replaceAll("$('" + before + "')", "$('" + after + "')");
        return value;
      }
      if (Array.isArray(value)) return value.map(rename);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, rename(v)]));
      return value;
    };
    for (const n of flow.nodes) if (mapping.has(n.name)) {
      const node = rename(structuredClone(n)); node.name = mapping.get(n.name); node.id = prefix.trim() + n.id; node.position = [n.position[0] + offset[0], n.position[1] + offset[1]]; nodes.push(node);
    }
    for (const [from, connection] of Object.entries(flow.connections)) if (mapping.has(from)) {
      for (const [output, list] of connection.main.entries()) for (const target of list || []) if (mapping.has(target.node)) edge(mapping.get(from), mapping.get(target.node), output);
    }
    return mapping;
  }
  component(deliveryQueueWorkflow(), 'Prepare · ', [700, 0]);
  component(jobStatusWorkflow(), 'Sync · ', [700, 1800]);
  const readAudit=structuredClone(nodes.find(n=>n.name==='Prepare · Read delivery queue'));
  readAudit.name='Read queue without changing it';readAudit.id='pt-audit-read';readAudit.position=[1100,-340];nodes.push(readAudit);
  const demoRows=[{"task_id":"client-42-v1","project_id":"delivery_11111111-1111-4111-8111-111111111111","summary":"Lead intake automation ready for client sign-off.","materials_json":"[{\"criterionId\":\"test-cases\",\"summary\":\"Results table: 12 of 12 test cases gave the expected result.\",\"references\":[\"https://example.com/client-42/test-results.csv\"],\"files\":[{\"reference\":\"https://example.com/client-42/test-results.csv\",\"name\":\"test-results.csv\",\"size\":23,\"sha256\":\"46d37a86169eb832f834b240fc79add30026cc7d0f9ba74e041f9be6d56d971e\"}]},{\"criterionId\":\"live-run\",\"summary\":\"Three live entries reached every app; connections are signed in with client accounts.\",\"references\":[\"https://example.com/client-42/live-run-executions.txt\"],\"files\":[{\"reference\":\"https://example.com/client-42/live-run-executions.txt\",\"name\":\"live-run-executions.txt\",\"size\":33,\"sha256\":\"7f9d51b8a2bf70599d54ecbb64dca154f413a9b291ed38186de70a70b2c005cd\"}]},{\"criterionId\":\"failure-alerts\",\"summary\":\"A rejected entry raised an alert naming the workflow, step and execution ID.\",\"references\":[\"https://example.com/client-42/failure-alert.txt\"],\"files\":[{\"reference\":\"https://example.com/client-42/failure-alert.txt\",\"name\":\"failure-alert.txt\",\"size\":24,\"sha256\":\"09045743acfd5a2395ad5f383f39fbdcd898640371d8338c3ae968ea28fd1224\"}]},{\"criterionId\":\"run-history\",\"summary\":\"Plan page shows 30 days of execution history visible to the client login.\",\"references\":[\"https://example.com/client-42/run-history-retention.txt\"],\"files\":[{\"reference\":\"https://example.com/client-42/run-history-retention.txt\",\"name\":\"run-history-retention.txt\",\"size\":28,\"sha256\":\"fc15f37c02a4bfd33c2c8e4ba20602ef9756239c54cd58a7eea2b7c51349689d\"}]},{\"criterionId\":\"handover\",\"summary\":\"Operating guide, workflow export without credentials, account list and open-issue list.\",\"references\":[\"https://example.com/client-42/client-workflow.json\"],\"files\":[{\"reference\":\"https://example.com/client-42/client-workflow.json\",\"name\":\"client-workflow.json\",\"size\":2,\"sha256\":\"44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a\"}]}]"},{"task_id":"client-43-v1","project_id":"delivery_22222222-2222-4222-8222-222222222222","summary":"Example showing missing original material references.","materials_json":"[{\"criterionId\":\"handover\",\"summary\":\"Replace this example with actual original materials.\",\"references\":[],\"files\":[]}]"},{"task_id":"client-44-v1","project_id":"delivery_11111111-1111-4111-8111-111111111111","summary":"Lead intake automation ready for client sign-off.","materials_json":"[{\"criterionId\":\"test-cases\",\"summary\":\"Results table: 12 of 12 test cases gave the expected result.\",\"references\":[\"https://example.com/client-42/test-results.csv\"],\"files\":[{\"reference\":\"https://example.com/client-42/test-results.csv\",\"name\":\"test-results.csv\",\"size\":23,\"sha256\":\"46d37a86169eb832f834b240fc79add30026cc7d0f9ba74e041f9be6d56d971e\"}]},{\"criterionId\":\"live-run\",\"summary\":\"Three live entries reached every app; connections are signed in with client accounts.\",\"references\":[\"https://example.com/client-42/live-run-executions.txt\"],\"files\":[{\"reference\":\"https://example.com/client-42/live-run-executions.txt\",\"name\":\"live-run-executions.txt\",\"size\":33,\"sha256\":\"7f9d51b8a2bf70599d54ecbb64dca154f413a9b291ed38186de70a70b2c005cd\"}]},{\"criterionId\":\"failure-alerts\",\"summary\":\"A rejected entry raised an alert naming the workflow, step and execution ID.\",\"references\":[\"https://example.com/client-42/failure-alert.txt\"],\"files\":[{\"reference\":\"https://example.com/client-42/failure-alert.txt\",\"name\":\"failure-alert.txt\",\"size\":24,\"sha256\":\"09045743acfd5a2395ad5f383f39fbdcd898640371d8338c3ae968ea28fd1224\"}]},{\"criterionId\":\"run-history\",\"summary\":\"Plan page shows 30 days of execution history visible to the client login.\",\"references\":[\"https://example.com/client-42/run-history-retention.txt\"],\"files\":[{\"reference\":\"https://example.com/client-42/run-history-retention.txt\",\"name\":\"run-history-retention.txt\",\"size\":28,\"sha256\":\"fc15f37c02a4bfd33c2c8e4ba20602ef9756239c54cd58a7eea2b7c51349689d\"}]},{\"criterionId\":\"handover\",\"summary\":\"Operating guide, workflow export without credentials, account list and open-issue list.\",\"references\":[\"https://example.com/client-42/client-workflow.json\"],\"files\":[{\"reference\":\"https://example.com/client-42/client-workflow.json\",\"name\":\"client-workflow.json\",\"size\":2,\"sha256\":\"44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a\"}]}]","request_id":"11111111-1111-4111-8111-111111111111"}];
  add('Load three fictional deliveries','code',{jsCode:'return '+JSON.stringify(demoRows)+'.map(json=>({json}));'},[1100,-590]);
  add('Show fixes before sending','code',{jsCode:'const inspect='+inspectDelivery.toString()+';const audit='+auditQueue.toString()+';return audit($input.all(),inspect);'},[1490,-480]);
  edge('Try three examples','Load three fictional deliveries');
  edge('Check the sheet only','Read queue without changing it');
  edge('Load three fictional deliveries','Show fixes before sending');
  edge('Read queue without changing it','Show fixes before sending');
  add('Prioritize fixes by owner', 'code', {
    jsCode: 'const plan=' + planHandover.toString() + ';return plan($input.all());',
  }, [2000, -480]);
  add('Needs follow-up', 'if', { conditions: {
    options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
    conditions: [{ id: 'route', leftValue: '={{ $json.list }}', rightValue: 'Follow-up',
      operator: { type: 'string', operation: 'equals' } }], combinator: 'and',
  }, options: {} }, [2280, -480], 2.2);
  edge('Show fixes before sending', 'Prioritize fixes by owner');
  edge('Prioritize fixes by owner', 'Needs follow-up');
  for (const [port, label, fileName, y] of [
    [0, 'Download follow-up CSV', 'delivery-follow-up.csv', -610],
    [1, 'Download review CSV', 'delivery-review.csv', -310],
  ]) {
    add(label, 'convertToFile', { operation: 'csv', binaryPropertyName: 'data',
      options: { fileName, headerRow: true } }, [2600, y], 1);
    edge('Needs follow-up', label, port);
  }

  const queueSection = nodes.find(n => n.name === 'Prepare · Section 1 — delivery queue');
  queueSection.position = [1040, 0]; queueSection.parameters.width = 680;
  edge('Prepare deliveries', 'Prepare · Read delivery queue');
  edge('Submit reviewed job', 'Sync · Read saved delivery queue', 1);
  const submit = JSON.parse(readFileSync(new URL('../n8n/send-job.json', import.meta.url)));
  const sheet = structuredClone(nodes.find(n => n.name === 'Prepare · Read delivery queue'));
  sheet.id = 'pt-lifecycle-submit-read'; sheet.name = 'Read queue for explicit submission'; sheet.position = [1100, 1200]; nodes.push(sheet);
  add('Bind explicit approval to saved task', 'code', { jsCode: 'const select=' + selectReviewedJob.toString() + ";return select($input.all(),$('Configuration').first().json);" }, [1320, 1200]);
  const submitNode = structuredClone(submit.nodes.find(n => n.name === 'Submit saved job'));
  submitNode.id = 'pt-lifecycle-submit'; submitNode.position = [1540, 1200]; submitNode.parameters.url = apiUrl('Configuration', "'/api/agents/v1/jobs/' + $json.id + '/submit'"); nodes.push(submitNode);
  edge('Submit reviewed job', 'Read queue for explicit submission'); edge('Read queue for explicit submission', 'Bind explicit approval to saved task'); edge('Bind explicit approval to saved task', 'Submit saved job'); edge('Submit saved job', 'Sync · Read saved delivery queue');
  const note = (name, position, width, height, content, color = 7) => add(name, 'stickyNote', { content, width, height, color }, position, 1);
  note('Try a delivery audit',[1000,-900],880,835,`## Start with a read-only check
Run **demo** and open **Show fixes before sending**. Three examples show a complete row, missing references and an interrupted save. Compare FORMAT_OK, FIX_INPUT and RECONCILE. Nothing is sent.

For your own data choose **audit**, connect the read-only branch to Google Sheets and set the sheet IDs. Check all rows, including those on hold. Resolve duplicate IDs first.`, 5);
  note('Plan the handover', [1910, -900], 960, 835, `## Who needs to act before the client sees a delivery?
Open **Binary** on each CSV node. The demo gives Operations a timed-out request to recover and the author a missing reference to fix. The reviewer gets one candidate to check against the originals.

Only lists with rows produce files. If any ID is invalid or repeated, the entire queue goes to follow-up. Fix the IDs and run **audit** again. Review candidates still need human checks, even with a YES flag.`, 4);
  note('Start here', [-650, -750], 600, 1590, `### How it works
An agency has three deliveries due. One is missing a file, one timed out while saving, and one can go to internal review. Run **demo** to see how to handle each. Use **audit** to check your own queue without changing it. Neither mode contacts ProofTask or Slack. A local format check cannot verify permissions or the contents of files.

### From queue to decision
For automation consultants managing client deliverables in Google Sheets. Choose one manual operation per run: prepare validated jobs and notify an internal Slack reviewer; deliberately submit one exact reviewed job; or sync buyer decisions to the original rows. Submission also refreshes queue status. Buyer review happens in ProofTask between runs. Corrections use a new task row, preserving delivery history.

### Setup
1. Import the [sample queue](https://github.com/cognitive-emergence/prooftask-integrations/blob/main/n8n/delivery-lifecycle-example.csv). Replace fictional data with actual material references, file metadata and agreed project criteria.
2. Set spreadsheetId, numeric sheetId and slackChannelId in Configuration. Follow the [complete setup and recovery guide](https://github.com/cognitive-emergence/prooftask-integrations/blob/main/n8n/DELIVERY_LIFECYCLE.md).
3. Use the same Google Sheets OAuth credential on every Sheet node, the original project-scoped Agent Header Auth on the five delivery HTTP nodes and, if enabled, Read signed result file, and an internal Slack bot with chat:write.
4. Run operation=prepare. Review the frozen request and originals. For operation=submit, set reviewedTaskId, reviewedRequestId, reviewedJobId and submitConfirmed=true deliberately. Reset confirmation afterwards.
5. After buyer action, run operation=sync; inspect review_next_action and review_accepted. For an issued JSON file, opt in with exportSignedRecord and open the Binary output of Sync · Status sync complete.

Use at most 200 rows. One execution per queue at a time. Preserve IDs after failures; sync uncertain submissions before retrying. UNKNOWN is not acceptance. No automatic buyer decision, signing or payment. ProofTask availability and pricing apply. Uses standard nodes; no sub-workflows required.`, 1);
  note('Deliberately submit', [1000, 980], 1050, 470, '## Submit the reviewed job\nExplicit operator approval must match one saved task, request and job. Current permissions apply. Success refreshes queue status; timeout requires manual reconciliation.');
  note('Observe buyer decision', [1000, 1980], 1800, 650, '## 3 · Sync\nRead saved jobs, including already-notified deliveries. Update only review_* columns on original tasks. If a client asks for changes, keep the first row and use a new task_id for the correction. Only its own decision can mark that version accepted. Termination closes delivery. Reconcile UNKNOWN before retrying. Buyer reviews in ProofTask between runs.');
  // Replace the sync writeback's direct loop edge with the optional per-row export.
  delete connections['Sync · Update original queue status'];
  addSignedExport(add, edge);
  nodes.find(n => n.name === 'Read signed result file').onError = 'continueRegularOutput';
  return { name: 'Triage client deliveries and track sign-off with Google Sheets, Slack and ProofTask', nodes, connections, active: false, settings: { executionOrder: 'v1', saveDataSuccessExecution: 'none', saveDataErrorExecution: 'none', saveManualExecutions: false }, pinData: {}, tags: [] };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(new URL('../n8n/delivery-lifecycle.json', import.meta.url), JSON.stringify(deliveryLifecycleWorkflow(), null, 2) + '\n');
  console.log('Built inactive delivery lifecycle candidate.');
}
