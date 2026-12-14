#!/usr/bin/env node
// Actual n8n engine (running server, published workflows, real form pages) + actual isolated Prooftask API.
// Slack calls from the native Slack node go to a local contract simulation through the existing loopback bridge;
// the Google Drive node is replaced by a local stub in the disposable copy. No external business writes.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, createHash, createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createServer, request as httpRequest } from 'node:http';
import { createServer as netServer } from 'node:net';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { pointUrlAt } from './n8n-base-url.mjs';
import { SETTINGS } from './build-n8n-client-signoff.mjs';

const source = process.env.PROOFTASK_SOURCE_ROOT, cli = process.env.N8N_CLI, PINNED = '2.39.8';
if (!source || !cli) throw new Error('Set PROOFTASK_SOURCE_ROOT to a Prooftask checkout and N8N_CLI to the n8n ' + PINNED + ' executable.');
const load = path => import(pathToFileURL(resolve(source, path)).href);
const [{ PilotStore, PilotService, authorityScopesForRole, createPilotServer }, { AgentWorkflows }, { supplierDesignation }, { testTerms }] = await Promise.all([
  load('src/runtime/index.ts'), load('src/runtime/agents.ts'), load('tests/supplier-identity-fixture.ts'), load('tests/explicit-terms-fixture.ts')]);
// The scheduled check runs every STATUS_INTERVAL_S seconds here (every 15 minutes as exported). One run reads /me, the jobs and
// the project of every granted project (about 4-5 s against this service), and saves its notice memory only when it ends,
// so the interval must exceed one run: overlapping runs would both start from the old memory. QUIET_MS spans two later runs.
const STATUS_INTERVAL_S = 10, QUIET_MS = 2 * STATUS_INTERVAL_S * 1000 + 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha256 = value => createHash('sha256').update(value).digest('hex');
const freePort = () => new Promise(done => { const s = netServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });
const steps = [];
const pass = (id, claim, facts = {}) => { steps.push({ id, result: 'PASS', claim, ...facts }); console.log('PASS ' + id + ': ' + claim); };

// ---- Isolated Prooftask service with distinct synthetic buyer and supplier identities -------------------
const at = new Date().toISOString(), home = mkdtempSync(join(tmpdir(), 'pt-n8n-signoff-'));
const keys = generateKeyPairSync('ed25519');
const store = new PilotStore(':memory:');
const runtime = new PilotService({ store, signer: { keyId: 'synthetic-n8n-signoff', privateKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() } });
const service = runtime.acceptance, agents = new AgentWorkflows(store, service);
const principal = id => store.createPrincipalToken({ tenantId: id, organizationId: id, actorId: id + '@example.test', verifiedEmail: { email: id + '@example.test', verifiedAt: at }, role: 'TECHNICAL_OWNER', organizationRelationship: 'EMPLOYEE', authorityStatus: 'ADMIN_APPROVED', authorityReference: 'urn:test:' + id, authorityScopes: authorityScopesForRole('TECHNICAL_OWNER') }, at, new Date(Date.now() + 86400000).toISOString()).principal;
const buyer = principal('signoff-buyer'), supplier = principal('signoff-supplier');
// The six required criteria of the public business-automation template, read from the service's own catalog.
const catalog = JSON.parse(readFileSync(resolve(source, 'src/runtime/public-specifications.json'), 'utf8'));
const template = (Array.isArray(catalog) ? catalog : Object.values(catalog).find(Array.isArray)).find(s => s.slug === 'business-automation').template;
const criteria = template.criteria.filter(c => !c.optional).map(c => ({ id: c.id, title: c.title, requirement: c.requirement.replace(/\[\[|\]\]/g, ''), evidenceRequired: c.evidenceRequired }));
assert.deepEqual(criteria.map(c => c.id), ['test-cases', 'live-run', 'failure-alerts', 'run-history', 'handover', 'no-leftovers']);
const deadline = new Date(Date.now() + 86400000).toISOString();
function agreedProject(title) {
  const project = service.create(buyer, { requestId: randomUUID(), title, scope: 'Synthetic n8n workflow handover used to exercise client sign-off.', buyerName: 'Synthetic Buyer', providerName: 'Synthetic Supplier', deadline, termsPolicy: testTerms(deadline), materialPolicy: 'FILE_DIGESTS', baselineStatement: 'No delivery has been submitted.', criteria });
  const capability = service.rotateLink(buyer, project.taskId, project.agreement.digest, supplierDesignation(service, buyer, project.taskId, supplier.actorId));
  store.putSelfServiceRecord('supplier-recipient', project.taskId, { email: supplier.actorId, capabilityId: capability.capabilityId });
  service.linkSupplierWorkspace(supplier, capability.token, true);
  service.respond(capability.token, { requestId: randomUUID(), agreementDigest: project.agreement.digest, action: 'ACCEPT', actorId: supplier.actorId, actorRole: supplier.role, authorityAttested: true, reason: 'Accept the exact synthetic agreement.' }, supplier);
  return project.taskId;
}
const projectA = agreedProject('Synthetic lead intake automation'), projectB = agreedProject('Synthetic invoice reminder automation'), projectC = agreedProject('Synthetic support triage automation');
const grant = agents.create(supplier, { requestId: randomUUID(), name: 'Synthetic client sign-off', projectIds: [projectA, projectB, projectC], actions: ['SUBMIT_MATERIALS'], expiresAt: new Date(Date.now() + 3600000).toISOString(), confirmed: true, completionConfirmed: false });
const n8nPort = await freePort(), brokerPort = await freePort(), cliBrokerPort = await freePort(), cliPort = await freePort(), n8nOrigin = 'http://127.0.0.1:' + n8nPort;
// Deliver signed project events to the local n8n webhook with the same headers and signature the HTTPS sender uses.
const deliveries = [], transportErrors = [];
const projectWebhookTransport = async input => {
  const headers = { 'content-type': 'application/json', 'prooftask-event-id': input.eventId, 'prooftask-delivery-id': input.deliveryId, 'prooftask-timestamp': input.timestamp, 'prooftask-signature': 'v1=' + createHmac('sha256', input.secret).update(input.timestamp + '.' + input.body).digest('hex') };
  try {
    const response = await fetch(n8nOrigin + '/webhook/prooftask-client-decision', { method: 'POST', headers, body: input.body, signal: AbortSignal.timeout(30000) });
    deliveries.push({ headers, body: input.body, status: response.status, answer: (await response.text()).slice(0, 300) });
    return response.status;
  } catch (error) { transportErrors.push(String(error?.cause?.code || error?.message)); throw error; }
};
// Links in API answers name the service's public origin. Production configures it (canonicalOrigin); without it a local
// server names the origin the request reached (127.0.0.1), which the workflows rightly refuse to link. The exported
// workflows keep their default address, so the service is given the same one.
const api = createPilotServer({ service: runtime, projectWebhookTransport, canonicalOrigin: 'https://prooftask.com', issuer: { keyId: 'synthetic-n8n-signoff', algorithm: 'Ed25519', publicKeyPem: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(), fingerprintSha256: sha256(keys.publicKey.export({ type: 'spki', format: 'der' })) } });
await new Promise(r => api.listen(0, '127.0.0.1', r));
const apiPort = api.address().port;
// A forwarding proxy records every Agent API call and can lose one response or one request on demand.
const calls = []; let fault = null;
const proxy = createServer((req, res) => {
  const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => {
    const body = Buffer.concat(chunks), path = req.url.replace('/api/agents/v1', ''), entry = { method: req.method, path, status: null, requestId: null };
    if (req.method === 'POST' && path === '/jobs') { try { entry.requestId = JSON.parse(body).requestId; } catch {} }
    calls.push(entry);
    const active = fault && fault.method === req.method && fault.match.test(path) ? fault : null;
    if (active) fault = null;
    if (active?.mode === 'lose-request') { entry.status = 'request lost before the service'; return req.socket.destroy(); }
    const upstream = httpRequest({ host: '127.0.0.1', port: apiPort, method: req.method, path: req.url, headers: { ...req.headers, host: '127.0.0.1:' + apiPort } }, up => {
      const parts = []; up.on('data', c => parts.push(c)); up.on('end', () => {
        if (active?.mode === 'lose-response') { entry.status = 'service answered ' + up.statusCode + '; response lost'; return req.socket.destroy(); }
        entry.status = up.statusCode; res.writeHead(up.statusCode, up.headers); res.end(Buffer.concat(parts));
      });
    });
    upstream.on('error', () => { entry.status = 'upstream error'; res.destroy(); }); upstream.end(body);
  });
});
await new Promise(r => proxy.listen(0, '127.0.0.1', r));
const proxyOrigin = 'http://127.0.0.1:' + proxy.address().port;
const writes = (from = 0) => calls.slice(from).filter(c => c.method === 'POST' && (c.path === '/jobs' || c.path.endsWith('/submit')));
// Local provider simulation: Slack Web API contract (reached by the native Slack node) and a Drive upload stub.
const slack = [], driveUploads = [];
const fixture = createServer(async (req, res) => {
  const parts = []; for await (const c of req) parts.push(c); const raw = Buffer.concat(parts);
  const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (req.url.startsWith('/slack/api/chat.postMessage') && req.method === 'POST') {
    if (req.headers.authorization !== 'Bearer xoxb-mock-slack-token') return send(401, { ok: false, error: 'invalid_auth' });
    const value = String(req.headers['content-type']).includes('json') ? JSON.parse(raw.toString() || '{}') : Object.fromEntries(new URLSearchParams(raw.toString()));
    if (!['CNOTIFY', 'CSTATUS'].includes(value.channel) || typeof value.text !== 'string' || !value.text) return send(200, { ok: false, error: 'invalid_arguments' });
    const ts = (slack.length + 1) + '.000001'; slack.push({ channel: value.channel, text: value.text, ts }); return send(200, { ok: true, channel: value.channel, ts, message: { text: value.text } });
  }
  if (req.url === '/drive-stub/upload' && req.method === 'POST') { const id = 'synthetic-drive-file-' + String(driveUploads.length + 1).padStart(4, '0'); driveUploads.push({ id, size: raw.length, sha256: sha256(raw) }); return send(200, { kind: 'drive#file', id, name: 'stub' }); }
  send(404, { ok: false, error: 'unsupported_mock_method' });
});
await new Promise(r => fixture.listen(0, '127.0.0.1', r));
const fixtureOrigin = 'http://127.0.0.1:' + fixture.address().port;

