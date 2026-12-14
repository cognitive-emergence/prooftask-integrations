import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { baseUrlExpression } from './n8n-base-url.mjs';
import { planDelivery, workflowExportFile, assignFiles, freezeRequest, reviewPrepared, signoffResult, decisionNotice, newNotices } from './n8n-client-signoff.mjs';

// One setting per workflow holds the ProofTask address (C-F3). Every HTTP Request node and every link is built from it.
export const SETTINGS = 'ProofTask settings';
export const BASE_URL_EXPRESSION = baseUrlExpression(SETTINGS);
const API = "' + " + BASE_URL_EXPRESSION + " + '/api/agents/v1";
const BASE_URL_NOTE = 'The ProofTask address used by every request and link in this workflow. Keep https://prooftask.com unless ProofTask gave you another address, for example a sandbox.';
const baseUrlAssignment = { id: 'base-url', name: 'baseUrl', value: 'https://prooftask.com', type: 'string' };
// C-F4: the language of the Slack and email notices. Default en; see LOCALES.
export const LOCALES = ['en', 'zh-CN', 'ja', 'ko', 'ar', 'es', 'pt-BR'];
const localeAssignment = { id: 'locale', name: 'locale', value: 'en', type: 'string' };
const LOCALE_NOTE = ' locale sets the language of the notices: ' + LOCALES.join(', ') + ' (default en; anything else is en). Statuses, IDs and links do not change.';
const GUIDE = 'https://github.com/cognitive-emergence/prooftask-integrations/blob/main/n8n/CLIENT_SIGNOFF.md';
const settings = { executionOrder: 'v1', saveDataSuccessExecution: 'none', saveDataErrorExecution: 'none', saveManualExecutions: false };
const HEADER_AUTH_NOTE = 'Select your Header Auth credential: Name = Authorization, Value = Bearer <your project-scoped ProofTask token>.';