// ---- Disposable n8n instance ---------------------------------------------------------------------------
const env = { ...process.env, NODE_OPTIONS: [process.env.NODE_OPTIONS, '--no-node-snapshot', '--require=' + JSON.stringify(fileURLToPath(new URL('./n8n-lab/provider-redirect.cjs', import.meta.url)))].filter(Boolean).join(' '),
  N8N_LAB_PROVIDER_ORIGIN: fixtureOrigin, N8N_USER_FOLDER: home, N8N_ENCRYPTION_KEY: 'synthetic-signoff-engine-test', N8N_DIAGNOSTICS_ENABLED: 'false', N8N_VERSION_NOTIFICATIONS_ENABLED: 'false', N8N_TEMPLATES_ENABLED: 'false',
  N8N_PERSONALIZATION_ENABLED: 'false', N8N_RUNNERS_MODE: 'internal', N8N_RUNNERS_BROKER_PORT: String(brokerPort), N8N_LOG_LEVEL: process.env.N8N_LOG_LEVEL || 'error', N8N_PORT: String(n8nPort), N8N_HOST: '127.0.0.1', N8N_LISTEN_ADDRESS: '127.0.0.1',
  N8N_WEBHOOK_URL: n8nOrigin + '/', WEBHOOK_URL: n8nOrigin + '/', N8N_SECURE_COOKIE: 'false' };