function canvas(prefix) {
  const nodes = [], connections = {};
  // Webhook-based nodes carry a fixed template webhookId, as an editor export does; without one n8n derives a long path from the workflow ID.
  const hookId = name => { const h = createHash('sha256').update('prooftask-template:' + prefix + name).digest('hex'); return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32); };
  // A transport failure (timeout, reset) on an HTTP Request node continues as an item without a status, so the
  // next mapping treats it as unknown and reconciles by reading; only the event verification stops on error.
  const add = (name, type, version, position, parameters, extra = {}) => { nodes.push({ id: prefix + nodes.length, name, type: 'n8n-nodes-base.' + type, typeVersion: version, position, parameters,
    ...(['formTrigger', 'form', 'webhook'].includes(type) ? { webhookId: hookId(name) } : {}), ...(type === 'httpRequest' && name !== 'Verify event' ? { onError: 'continueRegularOutput' } : {}), ...extra }); return name; };
  const edge = (from, to, output = 0) => { const main = (connections[from] ||= { main: [] }).main; while (main.length <= output) main.push([]); main[output].push({ node: to, type: 'main', index: 0 }); };
  const note = (name, position, width, height, content, color = 7) => add(name, 'stickyNote', 1, position, { content, width, height, color });
  // Read-only and write calls share strict transport options. Responses are never treated as errors by the node:
  // every status reaches a mapping that decides what it means, so an uncertain answer is reconciled instead of retried.
  const http = (method, url, body) => ({ method, url: url.replace("={{ '' + ", '={{ '), authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
    ...(body ? { sendBody: true, contentType: 'json', specifyBody: 'json', jsonBody: body } : {}),
    options: { timeout: 20000, allowUnauthorizedCerts: false, redirect: { redirect: { followRedirects: false, maxRedirects: 0 } }, response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } } });
  const equals = (id, left, right) => ({ conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
    conditions: [{ id, leftValue: left, rightValue: right, operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, options: {} });
  return { nodes, connections, add, edge, note, http, equals };
}
const slackMessage = { authentication: 'accessToken', resource: 'message', operation: 'post', select: 'channel', channelId: { __rl: true, value: '', mode: 'id' }, messageType: 'text', text: '={{ $json.text }}',
  otherOptions: { includeLinkToWorkflow: false, mrkdwn: false, link_names: false, unfurl_links: false, unfurl_media: false } };
const emailMessage = { resource: 'email', operation: 'send', fromEmail: '', toEmail: '', subject: '={{ $json.subject }}', emailFormat: 'text', text: '={{ $json.text }}', options: { appendAttribution: false } };
const uuidV4 = "()=>{const h='0123456789abcdef',r=n=>Array.from({length:n},()=>h[Math.floor(Math.random()*16)]).join('');const native=globalThis.crypto&&typeof globalThis.crypto.randomUUID==='function'?globalThis.crypto.randomUUID():null;return native||r(8)+'-'+r(4)+'-4'+r(3)+'-'+'89ab'[Math.floor(Math.random()*4)]+r(3)+'-'+r(12);}";

export function clientSignoffWorkflow() {
  const { nodes, connections, add, edge, note, http, equals } = canvas('pt-signoff-');
  add('Send a delivery for sign-off', 'formTrigger', 2.6, [0, 300], { formTitle: 'Send a delivery to your client for sign-off',
    formDescription: 'Name the project and say what you delivered. On the next page you add the files for each agreed criterion. Nothing is sent until you confirm the exact delivery on the last page.',
    formFields: { values: [
      { fieldLabel: 'ProofTask project (paste its link or ID)', fieldName: 'project', placeholder: 'delivery_…', requiredField: true },
      { fieldLabel: 'Summary for the client', fieldName: 'summary', fieldType: 'textarea', placeholder: 'What you built and what the client should check', requiredField: true },
      { fieldLabel: 'n8n workflow to export and attach (optional: workflow ID or link)', fieldName: 'workflowExport', placeholder: 'Leave empty to attach files only' } ] },
    options: { path: 'prooftask-client-signoff', buttonLabel: 'Continue', appendAttribution: false } },
  { notes: 'Use the Production URL of this form after you publish the workflow. Change the form path to a private value or turn on Basic Auth, so only you can open it.', notesInFlow: true });
  add(SETTINGS, 'set', 3.4, [110, 500], { assignments: { assignments: [baseUrlAssignment] }, includeOtherFields: true, options: {} }, { notes: BASE_URL_NOTE, notesInFlow: true });
  add('Read project', 'httpRequest', 4.2, [220, 300], http('GET', "={{ '" + API + "/projects/' + encodeURIComponent((String($json.project || '').match(/delivery_[a-f0-9-]{36}/) || ['none'])[0]) }}"),
    { notes: HEADER_AUTH_NOTE + ' This call only reads the project and its agreed criteria.', notesInFlow: true });
  add('Plan delivery', 'code', 2, [440, 300], { jsCode: 'const plan=' + planDelivery.toString() + ';\nconst makeId=' + uuidV4 + ";\nconst form=$('Send a delivery for sign-off').first().json;\nreturn [{json:plan(form,$input.first().json,$getWorkflowStaticData('global'),makeId,$('" + SETTINGS + "').first().json.baseUrl)}];" },
    { notes: 'Builds the next page from the agreement\'s real criteria and reserves one request identity for this round. A project that waits for a person or for the client stops here.', notesInFlow: true });
  add('Ready to send?', 'if', 2.2, [660, 300], equals('ready', '={{ $json.ready === true }}', ''));
  add('Export a workflow?', 'if', 2.2, [880, 200], equals('export', "={{ $json.exportWorkflow !== '' }}", ''));
  add('Get workflow from this n8n', 'n8n', 1, [1100, 80], { resource: 'workflow', operation: 'get', workflowId: { __rl: true, value: '={{ $json.exportWorkflow }}', mode: 'id' }, requestOptions: {} },
    { notes: 'Optional. Select an n8n API credential for your own instance. Runs only when the form names a workflow.', notesInFlow: true });
  add('Remove credentials from export', 'code', 2, [1320, 80], { jsCode: 'const file=' + workflowExportFile.toString() + ";\nconst out=file($input.first().json);\nreturn [{json:{fileName:out.fileName,nodeCount:out.nodeCount,credentialBindingsRemoved:out.credentialBindingsRemoved,warnings:out.warnings},binary:{workflowExport:{data:Buffer.from(out.text,'utf8').toString('base64'),mimeType:'application/json',fileName:out.fileName}}}];" });
  add('Add materials', 'form', 2.5, [1540, 200], { operation: 'page', defineForm: 'json', jsonOutput: "={{ $('Plan delivery').first().json.fields }}",
    options: { formTitle: "={{ 'Materials for ' + $('Plan delivery').first().json.title }}", formDescription: 'One short statement and the files for each agreed criterion. The files stay with you; the client receives their names, sizes, SHA-256 digests and where to find them.', buttonLabel: 'Prepare delivery' } });
  add('One item per file', 'code', 2, [1760, 200], { jsCode: 'const assign=' + assignFiles.toString() + ";\nconst plan=$('Plan delivery').first().json,page=$input.first(),exported=$('Remove credentials from export').isExecuted?$('Remove credentials from export').first():null;\n"
    + "const files=assign(plan,page.json,Object.keys(page.binary||{}),!!exported),out=[];\nfor(const f of files){const binary=f.source==='upload'?page.binary[f.binaryKey]:exported.binary.workflowExport;\n"
    + "  const bytes=f.source==='upload'?await this.helpers.getBinaryDataBuffer(0,f.binaryKey):Buffer.from(binary.data,'base64');\n"
    + "  out.push({json:{criterionId:f.criterionId,source:f.source,fileName:binary.fileName||'file',fileSize:bytes.length},binary:{data:binary}});}\nreturn out;" });
  add('Hash file', 'crypto', 2, [1980, 160], { action: 'hash', type: 'SHA256', binaryData: true, binaryPropertyName: 'data', dataPropertyName: 'sha256', encoding: 'hex' },
    { notes: 'SHA-256 of the actual bytes of each file.', notesInFlow: true });
  add('Keep original in Google Drive', 'googleDrive', 3, [1980, 380], { resource: 'file', operation: 'upload', inputDataFieldName: 'data', name: '={{ $json.fileName }}',
    driveId: { __rl: true, value: 'My Drive', mode: 'list', cachedResultName: 'My Drive' }, folderId: { __rl: true, value: 'root', mode: 'list', cachedResultName: '/ (Root folder)' }, options: {} },
    { notes: 'Select your Google Drive credential and a folder you share with the client. No Google account? Deactivate this node: each file is then referenced by its SHA-256 and you send the file yourself.', notesInFlow: true });
  add('Pair digest with original', 'merge', 3, [2420, 200], { mode: 'combine', combineBy: 'combineByPosition', options: {} },
    { notes: 'Waits for both the digest and the stored original of each file.', notesInFlow: true });
  add('Freeze request', 'code', 2, [2640, 200], { jsCode: 'const freeze=' + freezeRequest.toString() + ";\nconst plan=$('Plan delivery').first().json;\n"
    + "const files=$input.all().map(({json:j})=>({criterionId:j.criterionId,name:j.fileName,size:j.fileSize,sha256:j.sha256,...(j.kind==='drive#file'?{driveFileId:String(j.id||'')}:{})}));\n"
    + "const journal=$getWorkflowStaticData('global');const entry=journal.projects&&journal.projects[plan.projectId];\nif(!entry||entry.round!==plan.round)throw new Error('The reserved request identity was not found. Start the form again from its first page.');\n"
    + "const frozen=freeze(plan,$('Add materials').first().json,files,entry);\nreturn [{json:frozen}];" },
    { notes: 'Builds the request once. The same files for the same round always reuse the same request identity.', notesInFlow: true });
  add('Prepare saved job', 'httpRequest', 4.2, [2860, 200], http('POST', "={{ '" + API + "/jobs' }}", '={{ JSON.stringify($json.request) }}'),
    { notes: HEADER_AUTH_NOTE + ' Saves the job in ProofTask. Nothing is sent to the client here.', notesInFlow: true });
  add('Review prepared job', 'code', 2, [3080, 200], { jsCode: 'const review=' + reviewPrepared.toString() + ";\nconst plan=$('Plan delivery').first().json,out=review(plan,$('Freeze request').first().json.request,$input.first().json);\n"
    + "if(out.retireIdentity){const journal=$getWorkflowStaticData('global');const entry=journal.projects&&journal.projects[plan.projectId];if(entry&&entry.round===plan.round){entry.frozen=null;entry.next=null;}}\nreturn [{json:out}];" });
  add('Confirm sending', 'form', 2.5, [3300, 200], { operation: 'page', defineForm: 'json', jsonOutput: '={{ $json.fields }}',
    options: { formTitle: "={{ $json.prepared ? 'Check before sending' : 'Not sent' }}", formDescription: "={{ $json.prepared ? 'This is the exact delivery saved in ProofTask. It is sent only if you choose to send it.' : 'Read what happened below.' }}", buttonLabel: 'Confirm' } },
    { notes: 'The one deliberate confirmation. The choice names the saved job it sends.', notesInFlow: true });
  add('Confirmed this job?', 'if', 2.2, [3520, 200], equals('confirmed', "={{ $('Review prepared job').first().json.prepared === true && $json.decision === $('Review prepared job').first().json.confirmPhrase }}", ''));
  add('Submit saved job', 'httpRequest', 4.2, [3740, 100], http('POST', "={{ '" + API + "/jobs/' + $('Review prepared job').first().json.jobId + '/submit' }}", '={{ JSON.stringify({ confirmed: true }) }}'),
    { notes: HEADER_AUTH_NOTE + ' Sends exactly the saved job. It runs once; an unclear answer is settled by the read that follows.', notesInFlow: true });
  add('Read project back', 'httpRequest', 4.2, [3960, 100], http('GET', "={{ '" + API + "/projects/' + $('Plan delivery').first().json.projectId }}"),
    { notes: HEADER_AUTH_NOTE + ' Read-only. The delivery counts as sent only if this read shows it.', notesInFlow: true });
  add('Result', 'code', 2, [4180, 300], { jsCode: 'const result=' + signoffResult.toString() + ";\nconst ran=name=>$(name).isExecuted?$(name).first().json:null;\n"
    + "const plan=$('Plan delivery').first().json,sent=ran('Submit saved job');\nconst out=result(plan,ran('Review prepared job'),(ran('Confirm sending')||{}).decision,sent,sent?ran('Read project back'):null);\n"
    + "if(out.retireIdentity){const journal=$getWorkflowStaticData('global');const entry=journal.projects&&journal.projects[plan.projectId];if(entry&&entry.round===plan.round){entry.frozen=null;entry.next=null;}}\nreturn [{json:out}];" });
  add('Show result', 'form', 2.5, [4400, 300], { operation: 'completion', respondWith: 'showText', responseText: '={{ $json.html }}' });
  edge('Send a delivery for sign-off', SETTINGS); edge(SETTINGS, 'Read project'); edge('Read project', 'Plan delivery'); edge('Plan delivery', 'Ready to send?');
  edge('Ready to send?', 'Export a workflow?', 0); edge('Ready to send?', 'Result', 1);
  edge('Export a workflow?', 'Get workflow from this n8n', 0); edge('Export a workflow?', 'Add materials', 1);
  edge('Get workflow from this n8n', 'Remove credentials from export'); edge('Remove credentials from export', 'Add materials');
  edge('Add materials', 'One item per file'); edge('One item per file', 'Hash file'); edge('One item per file', 'Keep original in Google Drive'); edge('Hash file', 'Pair digest with original'); edge('Pair digest with original', 'Freeze request');
  connections['Keep original in Google Drive'] = { main: [[{ node: 'Pair digest with original', type: 'main', index: 1 }]] };
  edge('Freeze request', 'Prepare saved job'); edge('Prepare saved job', 'Review prepared job'); edge('Review prepared job', 'Confirm sending'); edge('Confirm sending', 'Confirmed this job?');
  edge('Confirmed this job?', 'Submit saved job', 0); edge('Confirmed this job?', 'Result', 1); edge('Submit saved job', 'Read project back'); edge('Read project back', 'Result'); edge('Result', 'Show result');
  note('Start here', [-660, -60], 600, 900, `## Send a delivery to your client for sign-off

For automation consultants and freelancers who hand work over to a client. Open the form, name the ProofTask project, add the files for each agreed criterion, check the exact delivery and confirm once. The client then accepts or asks for changes in ProofTask, and you get a signed record of that decision.

### How it works
1. The form reads the project and builds one section per criterion from the agreement itself.
2. n8n computes each file's size and SHA-256 from the uploaded bytes. No JSON to write and no script to run.
3. ProofTask saves the delivery as a job. You see exactly that job and choose to send it.
4. If the client asks for changes, run the same form for the same project: the revision answers that request.

### Setup (about 5 minutes)
1. In ProofTask, authorize an Agent for your project with **Submit materials** and copy the token.
2. In n8n, create a **Header Auth** credential: Name \`Authorization\`, Value \`Bearer <token>\`. Select it on the four HTTP Request nodes.
3. Select your Google Drive credential and a shared folder on **Keep original in Google Drive**, or deactivate that node.
4. Publish the workflow and open the form's Production URL.

[Full guide](${GUIDE})

Nothing here accepts, signs or pays for the client. If a person must act first, the form says who and where, and stops.`, 1);
  note('Read and plan', [160, 120], 660, 400, '## 1. Read the project\nOnly reads. Stops with a clear page when the delivery is already with the client, already accepted, or waiting for a person (for example a personal signature).');
  note('Optional export', [840, -60], 660, 200, '## Optional: attach an n8n workflow\nExports the named workflow from your own instance without credential bindings.');
  note('Materials', [1500, 60], 1080, 500, '## 2. Files for each criterion\nUploads are hashed in n8n. Originals go to your Drive folder, or stay with you if the Drive node is deactivated.');
  note('Prepare and confirm', [2600, 60], 1080, 360, '## 3. Save, show, confirm\nThe request is frozen with one identity, saved as a job, and shown to you. Sending needs your explicit choice of that job.');
  note('Send and verify', [3700, -40], 880, 520, '## 4. Send and read back\nThe saved job is submitted once. The result page reports "sent" only when the project itself shows this delivery, and links to the project page where you follow the client\'s review.');
  return { name: 'Send client deliveries for sign-off with ProofTask forms and Google Drive', nodes, connections, active: false, settings, pinData: {}, tags: [] };
}

const noticeCode = (jobs, project, projectId) => 'const notice=' + decisionNotice.toString() + ';\nconst fresh=' + newNotices.toString() + ';\n'
  + 'const notices=' + jobs + '.map((item,i)=>notice(' + projectId + ',item.json,' + project + '[i]?' + project + '[i].json:null,$(\'' + SETTINGS + '\').first().json.baseUrl,$(\'' + SETTINGS + '\').first().json.locale));\n'
  + "return fresh(notices,$getWorkflowStaticData('global')).map(json=>({json}));";

export function clientSignoffNotifyWorkflow() {
  const { nodes, connections, add, edge, note, http } = canvas('pt-signoff-notify-');
  add('Project event', 'webhook', 2, [0, 300], { httpMethod: 'POST', path: 'prooftask-client-decision', responseMode: 'responseNode', options: { rawBody: true } },
    { notes: 'Use this HTTPS Production URL as the target when you create the ProofTask webhook subscription.', notesInFlow: true });
  add('Exact signed bytes', 'code', 2, [220, 300], { jsCode: "const hook=$input.first();const raw=await this.helpers.getBinaryDataBuffer(0,'data');\nif(raw.length>8192)throw new Error('EVENT_TOO_LARGE');\n"
    + "const sent=hook.json.headers['prooftask-subscription-id'];\n"
    + "return [{json:{sentSubscriptionId:typeof sent==='string'&&/^wh_[a-f0-9-]{36}$/.test(sent)?sent:'',rawBody:raw.toString('utf8'),timestamp:hook.json.headers['prooftask-timestamp'],signature:hook.json.headers['prooftask-signature']}}];" });
  add(SETTINGS, 'set', 3.4, [440, 300], { assignments: { assignments: [baseUrlAssignment, localeAssignment,
    { id: 'subscription', name: 'subscriptionId', value: "={{ $json.sentSubscriptionId || 'REPLACE_SUBSCRIPTION_ID' }}", type: 'string' }] }, includeOtherFields: true, options: {} },
    { notes: BASE_URL_NOTE + LOCALE_NOTE + ' The subscription ID arrives with each event; only if a proxy removes the prooftask-subscription-id header, replace REPLACE_SUBSCRIPTION_ID with the wh_… ID.', notesInFlow: true });
  add('Verify event', 'httpRequest', 4.2, [660, 300], { ...http('POST', "={{ '" + API + "/webhooks/' + encodeURIComponent($json.subscriptionId) + '/verify' }}", '={{ JSON.stringify({rawBody:$json.rawBody,timestamp:$json.timestamp,signature:$json.signature}) }}'),
    options: { timeout: 20000, allowUnauthorizedCerts: false, redirect: { redirect: { followRedirects: false, maxRedirects: 0 } }, response: { response: { responseFormat: 'json', neverError: false } } } },
    { notes: HEADER_AUTH_NOTE + ' Use the token that created the subscription. A forged, changed, expired or test event fails here and nothing is notified.', notesInFlow: true });
  add('Read saved deliveries', 'httpRequest', 4.2, [880, 300], http('GET', "={{ '" + API + "/jobs?projectId=' + encodeURIComponent($json.event.projectId) }}"),
    { notes: HEADER_AUTH_NOTE + ' Read-only. The decision is taken from the saved delivery, not from the event.', notesInFlow: true });
  add('Read client comments', 'httpRequest', 4.2, [1100, 300], http('GET', "={{ '" + API + "/projects/' + encodeURIComponent($('Verify event').first().json.event.projectId) }}"),
    { notes: HEADER_AUTH_NOTE + ' Read-only.', notesInFlow: true });
  add('Acknowledge verified event', 'respondToWebhook', 1.1, [1320, 300], { respondWith: 'noData', options: { responseCode: 200 } },
    { notes: 'Answers ProofTask only after the event was verified and the delivery was read. An unverified call never gets this far and receives an error.', notesInFlow: true });
  add('Decision notice', 'code', 2, [1540, 300], { jsCode: noticeCode("$('Read saved deliveries').all()", "$('Read client comments').all()", "$('Verify event').first().json.event.projectId") },
    { notes: 'One message per decision. A repeated event does not notify twice. A failed read says UNKNOWN, never accepted.', notesInFlow: true });
  add('Tell me in Slack', 'slack', 2.3, [1760, 220], slackMessage, { notes: 'Select a Slack credential and your own channel. The message holds the decision, the client\'s comments and the project link.', notesInFlow: true });
  add('Tell me by email', 'emailSend', 2.1, [1760, 420], emailMessage, { disabled: true, notes: 'Optional. Activate, select an SMTP credential and set From and To.', notesInFlow: true });
  edge('Project event', 'Exact signed bytes'); edge('Exact signed bytes', SETTINGS); edge(SETTINGS, 'Verify event'); edge('Verify event', 'Read saved deliveries'); edge('Read saved deliveries', 'Read client comments');
  edge('Read client comments', 'Acknowledge verified event'); edge('Acknowledge verified event', 'Decision notice'); edge('Decision notice', 'Tell me in Slack'); edge('Decision notice', 'Tell me by email');
  note('Start here', [-660, 40], 600, 640, `## Tell me when the client decides

Companion to **Send client deliveries for sign-off**. When the client accepts, asks for changes or rejects, when the agreement ends by termination, or when the result record is issued, ProofTask calls this webhook. The workflow verifies the signed event, reads the saved delivery, the client's comments and the result record status, and messages you.

### Setup
1. Select the same **Header Auth** credential on the three HTTP Request nodes.
2. Publish the workflow and copy the webhook's Production URL (public HTTPS).
3. Create a ProofTask webhook subscription for your project with that URL, including record.issued and result.state_changed. Nothing to paste: each event carries its subscription ID.
4. Select your Slack credential and channel, or activate the email node.
5. Optional: set locale on **ProofTask settings** (en, zh-CN, ja, ko, ar, es, pt-BR) for the language of the messages.

No public URL? Use the scheduled status check instead. [Full guide](${GUIDE})

A notification is information for you. It never accepts, submits or pays.`, 1);
  note('Verify', [160, 140], 660, 360, '## 1. Verify the exact bytes\nThe raw body and signature are checked by ProofTask before anything else runs.');
  note('Read', [840, 140], 640, 360, '## 2. Read the saved delivery\nThe decision is read fresh and tied to the exact delivery you sent.');
  note('Notify', [1500, 100], 480, 500, '## 3. Notify once\nSlack by default; email is optional.');
  return { name: 'Get notified when a client decides on a ProofTask delivery', nodes, connections, active: false, settings, pinData: {}, tags: [] };
}

export function clientSignoffStatusWorkflow() {
  const { nodes, connections, add, edge, note, http } = canvas('pt-signoff-status-');
  add('Every 15 minutes', 'scheduleTrigger', 1.2, [0, 300], { rule: { interval: [{ field: 'minutes', minutesInterval: 15 }] } });
  add(SETTINGS, 'set', 3.4, [110, 500], { assignments: { assignments: [baseUrlAssignment, localeAssignment] }, includeOtherFields: true, options: {} }, { notes: BASE_URL_NOTE + LOCALE_NOTE, notesInFlow: true });
  add('Read my projects', 'httpRequest', 4.2, [220, 300], http('GET', "={{ '" + API + "/me' }}"), { notes: HEADER_AUTH_NOTE + ' Lists the projects this token was granted. Read-only.', notesInFlow: true });
  add('One item per project', 'code', 2, [440, 300], { jsCode: "const me=$input.first().json;const ids=me.statusCode===200&&Array.isArray(me.body&&me.body.projectIds)?me.body.projectIds.filter(id=>/^delivery_[a-f0-9-]{36}$/.test(id)).slice(0,50):null;\n"
    + "return ids?ids.map(projectId=>({json:{projectId}})):[{json:{projectId:'unreadable'}}];" },
    { notes: 'If the project list cannot be read, one UNKNOWN notice is produced instead of silence.', notesInFlow: true });
  add('Read saved deliveries', 'httpRequest', 4.2, [660, 300], http('GET', "={{ '" + API + "/jobs?projectId=' + encodeURIComponent($json.projectId) }}"), { notes: HEADER_AUTH_NOTE + ' Read-only.', notesInFlow: true });
  add('Read client comments', 'httpRequest', 4.2, [880, 300], http('GET', "={{ '" + API + "/projects/' + encodeURIComponent($('One item per project').item.json.projectId) }}"), { notes: HEADER_AUTH_NOTE + ' Read-only.', notesInFlow: true });
  add('Status notice', 'code', 2, [1100, 300], { jsCode: "const ids=$('One item per project').all().map(i=>i.json.projectId);\n" + noticeCode("$('Read saved deliveries').all()", '$input.all()', 'ids[i]') },
    { notes: 'Notifies only when a project\'s status changed since the last check. A failed read says UNKNOWN, never accepted.', notesInFlow: true });
  add('Tell me in Slack', 'slack', 2.3, [1320, 220], slackMessage, { notes: 'Select a Slack credential and your own channel.', notesInFlow: true });
  add('Tell me by email', 'emailSend', 2.1, [1320, 420], emailMessage, { disabled: true, notes: 'Optional. Activate, select an SMTP credential and set From and To.', notesInFlow: true });
  edge('Every 15 minutes', SETTINGS); edge(SETTINGS, 'Read my projects'); edge('Read my projects', 'One item per project'); edge('One item per project', 'Read saved deliveries'); edge('Read saved deliveries', 'Read client comments');
  edge('Read client comments', 'Status notice'); edge('Status notice', 'Tell me in Slack'); edge('Status notice', 'Tell me by email');
  note('Start here', [-660, 40], 600, 640, `## Check client decisions on a schedule

Companion to **Send client deliveries for sign-off** for people who cannot expose a webhook. Every 15 minutes it reads the deliveries you sent and messages you when a client accepted, asked for changes or rejected, when an agreement ended by termination, and when its result record is issued.

### Setup
1. Select the same **Header Auth** credential on the three HTTP Request nodes.
2. Select your Slack credential and channel, or activate the email node.
3. Optional: set locale on **ProofTask settings** (en, zh-CN, ja, ko, ar, es, pt-BR) for the language of the messages.
4. Publish the workflow.

It reads every project your token was granted, so there is nothing else to configure. [Full guide](${GUIDE})

Read-only: it never submits, accepts or pays. If ProofTask cannot be read, you get one UNKNOWN notice, never an acceptance.`, 1);
  note('Read', [160, 140], 880, 360, '## 1. Read saved deliveries\nOne read per project of the deliveries sent with this token, plus the client\'s comments.');
  note('Notify', [1060, 100], 480, 500, '## 2. Notify on change\nThe last status per project is remembered, so each decision is reported once.');
  return { name: 'Check ProofTask client decisions on a schedule and notify by Slack or email', nodes, connections, active: false, settings, pinData: {}, tags: [] };
}

export const clientSignoffExports = { 'client-signoff.json': clientSignoffWorkflow, 'client-signoff-notify.json': clientSignoffNotifyWorkflow, 'client-signoff-status.json': clientSignoffStatusWorkflow };
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [file, build] of Object.entries(clientSignoffExports)) writeFileSync(new URL('../n8n/' + file, import.meta.url), JSON.stringify(build(), null, 2) + '\n');
  console.log('Built inactive client sign-off, notification and status workflows.');
}