const redact = text => text.replaceAll(grant.token, '[synthetic credential]');
async function run(args) {
  const output = await new Promise((done, reject) => {
    const child = spawn(cli, args, { env: { ...env, N8N_RUNNERS_BROKER_PORT: String(cliBrokerPort), N8N_PORT: String(cliPort) }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '';
    child.stdout.on('data', b => out += b); child.stderr.on('data', b => out += b);
    const timer = setTimeout(() => child.kill('SIGKILL'), 180000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', status => { clearTimeout(timer); done({ status, out: redact(out) }); });
  });
  if (output.status !== 0) throw new Error(output.out);
  return output;
}
const exportsDir = new URL('../n8n/', import.meta.url);
const exportBytes = name => readFileSync(new URL(name, exportsDir));
const exportSha256 = Object.fromEntries(['client-signoff.json', 'client-signoff-notify.json', 'client-signoff-status.json'].map(n => [n, sha256(exportBytes(n))]));
const credentialIds = { header: '11111111-2222-4333-8444-000000000001', slack: '11111111-2222-4333-8444-000000000002', n8n: '11111111-2222-4333-8444-000000000003' };
// Only transport and credential selection change in the disposable copies; every Code node, form and branch is the export's.
function testCopy(name, id, changes = {}) {
  const flow = JSON.parse(exportBytes(name)); flow.id = id; flow.name += ' (' + id + ')';
  for (const node of flow.nodes) {
    if (node.webhookId) node.webhookId = randomUUID();
    if (node.type.endsWith('.httpRequest')) { node.parameters.url = pointUrlAt(node.parameters.url, proxyOrigin, SETTINGS); node.credentials = { httpHeaderAuth: { id: credentialIds.header, name: 'Simulation only: Prooftask agent' } }; }
    if (node.type.endsWith('.slack')) { node.parameters.channelId.value = changes.channel; node.credentials = { slackApi: { id: credentialIds.slack, name: 'Simulation only: Slack' } }; }
    if (node.type.endsWith('.n8n')) node.credentials = { n8nApi: { id: credentialIds.n8n, name: 'Simulation only: this n8n' } };
    if (node.type.endsWith('.formTrigger')) node.parameters.options.path = id + '-form';
    if (node.type.endsWith('.googleDrive')) {
      if (changes.drive === 'deactivated') node.disabled = true;
      else Object.assign(node, { type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, parameters: { method: 'POST', url: fixtureOrigin + '/drive-stub/upload', sendBody: true, contentType: 'binaryData', inputDataFieldName: 'data', options: {} } });
    }
    if (node.name === SETTINGS && changes.subscriptionId) node.parameters.assignments.assignments.find(a => a.name === 'subscriptionId').value = changes.subscriptionId;
    if (node.type.endsWith('.scheduleTrigger')) node.parameters = { rule: { interval: [{ field: 'seconds', secondsInterval: STATUS_INTERVAL_S }] } };
  }
  return flow;
}
const db = () => new DatabaseSync(join(home, '.n8n', 'database.sqlite'), { readOnly: true });
const staticData = id => { const d = db(); try { return JSON.parse(d.prepare('select staticData from workflow_entity where id = ?').get(id)?.staticData || 'null'); } finally { d.close(); } };
const journal = (flowId, projectId) => staticData(flowId)?.global?.projects?.[projectId] ?? null;

// ---- Browser-equivalent form driver --------------------------------------------------------------------
const text = async response => ({ status: response.status, body: await response.text() });
async function settle(waiting) {
  const url = new URL(waiting); url.pathname += '/n8n-execution-status';
  for (let i = 0; i < 300; i++) { const state = (await (await fetch(url, { signal: AbortSignal.timeout(10000) })).text()).trim(); if (!['running', 'new', 'null', ''].includes(state)) return state; await sleep(100); }
  throw new Error('The form execution did not reach its next page.');
}
// The status endpoint can still report the previous page for a moment after a submit, so wait for the page that is expected next.
async function showPage(waiting, expected) {
  let page = { status: 0, body: '' };
  for (let i = 0; i < 150; i++) {
    assert.equal(await settle(waiting), 'form-waiting');
    page = await text(await fetch(waiting, { signal: AbortSignal.timeout(15000) }));
    if (page.status === 200 && expected.test(page.body)) return page.body;
    await sleep(200);
  }
  throw new Error('Expected page ' + expected + ' did not appear: ' + page.status + ' ' + page.body.replace(/<script[^]*?<\/script>|<style[^]*?<\/style>/g, '').replace(/\s+/g, ' ').slice(0, 600));
}
const MATERIALS = /Materials for |<h2>/, CONFIRM = /Check before sending|Not sent/, RESULT = /<h2>/;
async function post(url, fields) {
  const form = new FormData();
  for (const [key, value] of fields) Array.isArray(value) ? form.append(key, new Blob([value[1]]), value[0]) : form.append(key, value);
  const response = await text(await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(30000) }));
  assert.equal(response.status, 200, response.body.slice(0, 300)); return JSON.parse(response.body).formWaitingUrl;
}
const formUrl = flowId => n8nOrigin + '/form/' + flowId + '-form';
const start = async (flowId, projectId, summary, workflowExport = '') => { const waiting = await post(formUrl(flowId), [['field-0', 'https://prooftask.com/provider?delivery=' + projectId], ['field-1', summary], ['field-2', workflowExport]]); return { waiting, page: await showPage(waiting, MATERIALS) }; };
const plain = html => html.replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
// Materials page layout: [client request], then per criterion: description, statement, files; [export target].
const materialsFields = (uploads, { correcting = false, attach = null, statements = {} } = {}) => {
  const offset = correcting ? 1 : 0, fields = [];
  criteria.forEach((c, i) => { fields.push(['field-' + (offset + 3 * i + 1), statements[c.id] ?? 'Synthetic statement for ' + c.id + '.']); for (const file of uploads[c.id] || []) fields.push(['field-' + (offset + 3 * i + 2), file]); });
  if (attach) fields.push(['field-' + (offset + 3 * criteria.length), attach]); // after the three fields of every criterion
  return fields;
};
const confirmPhrase = page => plain(/Send job …[a-f0-9]{8} to [^<"']+ for sign-off/.exec(page)?.[0] || '');
const finish = async (waiting, decision) => { const next = await post(waiting, [['field-1', decision]]); return plain(await showPage(next, RESULT)); };
const jobs = () => store.listSelfServiceRecords('automation-job');
const project = id => service.get(buyer, id);
const upload = (name, content) => [name, Buffer.from(content)];
function buyerReview(projectId, action, reason, verdicts = {}) {
  const current = project(projectId);
  const next = { ACCEPT: 'NEXT_STEP', REQUEST_CHANGES: 'WAIT_FOR_CORRECTION' }[action];
  return service.review(buyer, projectId, { requestId: randomUUID(), agreementDigest: current.agreement.digest, submissionId: current.submission.id, expectedEventHash: current.headEventHash, action, reason, nextAction: next,
    criteria: current.submission.payload.items.map(item => ({ criterionId: item.criterionId, verdict: verdicts[item.criterionId]?.[0] ?? 'MET', materialAccess: 'AVAILABLE', note: verdicts[item.criterionId]?.[1] ?? 'Checked the exact synthetic file.', checkedFiles: item.files })) });
}
async function until(check, label, ms = 60000) { const end = Date.now() + ms; for (;;) { const value = check(); if (value) return value; if (Date.now() > end) throw new Error('Timed out waiting for ' + label); await sleep(250); } }
const messages = channel => slack.filter(m => m.channel === channel);

let server, serverLog = '';
try {
  const versionRun = await run(['--version']);
  const reported = versionRun.out.split(/\r?\n/).map(l => l.trim()).filter(l => /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(l));
  assert.equal(reported.length, 1); assert.equal(reported[0], PINNED, 'This fixture pins n8n ' + PINNED + '; do not label a different executable as this version.');
  const engineVersionObservation = { command: 'N8N_CLI --version', exitCode: versionRun.status, reportedVersion: reported[0], expectedVersion: PINNED, observedAt: new Date().toISOString() };

  const subscription = await (await fetch(proxyOrigin + '/api/agents/v1/webhooks', { method: 'POST', headers: { authorization: 'Bearer ' + grant.token, 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: randomUUID(), target: 'https://hooks.example.com/webhook/prooftask-client-decision', projectIds: [projectA], eventTypes: ['changes.requested', 'acceptance.decided', 'record.changed'], expiresAt: new Date(Date.now() + 86400000).toISOString(), confirmed: true }) })).json();
  assert.match(subscription.subscription.id, /^wh_/);
  const DRIVE = 'signoffDriveCopy01', URN = 'signoffUrnCopy0001', NOTIFY = 'signoffNotifyCopy1', STATUS = 'signoffStatusCopy1', PRISTINE = 'signoffPristine001', DELIVERABLE = 'syntheticDeliver01';
  const pristine = JSON.parse(exportBytes('client-signoff.json')); pristine.id = PRISTINE;
  const deliverable = { id: DELIVERABLE, name: 'Synthetic lead intake', active: false, settings: { executionOrder: 'v1' }, pinData: {}, connections: { 'On form entry': { main: [[{ node: 'Create CRM contact', type: 'main', index: 0 }]] } },
    nodes: [{ id: 'd1', name: 'On form entry', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 0], parameters: {} },
      { id: 'd2', name: 'Create CRM contact', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [220, 0], parameters: { method: 'POST', url: 'https://crm.example.test/contacts', authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth', options: {} }, credentials: { httpHeaderAuth: { id: credentialIds.header, name: 'Simulation only: Prooftask agent' } } }] };
  const flows = [testCopy('client-signoff.json', DRIVE), testCopy('client-signoff.json', URN, { drive: 'deactivated' }), testCopy('client-signoff-notify.json', NOTIFY, { channel: 'CNOTIFY', subscriptionId: subscription.subscription.id }),
    testCopy('client-signoff-status.json', STATUS, { channel: 'CSTATUS' }), pristine, deliverable];
  const credentials = [{ id: credentialIds.header, name: 'Simulation only: Prooftask agent', type: 'httpHeaderAuth', data: { name: 'Authorization', value: 'Bearer ' + grant.token } },
    { id: credentialIds.slack, name: 'Simulation only: Slack', type: 'slackApi', data: { accessToken: 'xoxb-mock-slack-token' } }];
  writeFileSync(join(home, 'credentials.json'), JSON.stringify(credentials), { mode: 0o600 }); await run(['import:credentials', '--input=' + join(home, 'credentials.json')]);
  writeFileSync(join(home, 'workflows.json'), JSON.stringify(flows), { mode: 0o600 }); await run(['import:workflow', '--input=' + join(home, 'workflows.json')]);
  for (const id of [DRIVE, URN, NOTIFY, STATUS, PRISTINE]) await run(['publish:workflow', '--id=' + id]);
  const imported = (() => { const d = db(); try { return JSON.parse(d.prepare('select nodes from workflow_entity where id = ?').get(PRISTINE).nodes); } finally { d.close(); } })();
  assert.equal(imported.length, pristine.nodes.length); assert.ok(imported.every(n => n.credentials === undefined));
  pass('import-unchanged-export', 'The unchanged client-signoff.json imports and publishes in n8n ' + PINNED + ' with no credentials attached.', { nodes: imported.length });

  server = spawn(cli, ['start'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', b => serverLog += b); server.stderr.on('data', b => serverLog += b);
  let ready = false;
  for (let i = 0; i < 600 && !ready && server.exitCode === null; i++) { try { ready = (await fetch(n8nOrigin + '/healthz/readiness', { signal: AbortSignal.timeout(2000) })).ok; } catch {} if (!ready) await sleep(300); }
  assert.ok(ready, 'n8n did not start: ' + redact(serverLog).slice(-2000));
  await sleep(1500);
  // Published workflows are activated one after another during startup; wait until every trigger answers.
  const registered = async path => { for (let i = 0; i < 200; i++) { const r = await fetch(n8nOrigin + path, { signal: AbortSignal.timeout(5000) }); const body = await r.text(); if (r.status !== 404) return { status: r.status, body }; await sleep(300); } return { status: 404, body: '' }; };
  const pristineForm = await registered('/form/prooftask-client-signoff'); assert.equal(pristineForm.status, 200); assert.match(pristineForm.body, /Send a delivery to your client for sign-off/);
  for (const id of [DRIVE, URN]) assert.equal((await registered('/form/' + id + '-form')).status, 200);
  await until(() => calls.some(c => c.path === '/me'), 'the first scheduled status read');

  // ---- A person must act first: the flow stops on its first read ---------------------------------------
  let view = agents.project(grant.token, projectB);
  agents.handoff(supplier, projectB, { mode: 'HUMAN', reason: 'Synthetic pause: a person reviews this project first.', automationRevision: view.automation.revision, expectedEventHash: view.project.headEventHash });
  let mark = calls.length;
  const paused = await start(DRIVE, projectB, 'Synthetic delivery for the paused project.');
  assert.match(paused.page, /A person must act first/); assert.match(paused.page, /resume automation/); assert.ok(paused.page.includes('https://prooftask.com/provider?delivery=' + projectB)); assert.match(paused.page, /does not retry/);
  assert.equal(writes(mark).length, 0); assert.ok(calls.slice(mark).every(c => c.method === 'GET')); assert.equal(jobs().length, 0); assert.equal(journal(DRIVE, projectB), null);
  pass('wait-for-human-on-read', 'A project paused for a person stops after one read with the instruction and the link; no job is prepared and nothing is retried.', { writes: 0, savedJobs: 0 });

  // ---- First delivery (six criteria, files hashed in n8n, originals to the Drive stub) -----------------
  const first = Object.fromEntries(criteria.map(c => [c.id, [upload(c.id + '-v1.txt', 'synthetic evidence v1 for ' + c.id + '\n')]]));
  first['test-cases'].push(upload('test-cases-raw.bin', Buffer.alloc(70000, 7)));
  mark = calls.length;
  let run1 = await start(DRIVE, projectA, 'First synthetic delivery of the lead intake automation.');
  for (const c of criteria) { assert.ok(plain(run1.page).includes(c.title), c.title); assert.ok(plain(run1.page).includes(c.evidenceRequired)); }
  assert.equal(new Set(run1.page.match(/\d\. Files/g) || []).size, 6);
  const reserved = journal(DRIVE, projectA);
  assert.match(reserved.next, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/); assert.equal(writes(mark).length, 0); assert.equal(jobs().length, 0);
  pass('form-from-agreement', 'The materials page is generated from the project\'s six agreed criteria (titles and required evidence) with one file field each.', { criterionIds: criteria.map(c => c.id) });
  pass('identity-persisted-before-send', 'One UUID v4 request identity is in the n8n database (workflow static data) while the materials page waits, before any write to Prooftask.', { requestId: reserved.next, writesSoFar: 0 });
  let confirmUrl = await post(run1.waiting, materialsFields(first)), confirmPage = await showPage(confirmUrl, CONFIRM);
  for (const [name, content] of Object.values(first).flat()) { assert.ok(confirmPage.includes(sha256(content)), 'SHA-256 of ' + name + ' computed in n8n'); assert.ok(confirmPage.includes(name)); }
  assert.ok(confirmPage.includes('https://drive.google.com/file/d/synthetic-drive-file-0001/view')); assert.match(plain(confirmPage), /first delivery/);
  assert.deepEqual(writes(mark).map(c => c.path), ['/jobs']); assert.equal(writes(mark)[0].requestId, reserved.next); assert.equal(jobs().length, 1);
  assert.equal(project(projectA).state, 'LOCKED', 'Preparing and showing never submits.');
  const phrase1 = confirmPhrase(confirmPage); assert.ok(phrase1);
  // The person declines: nothing is sent, the saved job stays unsent.
  let end = await finish(confirmUrl, 'Do not send');
  assert.match(end, /Nothing was sent/); assert.equal(project(projectA).state, 'LOCKED'); assert.equal(writes(mark).length, 1);
  pass('no-send-without-confirmation', 'Files are hashed in n8n from the uploaded bytes and the saved job is shown; choosing "Do not send" sends nothing.', { files: Object.values(first).flat().length, state: project(projectA).state });
  // Replay with the same files: the Drive stub hands out new file IDs, yet the frozen request and identity are reused.
  run1 = await start(DRIVE, projectA, 'First synthetic delivery of the lead intake automation.');
  confirmUrl = await post(run1.waiting, materialsFields(first)); confirmPage = await showPage(confirmUrl, CONFIRM);
  assert.equal(confirmPhrase(confirmPage), phrase1, 'The same saved job is shown again.'); assert.equal(jobs().length, 1);
  assert.deepEqual(writes(mark).map(c => c.requestId ?? c.path), [reserved.next, reserved.next]); assert.ok(confirmPage.includes('synthetic-drive-file-0001'));
  pass('replay-reuses-job', 'Running the form again with the same content sends the same request identity and body; the server returns the same job and no second job exists.', { requestId: reserved.next, savedJobs: jobs().length, driveCopies: driveUploads.length });
  end = await finish(confirmUrl, phrase1);
  assert.match(end, /Sent to Synthetic Buyer for sign-off/); assert.ok(end.includes('https://prooftask.com/provider?delivery=' + projectA), 'The supplier gets its own project page (G15: links are the reader\'s own).'); assert.ok(!end.includes('/deliveries?task='), 'Never the buyer\'s page.'); assert.match(end, /not acceptance/);
  const sub1 = project(projectA).submission;
  assert.equal(project(projectA).state, 'SUBMITTED'); assert.equal(sub1.requestId, reserved.next); assert.equal(sub1.payload.items.length, 6);
  for (const item of sub1.payload.items) for (const f of item.files) { const [, content] = first[item.criterionId].find(([name]) => name === f.name); assert.equal(f.sha256, sha256(content)); assert.equal(f.size, content.length); assert.match(f.reference, /^https:\/\/drive\.google\.com\/file\/d\/synthetic-drive-file-\d{4}\/view$/); }
  assert.deepEqual(writes(mark).map(c => c.path.replace(/job_[a-f0-9]{64}/, 'job_…')), ['/jobs', '/jobs', '/jobs/job_…/submit']);
  const job1 = jobs()[0].id;
  pass('first-submission', 'After the one explicit confirmation the saved job is submitted once; the project readback shows this exact request and the result page links to the supplier\'s own project page.', { jobId: job1, submissionId: sub1.id, state: 'SUBMITTED', projectLink: 'https://prooftask.com/provider?delivery=<project>' });

  // ---- Duplicate run while the client is reviewing --------------------------------------------------------
  mark = calls.length;
  const duplicate = await start(DRIVE, projectA, 'First synthetic delivery of the lead intake automation.');
  assert.match(duplicate.page, /Already with the client/); assert.equal(writes(mark).length, 0); assert.equal(jobs().length, 1); assert.equal(project(projectA).submission.id, sub1.id);
  pass('duplicate-run-no-second-job', 'A repeated run while the client is reviewing stops after reading the project: no write, no second job, same submission.', { savedJobs: 1 });

  // ---- Client requests changes -> webhook notification and scheduled status -------------------------------
  buyerReview(projectA, 'REQUEST_CHANGES', 'The failure alert did not name the failed step.', { 'failure-alerts': ['NEEDS_CHANGES', 'The alert must name the failed step.'] });
  const review1 = project(projectA).review;
  const changeNotice = await until(() => messages('CNOTIFY')[0], 'the changes-requested webhook notification');
  assert.match(changeNotice.text, /\u2068Synthetic Buyer\u2069 asked for changes on "\u2068Synthetic lead intake automation\u2069"/); assert.match(changeNotice.text, /did not name the failed step/); assert.match(changeNotice.text, /must name the failed step/);
  assert.ok(changeNotice.text.includes('https://prooftask.com/provider?delivery=' + projectA)); assert.ok(changeNotice.text.includes(job1.slice(-8))); assert.ok(changeNotice.text.includes(sub1.id));
  const delivered = deliveries.find(d => d.status === 200); assert.ok(delivered);
  // The same signed bytes again (duplicate delivery) verify but do not notify twice; changed bytes are refused.
  const replay = await fetch(n8nOrigin + '/webhook/prooftask-client-decision', { method: 'POST', headers: delivered.headers, body: delivered.body }); await replay.arrayBuffer();
  const forged = await fetch(n8nOrigin + '/webhook/prooftask-client-decision', { method: 'POST', headers: delivered.headers, body: delivered.body.replace('changes.requested', 'acceptance.decided') }); await forged.arrayBuffer();
  await sleep(1500);
  assert.equal(replay.status, 200); assert.ok(forged.status >= 400, 'A changed body must not pass verification.'); assert.equal(messages('CNOTIFY').length, 1);
  pass('changes-requested-notified', 'The signed project event is verified byte-for-byte, the saved delivery is read, and Slack receives one message with the decision, the client\'s comments and the project link; a duplicate event is silent and a changed body is refused.', { message: changeNotice.text, duplicateStatus: replay.status, forgedStatus: forged.status });

  // ---- Revision through the same form, same project -------------------------------------------------------
  mark = calls.length;
  const run2 = await start(DRIVE, projectA, 'Revision: the alert now names the failed step.');
  assert.match(plain(run2.page), /The client asked for changes:<\/b> The failure alert did not name the failed step\./); assert.match(run2.page, /leave empty to keep the earlier files/);
  const reserved2 = journal(DRIVE, projectA); assert.notEqual(reserved2.next, reserved.next);
  const revised = { 'failure-alerts': [upload('failure-alerts-v2.txt', 'synthetic evidence v2: alert names the failed step\n')] };
  confirmUrl = await post(run2.waiting, materialsFields(revised, { correcting: true, statements: { 'failure-alerts': 'The alert now names the workflow, the failed step and the execution ID.' } })); confirmPage = await showPage(confirmUrl, CONFIRM);
  assert.match(plain(confirmPage), /a revision answering the client's request/); assert.ok(confirmPage.includes(sha256(revised['failure-alerts'][0][1])));
  end = await finish(confirmUrl, confirmPhrase(confirmPage));
  assert.match(end, /Sent to Synthetic Buyer for sign-off/);
  const sub2 = project(projectA).submission;
  assert.notEqual(sub2.id, sub1.id); assert.equal(sub2.requestId, reserved2.next); assert.equal(sub2.payload.previousSubmissionId, sub1.id); assert.equal(sub2.payload.respondsToReviewId, review1.id);
  assert.deepEqual(sub2.payload.items.find(i => i.criterionId === 'handover'), sub1.payload.items.find(i => i.criterionId === 'handover'), 'Criteria the client accepted keep their earlier files.');
  assert.equal(sub2.payload.items.find(i => i.criterionId === 'failure-alerts').files[0].sha256, sha256(revised['failure-alerts'][0][1]));
  assert.equal(jobs().length, 2); const job2 = jobs().find(j => j.id !== job1).id;
  assert.equal(JSON.stringify(calls.slice(mark).find(c => c.path === '/jobs')).includes('previousSubmissionId'), false);
  pass('revision-same-project', 'Running the same form for the same project submits the revision; the server binds it to the preceding submission and to the review being answered, with no IDs typed or copied.', { jobId: job2, submissionId: sub2.id, previousSubmissionId: sub1.id, respondsToReviewId: review1.id });

  // ---- Client accepts the revision ------------------------------------------------------------------------
  buyerReview(projectA, 'ACCEPT', 'The corrected alert names the failed step. Accepted.');
  const acceptNotice = await until(() => messages('CNOTIFY')[1], 'the acceptance webhook notification');
  assert.match(acceptNotice.text, /\u2068Synthetic Buyer\u2069 accepted the delivery for "\u2068Synthetic lead intake automation\u2069"/); assert.ok(acceptNotice.text.includes(job2.slice(-8))); assert.ok(acceptNotice.text.includes(sub2.id)); assert.ok(!acceptNotice.text.includes(sub1.id));
  assert.match(acceptNotice.text, /Acceptance is not payment/);
  const statusNotice = await until(() => messages('CSTATUS').find(m => /accepted the delivery/.test(m.text)), 'the scheduled status notification');
  assert.ok(statusNotice.text.includes(job2.slice(-8))); assert.ok(statusNotice.text.includes(sub2.id));
  const listed = await (await fetch(proxyOrigin + '/api/agents/v1/jobs?projectId=' + projectA, { headers: { authorization: 'Bearer ' + grant.token } })).json();
  const read1 = listed.find(j => j.id === job1), read2 = listed.find(j => j.id === job2);
  assert.equal(read2.continuation.acceptedForSavedSubmission, true); assert.equal(read1.continuation.acceptedForSavedSubmission, false); assert.equal(read1.appliesToSavedSubmission, false);
  await sleep(QUIET_MS);
  assert.equal(messages('CSTATUS').filter(m => /accepted the delivery/.test(m.text)).length, 1, 'Later scheduled reads of the same status stay silent.'); assert.equal(messages('CNOTIFY').length, 2);
  mark = calls.length;
  const afterAccept = await start(DRIVE, projectA, 'A further synthetic delivery after acceptance.');
  assert.match(afterAccept.page, /The client already accepted/); assert.equal(writes(mark).length, 0); assert.equal(jobs().length, 2);
  pass('acceptance-bound-to-revision', 'The webhook notification and the scheduled status sync both report acceptance for the exact revision (job and submission); the first delivery is not reported as accepted; repeated reads do not notify again.', { acceptedJobId: job2, acceptedSubmissionId: sub2.id, firstJobAccepted: false, webhookMessage: acceptNotice.text, statusMessage: statusNotice.text });
  const statusCalls = calls.filter(c => c.path === '/me').length;
  assert.ok(statusCalls >= 2); assert.equal(writes().length, calls.filter(c => c.method === 'POST' && !c.path.endsWith('/verify') && c.path !== '/webhooks').length, 'Every write is a job preparation or a confirmed submit from the form flow.');
  pass('status-sync-read-only', 'The schedule-triggered status sync ran repeatedly in the engine and issued only reads.', { scheduledRuns: statusCalls });

  // ---- No Google account: Drive node deactivated, files referenced by digest; lost submit response --------
  const third = Object.fromEntries(criteria.map(c => [c.id, [upload(c.id + '-c.txt', 'synthetic evidence for project C ' + c.id + '\n')]]));
  mark = calls.length;
  let run3 = await start(URN, projectC, 'Synthetic delivery of the support triage automation.');
  confirmUrl = await post(run3.waiting, materialsFields(third)); confirmPage = await showPage(confirmUrl, CONFIRM);
  assert.ok(confirmPage.includes('urn:sha256:' + sha256(third.handover[0][1]))); const uploadsBefore = driveUploads.length;
  fault = { method: 'POST', match: /\/submit$/, mode: 'lose-response' };
  end = await finish(confirmUrl, confirmPhrase(confirmPage));
  assert.match(end, /Sent to Synthetic Buyer for sign-off/); assert.match(end, /confirmed by reading the project back after an uncertain response/);
  assert.equal(project(projectC).state, 'SUBMITTED'); assert.equal(writes(mark).filter(c => c.path.endsWith('/submit')).length, 1); assert.equal(jobs().filter(j => j.value.prepared.projectId === projectC).length, 1);
  assert.equal(project(projectC).events.filter(e => e.kind === 'SUBMIT').length, 1); assert.equal(driveUploads.length, uploadsBefore);
  assert.ok(project(projectC).submission.payload.items.every(i => i.files.every(f => f.reference === 'urn:sha256:' + f.sha256)));
  pass('uncertain-submit-reconciled', 'The submit response was lost after the service applied it; the flow did not resend, read the project back, found this exact request and reported it sent. One submission, one job.', { proxy: writes(mark).at(-1).status, submissions: 1, referenceScheme: 'urn:sha256 (Google Drive node deactivated)' });
  buyerReview(projectC, 'ACCEPT', 'Checked the files received directly against the recorded digests.');
  assert.equal(project(projectC).state, 'BUYER_CONFIRMED');
  pass('urn-references-accepted', 'With the Drive node deactivated the real API accepts urn:sha256 references and the buyer can accept against the recorded file digests.', {});

  // ---- Lost request before the service, then a human pause at submit time ---------------------------------
  view = agents.project(grant.token, projectB);
  agents.handoff(supplier, projectB, { mode: 'AGENT', reason: 'Synthetic resume by the authorizing person.', automationRevision: view.automation.revision, expectedEventHash: view.project.headEventHash });
  const second = Object.fromEntries(criteria.map(c => [c.id, [upload(c.id + '-b.txt', 'synthetic evidence for project B ' + c.id + '\n')]]));
  mark = calls.length;
  let run4 = await start(URN, projectB, 'Synthetic delivery of the invoice reminder automation.');
  confirmUrl = await post(run4.waiting, materialsFields(second)); confirmPage = await showPage(confirmUrl, CONFIRM);
  const phraseB = confirmPhrase(confirmPage);
  fault = { method: 'POST', match: /\/submit$/, mode: 'lose-request' };
  end = await finish(confirmUrl, phraseB);
  assert.match(end, /Not sent/); assert.match(end, /no second job is created/); assert.equal(project(projectB).state, 'LOCKED');
  run4 = await start(URN, projectB, 'Synthetic delivery of the invoice reminder automation.');
  confirmUrl = await post(run4.waiting, materialsFields(second)); confirmPage = await showPage(confirmUrl, CONFIRM);
  assert.equal(confirmPhrase(confirmPage), phraseB); assert.equal(jobs().filter(j => j.value.prepared.projectId === projectB).length, 1);
  pass('lost-request-then-same-job', 'A submit request that never reached the service is reported as not sent; the next run with the same files returns to the same saved job instead of creating another.', { savedJobsForProject: 1 });
  view = agents.project(grant.token, projectB);
  agents.handoff(supplier, projectB, { mode: 'HUMAN', reason: 'Synthetic pause while the confirmation page was open.', automationRevision: view.automation.revision, expectedEventHash: view.project.headEventHash });
  const submitsBefore = calls.filter(c => c.path.endsWith('/submit')).length;
  end = await finish(confirmUrl, phraseB);
  assert.match(end, /A person must act first/); assert.match(end, /does not retry/); assert.ok(end.includes('https://prooftask.com/provider?delivery=' + projectB));
  assert.equal(calls.filter(c => c.path.endsWith('/submit')).length, submitsBefore + 1); assert.equal(calls.filter(c => c.path.endsWith('/submit')).at(-1).status, 409); assert.equal(project(projectB).state, 'LOCKED');
  pass('wait-for-human-at-submit', 'When the API answers the submit with a human pause, the flow makes exactly one attempt, sends nothing and ends with the instruction and the link.', { apiStatus: 409, submitAttempts: 1 });

  // ---- Optional: export a workflow from this n8n without credential bindings and attach it -----------------
  let exportStep = { id: 'workflow-export-attached', result: 'NOT_RUN' };
  try {
    const owner = await fetch(n8nOrigin + '/rest/owner/setup', { method: 'POST', headers: { 'content-type': 'application/json', 'browser-id': 'synthetic-test' }, body: JSON.stringify({ email: 'owner@example.test', firstName: 'Synthetic', lastName: 'Owner', password: 'Synthetic-Passw0rd-' + randomUUID().slice(0, 8) }) });
    const cookie = (owner.headers.get('set-cookie') || '').split(';')[0]; assert.equal(owner.status, 200, await owner.text());
    const key = await (await fetch(n8nOrigin + '/rest/api-keys', { method: 'POST', headers: { 'content-type': 'application/json', cookie, 'browser-id': 'synthetic-test' }, body: JSON.stringify({ label: 'synthetic sign-off export', scopes: ['workflow:read'], expiresAt: null }) })).json();
    assert.ok(key.data?.rawApiKey, JSON.stringify(key).slice(0, 300));
    writeFileSync(join(home, 'n8n-credential.json'), JSON.stringify([{ id: credentialIds.n8n, name: 'Simulation only: this n8n', type: 'n8nApi', data: { apiKey: key.data.rawApiKey, baseUrl: n8nOrigin + '/api/v1' } }]), { mode: 0o600 });
    await run(['import:credentials', '--input=' + join(home, 'n8n-credential.json')]);
    view = agents.project(grant.token, projectB);
    agents.handoff(supplier, projectB, { mode: 'AGENT', reason: 'Synthetic resume by the authorizing person.', automationRevision: view.automation.revision, expectedEventHash: view.project.headEventHash });
    const run5 = await start(URN, projectB, 'Synthetic delivery with the exported workflow attached.', n8nOrigin + '/workflow/' + DELIVERABLE);
    assert.match(run5.page, /Attach the exported n8n workflow to/);
    confirmUrl = await post(run5.waiting, materialsFields(second, { attach: '5. ' + criteria[4].title })); confirmPage = await showPage(confirmUrl, CONFIRM);
    assert.ok(confirmPage.includes('Synthetic-lead-intake.json'));
    end = await finish(confirmUrl, confirmPhrase(confirmPage)); assert.match(end, /Sent to Synthetic Buyer for sign-off/);
    const handover = project(projectB).submission.payload.items.find(i => i.criterionId === 'handover'), exported = handover.files.find(f => f.name === 'Synthetic-lead-intake.json');
    const expected = JSON.stringify({ name: deliverable.name, nodes: deliverable.nodes.map(({ credentials, ...n }) => n), connections: deliverable.connections, settings: { executionOrder: 'v1' }, active: false, pinData: {} }, null, 2) + '\n';
    assert.equal(handover.files.length, 2); assert.equal(exported.size, Buffer.byteLength(expected)); assert.equal(exported.sha256, sha256(expected)); assert.ok(!expected.includes('credentials'));
    exportStep = { id: 'workflow-export-attached', result: 'PASS', claim: 'The n8n API node exported a named workflow from the same instance; credential bindings were removed and the export was attached to the chosen criterion with the digest of the exact exported bytes.', sha256: exported.sha256, size: exported.size };
    console.log('PASS workflow-export-attached: ' + exportStep.claim);
  } catch (error) { exportStep = { id: 'workflow-export-attached', result: 'FAIL', reason: redact(String(error?.message || error)).slice(0, 600) }; console.log('FAIL workflow-export-attached: ' + exportStep.reason); }
  steps.push(exportStep);

  // ---- Revoked access: the scheduled status sync reports UNKNOWN, never acceptance -------------------------
  const before = messages('CSTATUS').length;
  agents.revoke(supplier, grant.grant.id);
  const unknown = await until(() => messages('CSTATUS').slice(before).find(m => /UNKNOWN/.test(m.text)), 'the UNKNOWN status notice');
  assert.match(unknown.text, /not acceptance/); await sleep(QUIET_MS);
  assert.equal(messages('CSTATUS').slice(before).filter(m => /UNKNOWN/.test(m.text)).length, 1); assert.ok(messages('CSTATUS').slice(before).every(m => !/accepted the delivery/.test(m.text)));
  pass('failed-read-unknown', 'After the grant is revoked the scheduled sync reports UNKNOWN once and never repeats an acceptance.', { message: unknown.text });

  const failed = steps.filter(s => s.result !== 'PASS');
  const evidence = { ok: failed.length === 0, recordedOn: new Date().toISOString().slice(0, 10), engine: 'n8n ' + reported[0], engineVersionObservation, node: process.version, exportSha256,
    runnerSha256: sha256(readFileSync(fileURLToPath(import.meta.url))), actualProoftaskAPI: true, syntheticIdentities: { buyer: buyer.actorId, supplier: supplier.actorId }, criteria: criteria.map(c => c.id),
    transport: { prooftask: 'actual isolated service behind a recording loopback proxy', slack: 'native Slack node, fake token, local Web API contract simulation', googleDrive: 'node replaced by a local upload stub in the disposable copy (or deactivated)', projectEvents: 'actual signed deliveries from the service, carried to the local webhook over HTTP' },
    productionWrites: 0, savedJobs: jobs().length, slackMessages: slack.length, driveStubUploads: driveUploads.length, agentApiCalls: calls.length, steps,
    notVerified: ['Real Google Drive OAuth and upload', 'Real Slack OAuth and delivery', 'SMTP email node (disabled by default; not executed)', 'n8n Cloud hosting', 'A browser rendering of the form pages (pages were fetched and submitted over HTTP exactly as the browser does)', 'ProofTask delivering to a public HTTPS webhook'] };
  if (process.env.N8N_SIGNOFF_EVIDENCE) writeFileSync(process.env.N8N_SIGNOFF_EVIDENCE, JSON.stringify(evidence, null, 2).replaceAll(projectA, 'delivery_<project-a>').replaceAll(projectB, 'delivery_<project-b>').replaceAll(projectC, 'delivery_<project-c>') + '\n');
  console.log(JSON.stringify({ ok: evidence.ok, engine: evidence.engine, steps: steps.map(s => s.id + ':' + s.result), savedJobs: evidence.savedJobs, productionWrites: 0 }));
  if (failed.length) process.exitCode = 1;
} catch (error) {
  console.error(redact(String(error?.stack || error)).replace(/<!DOCTYPE[^]*?<body>|<script[^]*?<\/script>/g, '').slice(0, 3000)); console.error('--- last Agent API calls ---\n' + calls.slice(-8).map(c => c.method + ' ' + c.path.replace(/\?.*/, '') + ' -> ' + c.status).join('\n')); console.error('--- event deliveries: ' + JSON.stringify(deliveries.map(d => d.status + ' ' + d.answer)) + ' transportErrors: ' + JSON.stringify(transportErrors) + ' slack: ' + slack.length + ' ---'); console.error('--- n8n log tail ---\n' + redact(serverLog).slice(-3000)); process.exitCode = 1;
} finally {
  if (server && server.exitCode === null) { server.kill('SIGTERM'); await Promise.race([new Promise(r => server.once('close', r)), sleep(8000)]); if (server.exitCode === null) server.kill('SIGKILL'); }
  api.close(); proxy.close(); fixture.close(); api.closeAllConnections?.(); proxy.closeAllConnections?.(); fixture.closeAllConnections?.(); await sleep(300); store.close(); rmSync(home, { recursive: true, force: true });
  setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
}
