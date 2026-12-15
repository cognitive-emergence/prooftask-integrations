import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { planDelivery, workflowExportFile, assignFiles, freezeRequest, reviewPrepared, signoffResult, decisionNotice, newNotices } from '../scripts/n8n-client-signoff.mjs';
import { clientSignoffExports, clientSignoffWorkflow, clientSignoffNotifyWorkflow, clientSignoffStatusWorkflow, SETTINGS, BASE_URL_EXPRESSION, LOCALES } from '../scripts/build-n8n-client-signoff.mjs';

// Synthetic project using the five required criterion IDs of the public business-automation template.
const ids = ['test-cases', 'live-run', 'failure-alerts', 'run-history', 'handover'];
const projectId = 'delivery_' + randomUUID(), digest = 'a'.repeat(64);
const criteria = ids.map(id => ({ id, title: 'Criterion ' + id, requirement: 'Synthetic requirement for ' + id + '.', evidenceRequired: 'Synthetic evidence for ' + id + '.' }));
const view = (state = 'LOCKED', extra = {}) => ({ statusCode: 200, body: {
  project: { taskId: projectId, state, headEventHash: 'sha256:' + 'b'.repeat(64), agreement: { digest, title: 'Synthetic lead intake', buyer: { id: 'synthetic-buyer', legalName: 'Synthetic Buyer <Ltd>' }, criteria }, ...extra.project },
  automation: { mode: 'AGENT', revision: 0 }, availableActions: ['SUBMIT_MATERIALS'], blockedActions: [], signing: { status: 'NO_SIGNING_STEP', waitingFor: [] },
  humanUrl: '/provider?delivery=' + projectId, nextAction: { responsibleParty: 'SUPPLIER', label: 'Prepare and submit the delivery', humanUrl: '/delivery-supplier?task=' + projectId }, ...extra.view } });
const form = { project: 'https://prooftask.com/provider?delivery=' + projectId, summary: 'Synthetic delivery ready for sign-off.', workflowExport: '' };
const file = (criterionId, name, content) => ({ criterionId, name, size: Buffer.byteLength(content), sha256: createHash('sha256').update(content).digest('hex') });
const answers = Object.fromEntries(ids.map((id, i) => ['summary_' + i, 'Checked ' + id]));
const plan = (journal = {}, response = view(), input = form) => planDelivery(input, response, journal, randomUUID);
const items = materials => materials.map(m => ({ criterionId: m.criterionId, summary: m.summary, references: m.references, files: m.files }));
const prepared = (p, request, overrides = {}) => ({ statusCode: 201, body: { id: 'job_' + 'c'.repeat(64), workflowReference: request.workflowReference, submitted: false,
  prepared: { projectId: p.projectId, envelope: { expectedEventHash: 'sha256:' + 'b'.repeat(64), automationRevision: 0,
    input: { requestId: request.requestId, agreementDigest: p.agreementDigest, previousSubmissionId: p.previousSubmissionId, respondsToReviewId: p.respondsToReviewId, summary: request.summary, items: items(request.materials), ...overrides } } } } });
const firstFiles = ids.map(id => file(id, id + '.txt', 'evidence ' + id));

test('a readable agreed project yields one form section per real criterion and a reserved identity before any send', () => {
  const journal = {}, p = plan(journal);
  assert.equal(p.ready, true); assert.equal(p.projectId, projectId); assert.equal(p.previousSubmissionId, null); assert.equal(p.respondsToReviewId, null);
  assert.deepEqual(p.criteria.map(c => c.id), ids);
  assert.equal(p.fields.filter(f => f.fieldType === 'file').length, 5); assert.ok(p.fields.filter(f => f.fieldType === 'file').every(f => f.requiredField && f.multipleFiles));
  assert.equal(new Set(p.fields.filter(f => f.fieldName).map(f => f.fieldName)).size, 10);
  assert.match(p.fields[0].html, /Criterion test-cases/); assert.match(p.fields[0].html, /Synthetic evidence for test-cases/);
  assert.match(p.reservedRequestId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(journal.projects[projectId].next, p.reservedRequestId, 'The identity is in workflow static data before the materials page.');
  assert.equal(plan(journal).reservedRequestId, p.reservedRequestId, 'Opening the form again for the same round keeps the identity.');
  assert.equal(plan({}, view(), { ...form, workflowExport: 'https://n8n.example/workflow/AbC123xyz9' }).fields.at(-1).fieldName, 'attachExport');
});

test('untrusted agreement text is escaped in generated HTML', () => {
  const hostile = view(); hostile.body.project.agreement.criteria[0].title = '<img src=x onerror=alert(1)>';
  const p = plan({}, hostile); assert.ok(!p.fields[0].html.includes('<img')); assert.match(p.fields[0].html, /&lt;img/);
});

test('input problems, unreadable projects and revoked access stop without a plan', () => {
  assert.equal(plan({}, view(), { ...form, project: 'client 42' }).outcome.status, 'NEEDS_INPUT');
  assert.equal(plan({}, view(), { ...form, summary: 'short' }).outcome.status, 'NEEDS_INPUT');
  for (const response of [{}, { statusCode: 503 }, { statusCode: 200, body: {} }, { statusCode: 403, body: { error: 'FORBIDDEN_AGENT_PROJECT_SCOPE', humanUrl: '/agents' } }]) {
    const p = plan({}, response); assert.equal(p.ready, false); assert.equal(p.outcome.status, 'UNKNOWN'); assert.equal(p.outcome.sent, false);
  }
  const other = view(); other.body.project.taskId = 'delivery_' + randomUUID(); assert.equal(plan({}, other).outcome.status, 'UNKNOWN');
});

test('a human-only step stops with who must act and where, and reserves nothing', () => {
  const paused = view('LOCKED', { view: { automation: { mode: 'HUMAN' }, availableActions: [], blockedActions: [{ action: 'SUBMIT_MATERIALS', reason: 'AGENT_PAUSED', nextAction: 'WAIT_FOR_HUMAN', requiredHumanAction: 'Review the current project and explicitly resume automation in the human workspace.', humanUrl: '/provider?delivery=' + projectId }] } });
  const signing = view('LOCKED', { view: { signing: { status: 'WAIT_FOR_HUMAN', waitingFor: [{ role: 'PROVIDER', step: 'BIND_SIGNER' }, { role: 'PROVIDER', step: 'SIGN_AGREEMENT' }, { role: 'BUYER', step: 'SIGN_DECISION' }], humanUrl: '/required-signing?task=' + projectId } } });
  for (const [response, pattern, url] of [[paused, /resume automation/, '/provider?delivery='], [signing, /supplier signs the agreement/, '/required-signing?task='], [view('AWAITING_SUPPLIER'), /not confirmed yet/, '/delivery-supplier?task=']]) {
    const journal = {}, p = plan(journal, response);
    assert.equal(p.ready, false); assert.equal(p.outcome.status, 'WAIT_FOR_HUMAN'); assert.match(p.outcome.message, pattern); assert.match(p.outcome.message, /does not retry/);
    assert.ok(p.outcome.url.startsWith('https://prooftask.com' + url)); assert.deepEqual(journal, {});
  }
  const decisionOnly = plan({}, view('LOCKED', { view: { signing: { status: 'WAIT_FOR_HUMAN', waitingFor: [{ role: 'BUYER', step: 'SIGN_DECISION' }], humanUrl: '/required-signing?task=' + projectId } } }));
  assert.equal(decisionOnly.ready, true, 'A signature the client gives with their decision does not block delivery.'); assert.equal(decisionOnly.decisionSigning, true);
});

test('a delivery already with the client or already accepted is never prepared again', () => {
  const waiting = plan({}, view('SUBMITTED', { view: { nextAction: { responsibleParty: 'BUYER', humanUrl: '/deliveries?task=' + projectId } } }));
  assert.equal(waiting.outcome.status, 'WAITING_FOR_CLIENT'); assert.equal(waiting.outcome.url, 'https://prooftask.com/deliveries?task=' + projectId);
  assert.equal(plan({}, view('BUYER_CONFIRMED')).outcome.status, 'ACCEPTED');
  for (const state of ['BUYER_REJECTED', 'CONFIRMATION_CONTESTED', 'SUPERSEDED', 'FUTURE_STATE']) assert.equal(plan({}, view(state)).outcome.status, 'STOPPED');
  const noGrant = plan({}, view('LOCKED', { view: { availableActions: [] } })); assert.equal(noGrant.outcome.status, 'STOPPED');
});

const correction = () => {
  const previousItems = firstFiles.map((f, i) => ({ criterionId: f.criterionId, summary: 'First ' + f.criterionId, references: ['urn:sha256:' + f.sha256], files: [{ reference: 'urn:sha256:' + f.sha256, name: f.name, size: f.size, sha256: f.sha256 }] }));
  const submission = { id: randomUUID(), requestId: randomUUID(), payload: { items: previousItems } };
  const review = { id: randomUUID(), payload: { action: 'REQUEST_CHANGES', submissionId: submission.id, reason: 'The alert did not name the failed step.',
    criteria: ids.map(id => ({ criterionId: id, verdict: id === 'failure-alerts' ? 'NEEDS_CHANGES' : 'MET', note: id === 'failure-alerts' ? 'Name the failed step.' : 'Checked.' })) } };
  return { response: view('CHANGES_REQUESTED', { project: { submission, review } }), submission, review, previousItems };
};

test('a correction round binds the same project, shows the request and lets met criteria keep their files', () => {
  const c = correction(), journal = {}, p = plan(journal, c.response);
  assert.equal(p.ready, true); assert.equal(p.previousSubmissionId, c.submission.id); assert.equal(p.respondsToReviewId, c.review.id);
  assert.match(p.fields[0].html, /asked for changes/); assert.match(p.fields[0].html, /did not name the failed step/);
  const fileFields = p.fields.filter(f => f.fieldType === 'file');
  assert.deepEqual(fileFields.map(f => f.requiredField), [false, false, true, false, false], 'Only the criterion the client did not accept must get new files.');
  assert.equal(p.fields.find(f => f.fieldName === 'summary_0').defaultValue, 'First test-cases');
  const corrected = file('failure-alerts', 'alert-v2.txt', 'corrected alert');
  const frozen = freezeRequest(p, { ...answers, summary_0: 'First test-cases', summary_2: 'Alert now names the failed step.' }, [corrected], journal.projects[projectId]);
  assert.deepEqual(frozen.request.materials[0], c.previousItems[0]); assert.equal(frozen.request.materials[2].files[0].sha256, corrected.sha256);
  assert.equal(frozen.request.materials.length, 5);
  const mismatched = correction(); mismatched.response.body.project.review.payload.submissionId = randomUUID();
  assert.equal(plan({}, mismatched.response).outcome.status, 'UNKNOWN');
  const firstRound = {}; const a = plan(firstRound); assert.notEqual(plan(firstRound, c.response).reservedRequestId, a.reservedRequestId, 'A new round gets a new identity.');
});

test('uploaded binaries map to their criterion in order; the optional export goes where the person chose', () => {
  const p = plan({}, view(), { ...form, workflowExport: 'AbC123xyz9' });
  const files = assignFiles(p, { attachExport: '5. Criterion handover' }, ['files_1_0', 'files_0_1', 'files_0_0', 'files_4_0', 'files_0_10', 'unrelated'], true);
  assert.deepEqual(files.map(f => f.criterionId + ':' + f.binaryKey), ['test-cases:files_0_0', 'test-cases:files_0_1', 'test-cases:files_0_10', 'live-run:files_1_0', 'handover:files_4_0', 'handover:workflowExport']);
  assert.throws(() => assignFiles(p, { attachExport: 'Something else' }, ['files_0_0'], true), /Choose the criterion/);
  assert.throws(() => assignFiles(p, {}, [], false), /No file was received/);
});

test('the request is frozen once: same content reuses identity and references, changed content takes a newly reserved identity', () => {
  const journal = {}, p = plan(journal), entry = journal.projects[projectId];
  const first = freezeRequest(p, answers, firstFiles.map(f => ({ ...f, driveFileId: 'drive-file-' + f.criterionId })), entry);
  assert.equal(first.reused, false); assert.equal(first.request.requestId, p.reservedRequestId); assert.equal(first.request.projectId, projectId);
  assert.match(first.request.workflowReference, /^[a-zA-Z0-9:_-]{1,200}$/);
  assert.equal(first.request.materials[0].references[0], 'https://drive.google.com/file/d/drive-file-test-cases/view');
  assert.deepEqual(first.request.materials.map(m => m.criterionId), ids);
  assert.equal(entry.next, null);
  // Replay: Google Drive made new copies with new IDs, but the frozen request is sent unchanged.
  const p2 = plan(journal); const replay = freezeRequest(p2, answers, firstFiles.map(f => ({ ...f, driveFileId: 'another-copy-' + f.criterionId })), journal.projects[projectId]);
  assert.equal(replay.reused, true); assert.deepEqual(replay.request, first.request);
  // The person fixed a file before sending: a different delivery, so the identity reserved by this run's plan is used.
  const p3 = plan(journal); assert.notEqual(p3.reservedRequestId, first.request.requestId);
  const changed = freezeRequest(p3, answers, [...firstFiles.slice(1), file('test-cases', 'test-cases.txt', 'fixed')], journal.projects[projectId]);
  assert.equal(changed.reused, false); assert.equal(changed.request.requestId, p3.reservedRequestId);
  const urn = freezeRequest(plan({}), answers, firstFiles, { next: randomUUID(), frozen: null });
  assert.equal(urn.request.materials[0].references[0], 'urn:sha256:' + firstFiles[0].sha256);
  assert.throws(() => freezeRequest(plan({}), answers, firstFiles, { next: null, frozen: null }), /reserved request identity/);
  assert.throws(() => freezeRequest(plan({}), answers, [{ ...firstFiles[0], sha256: 'ABC' }], { next: randomUUID(), frozen: null }), /SHA-256/);
  assert.throws(() => freezeRequest(plan({}), answers, [{ ...firstFiles[0], driveFileId: '' }], { next: randomUUID(), frozen: null }), /Google Drive/);
});

test('the confirmation page describes the job the server saved, and any difference stops before sending', () => {
  const journal = {}, p = plan(journal), { request } = freezeRequest(p, answers, firstFiles, journal.projects[projectId]);
  const ok = reviewPrepared(p, request, prepared(p, request));
  assert.equal(ok.prepared, true); assert.equal(ok.jobId, 'job_' + 'c'.repeat(64)); assert.equal(ok.requestId, request.requestId);
  assert.match(ok.confirmPhrase, /^Send job …c{8} to Synthetic Buyer <Ltd> for sign-off$/);
  assert.deepEqual(ok.fields[1].fieldOptions.values.map(v => v.option), [ok.confirmPhrase, 'Do not send']);
  for (const f of firstFiles) { assert.ok(ok.fields[0].html.includes(f.sha256)); assert.ok(ok.fields[0].html.includes(f.name)); }
  assert.match(ok.fields[0].html, /first delivery/); assert.match(ok.fields[0].html, /Synthetic Buyer &lt;Ltd&gt;/);
  for (const overrides of [{ previousSubmissionId: randomUUID() }, { respondsToReviewId: randomUUID() }, { agreementDigest: 'd'.repeat(64) }, { requestId: randomUUID() }, { summary: 'Another summary entirely.' }, { items: items(request.materials).slice(1) }]) {
    const changed = reviewPrepared(p, request, prepared(p, request, overrides));
    assert.equal(changed.prepared, false); assert.equal(changed.confirmPhrase, null); assert.equal(changed.outcome.status, 'NOT_SENT'); assert.deepEqual(changed.fields[1].fieldOptions.values, [{ option: 'Close' }]);
  }
  for (const stale of [{ expectedEventHash: 'sha256:' + 'f'.repeat(64) }, { automationRevision: 3 }]) {
    const old = prepared(p, request); Object.assign(old.body.prepared.envelope, stale); const out = reviewPrepared(p, request, old);
    assert.equal(out.prepared, false); assert.equal(out.retireIdentity, true); assert.match(out.outcome.title, /out of date/);
  }
  const alreadySent = prepared(p, request); alreadySent.body.submitted = true; assert.equal(reviewPrepared(p, request, alreadySent).outcome.status, 'WAITING_FOR_CLIENT');
});

test('a human pause, a rejected request and an uncertain save each stop with the right next step', () => {
  const journal = {}, p = plan(journal), { request } = freezeRequest(p, answers, firstFiles, journal.projects[projectId]);
  const paused = reviewPrepared(p, request, { statusCode: 409, body: { error: 'AGENT_PAUSED', retryable: false, nextAction: 'WAIT_FOR_HUMAN' } });
  assert.equal(paused.outcome.status, 'WAIT_FOR_HUMAN'); assert.equal(paused.outcome.url, p.projectUrl); assert.match(paused.outcome.message, /does not retry/);
  const invalid = reviewPrepared(p, request, { statusCode: 400, body: { error: 'AUTOMATION_JOB_INPUT_INVALID', detail: 'materials is required' } });
  assert.equal(invalid.outcome.status, 'NOT_SENT'); assert.match(invalid.outcome.message, /materials is required/);
  const conflict = reviewPrepared(p, request, { statusCode: 409, body: { error: 'AUTOMATION_JOB_CONFLICT', nextAction: 'READ_PROJECT_AND_REPLAN' } });
  assert.equal(conflict.retireIdentity, true); assert.equal(conflict.prepared, false);
  for (const response of [{}, { statusCode: 502 }, { statusCode: 201, body: { id: 'job_bad' } }]) {
    const uncertain = reviewPrepared(p, request, response); assert.equal(uncertain.outcome.status, 'UNKNOWN'); assert.match(uncertain.outcome.message, /same request identity is reused/);
  }
});

test('"sent" requires the project readback to show this exact request; everything else is not sent or unknown', () => {
  const journal = {}, p = plan(journal), { request } = freezeRequest(p, answers, firstFiles, journal.projects[projectId]);
  const reviewed = reviewPrepared(p, request, prepared(p, request));
  const back = (requestId = request.requestId) => view('SUBMITTED', { project: { submission: { id: randomUUID(), requestId } }, view: { nextAction: { responsibleParty: 'BUYER', humanUrl: '/deliveries?task=' + projectId } } });
  const sent = signoffResult(p, reviewed, reviewed.confirmPhrase, { statusCode: 200, body: { submitted: true } }, back());
  assert.equal(sent.status, 'SENT'); assert.equal(sent.sent, true); assert.equal(sent.url, 'https://prooftask.com/deliveries?task=' + projectId); assert.match(sent.html, /not acceptance/);
  const reconciled = signoffResult(p, reviewed, reviewed.confirmPhrase, { error: { code: 'ECONNRESET' } }, back());
  assert.equal(reconciled.status, 'SENT'); assert.match(reconciled.message, /confirmed by reading the project back/);
  assert.equal(signoffResult(p, reviewed, reviewed.confirmPhrase, { statusCode: 200, body: { submitted: true } }, back(randomUUID())).status, 'NOT_SENT', 'A success response without a matching readback is not reported as sent.');
  assert.equal(signoffResult(p, reviewed, reviewed.confirmPhrase, { statusCode: 502 }, { statusCode: 503 }).status, 'UNKNOWN');
  assert.equal(signoffResult(p, reviewed, reviewed.confirmPhrase, { statusCode: 502 }, view()).status, 'NOT_SENT');
  assert.equal(signoffResult(p, reviewed, reviewed.confirmPhrase, { statusCode: 502 }, view()).retireIdentity, false, 'An uncertain answer keeps the identity for the next run.');
  const refused = signoffResult(p, reviewed, reviewed.confirmPhrase, { statusCode: 409, body: { error: 'AGENT_CHANGED_REFRESH_REQUIRED', nextAction: 'READ_PROJECT_AND_REPLAN' } }, view());
  assert.equal(refused.status, 'NOT_SENT'); assert.equal(refused.retireIdentity, true); assert.match(refused.message, /saved afresh/);
  const pausedNow = signoffResult(p, reviewed, reviewed.confirmPhrase, { statusCode: 409, body: { error: 'AGENT_CHANGED_REFRESH_REQUIRED' } }, view('LOCKED', { view: { automation: { mode: 'HUMAN', revision: 1 }, availableActions: [] } }));
  assert.equal(pausedNow.status, 'WAIT_FOR_HUMAN', 'The readback decides: a paused project is a human step whatever error code came first.'); assert.equal(pausedNow.retireIdentity, true);
  const human = signoffResult(p, reviewed, reviewed.confirmPhrase, { statusCode: 409, body: { error: 'AGENT_PAUSED', nextAction: 'WAIT_FOR_HUMAN' } }, view());
  assert.equal(human.status, 'WAIT_FOR_HUMAN'); assert.equal(human.sent, false);
  for (const decision of ['Do not send', undefined, 'Send job …00000000 to Synthetic Buyer <Ltd> for sign-off']) assert.equal(signoffResult(p, reviewed, decision, null, null).status, 'NOT_SENT');
  assert.equal(signoffResult(p, reviewed, 'Do not send', { statusCode: 200 }, back()).status, 'NOT_SENT', 'Without the exact confirmation nothing is reported as sent.');
  assert.equal(signoffResult(plan({}, view('SUBMITTED')), null, undefined, null, null).status, 'WAITING_FOR_CLIENT');
  const failed = reviewPrepared(p, request, { statusCode: 409, body: { error: 'AGENT_PAUSED', nextAction: 'WAIT_FOR_HUMAN' } });
  assert.equal(signoffResult(p, failed, 'Close', null, null).status, 'WAIT_FOR_HUMAN');
});

test('the workflow export drops credential bindings and instance identity and flags inline secrets', () => {
  const out = workflowExportFile({ id: 'AbC123', name: 'Lead intake / v2', active: true, versionId: 'v', shared: [{ projectId: 'p' }], staticData: { secret: 1 }, pinData: { A: [{ json: { email: 'person@example.test' } }] },
    nodes: [{ name: 'A', type: 'n8n-nodes-base.httpRequest', parameters: { url: 'https://example.test' }, credentials: { httpHeaderAuth: { id: '7', name: 'Client token' } }, webhookId: 'w' },
      { name: 'B', type: 'n8n-nodes-base.httpRequest', parameters: { headerParameters: { parameters: [{ name: 'Authorization', value: 'Bearer abcdefghijklmnopqrstuvwxyz012345' }] } } }], connections: { A: { main: [[{ node: 'B', type: 'main', index: 0 }]] } }, settings: { executionOrder: 'v1', errorWorkflow: 'x' } });
  const parsed = JSON.parse(out.text);
  assert.equal(out.fileName, 'Lead-intake-v2.json'); assert.equal(parsed.active, false); assert.deepEqual(parsed.pinData, {}); assert.deepEqual(Object.keys(parsed).sort(), ['active', 'connections', 'name', 'nodes', 'pinData', 'settings']);
  assert.ok(parsed.nodes.every(n => n.credentials === undefined && n.webhookId === undefined)); assert.equal(out.credentialBindingsRemoved, 1); assert.deepEqual(out.warnings, ['B']);
  assert.ok(!out.text.includes('Client token')); assert.ok(!out.text.includes('person@example.test'));
  assert.throws(() => workflowExportFile({ message: 'not found' }), /could not be read/);
});

const job = (overrides = {}, current = {}, continuation = {}) => ({ id: 'job_' + 'e'.repeat(64), requestId: randomUUID(), workflowReference: 'n8n-client-signoff:' + projectId, submitted: true, appliesToSavedSubmission: true, decisionForSavedSubmission: null,
  current: { projectId, state: 'SUBMITTED', submissionId: 'sub-2', reviewId: null, humanUrl: '/provider?delivery=' + projectId, observedAt: '2026-11-29T09:00:00.000Z', ...current },
  continuation: { schema: 'prooftask.automation-continuation/v1', nextAction: 'WAIT_FOR_BUYER', acceptedForSavedSubmission: false, ...continuation }, ...overrides });
const reviewView = (action, reviewId = 'rev-1', submissionId = 'sub-2') => view(action === 'ACCEPT' ? 'BUYER_CONFIRMED' : 'CHANGES_REQUESTED', { project: { review: { id: reviewId, payload: { action, submissionId, reason: 'Synthetic client comment.',
  criteria: ids.map(id => ({ criterionId: id, verdict: action === 'ACCEPT' || id !== 'failure-alerts' ? 'MET' : 'NEEDS_CHANGES', note: 'Note for ' + id })) } } } });

test('a decision notice is tied to the exact saved delivery and carries the client comments and project link', () => {
  const superseded = job({ id: 'job_' + 'd'.repeat(64), appliesToSavedSubmission: false, decisionForSavedSubmission: null }, { state: 'BUYER_CONFIRMED', submissionId: 'sub-2' }, { nextAction: 'RECONCILE_SUBMISSION' });
  const accepted = decisionNotice(projectId, { statusCode: 200, body: [superseded, job({ decisionForSavedSubmission: 'ACCEPT' }, { state: 'BUYER_CONFIRMED', reviewId: 'rev-1' }, { nextAction: 'RECORD_ACCEPTANCE', acceptedForSavedSubmission: true })] }, reviewView('ACCEPT'));
  assert.equal(accepted.status, 'ACCEPTED'); assert.equal(accepted.accepted, true); assert.equal(accepted.jobId, 'job_' + 'e'.repeat(64)); assert.equal(accepted.submissionId, 'sub-2'); assert.equal(accepted.notify, true);
  assert.match(accepted.text, /accepted the delivery for "\u2068Synthetic lead intake\u2069"/); assert.match(accepted.text, /Synthetic client comment/); assert.match(accepted.text, /https:\/\/prooftask.com\/provider\?delivery=/); assert.match(accepted.text, /not payment/);
  assert.equal(accepted.paymentVerified, false); assert.equal(accepted.recordVerified, false);
  const changes = decisionNotice(projectId, { statusCode: 200, body: [job({ decisionForSavedSubmission: 'REQUEST_CHANGES' }, { state: 'CHANGES_REQUESTED', reviewId: 'rev-1' }, { nextAction: 'PREPARE_CORRECTION' })] }, reviewView('REQUEST_CHANGES'));
  assert.equal(changes.status, 'CHANGES_REQUESTED'); assert.equal(changes.accepted, false); assert.match(changes.text, /\u2068Criterion failure-alerts\u2069: needs changes — \u2068Note for failure-alerts\u2069/); assert.ok(!changes.text.includes('Note for handover'));
  assert.match(changes.text, /run the sign-off form again for the same project/);
  const stale = decisionNotice(projectId, { statusCode: 200, body: [job({ decisionForSavedSubmission: 'REQUEST_CHANGES' }, { state: 'CHANGES_REQUESTED', reviewId: 'rev-1' }, { nextAction: 'PREPARE_CORRECTION' })] }, reviewView('REQUEST_CHANGES', 'another-review'));
  assert.match(stale.text, /comments could not be read/, 'Comments from another review are never attached.');
  const waiting = decisionNotice(projectId, { statusCode: 200, body: [job()] }, view('SUBMITTED')); assert.equal(waiting.status, 'WAITING_FOR_CLIENT'); assert.equal(waiting.notify, false);
  assert.equal(decisionNotice(projectId, { statusCode: 200, body: [job({ decisionForSavedSubmission: 'REJECT' }, { state: 'BUYER_REJECTED', reviewId: 'r' }, { nextAction: 'RECORD_REJECTION' })] }, null).status, 'REJECTED');
  assert.equal(decisionNotice(projectId, { statusCode: 200, body: [job({}, { state: 'SUBMITTED' }, { nextAction: 'WAIT_FOR_HUMAN' })] }, null).status, 'WAIT_FOR_HUMAN');
  assert.equal(decisionNotice(projectId, { statusCode: 200, body: [job({ decisionForSavedSubmission: 'ACCEPT' }, { state: 'CONFIRMATION_CONTESTED', reviewId: 'r' }, { nextAction: 'REVIEW_CURRENT_PROJECT' })] }, null).status, 'REVIEW_NEEDED');
  assert.equal(decisionNotice(projectId, { statusCode: 200, body: [job({ submitted: false, appliesToSavedSubmission: false })] }, null).notify, false);
});

test('failed, revoked, mismatching or conflicting reads are UNKNOWN and never acceptance', () => {
  const acceptedJob = () => job({ decisionForSavedSubmission: 'ACCEPT' }, { state: 'BUYER_CONFIRMED', reviewId: 'rev-1' }, { nextAction: 'RECORD_ACCEPTANCE', acceptedForSavedSubmission: true });
  const cases = [[projectId, {}], [projectId, { statusCode: 401, body: { error: 'AUTH_INVALID' } }], [projectId, { statusCode: 503 }], [projectId, { statusCode: 200, body: { not: 'a list' } }], ['unreadable', { statusCode: 200, body: [acceptedJob()] }],
    [projectId, { statusCode: 200, body: [(() => { const j = acceptedJob(); j.current.projectId = 'delivery_' + randomUUID(); return j; })()] }],
    [projectId, { statusCode: 200, body: [(() => { const j = acceptedJob(); j.current.state = 'CONFIRMATION_CONTESTED'; return j; })()] }],
    [projectId, { statusCode: 200, body: [(() => { const j = acceptedJob(); j.decisionForSavedSubmission = 'REQUEST_CHANGES'; return j; })()] }],
    [projectId, { statusCode: 200, body: [acceptedJob(), acceptedJob()] }], [projectId, { statusCode: 200, body: [job({}, {}, { nextAction: 'FUTURE_ACTION' })] }]];
  for (const [id, response] of cases) {
    const notice = decisionNotice(id, response, reviewView('ACCEPT'));
    assert.equal(notice.status, 'UNKNOWN'); assert.equal(notice.accepted, false); assert.equal(notice.notify, true); assert.match(notice.text, /not acceptance/);
  }
});

test('each decision is notified once; a later change or an UNKNOWN is notified again', () => {
  const memory = {};
  const notice = (status, key, notify = true) => ({ projectId, status, key, notify });
  assert.equal(newNotices([notice('WAITING_FOR_CLIENT', 'k1', false)], memory).length, 0);
  assert.equal(newNotices([notice('CHANGES_REQUESTED', 'k2')], memory).length, 1);
  assert.equal(newNotices([notice('CHANGES_REQUESTED', 'k2')], memory).length, 0, 'A replayed event or the next scheduled read stays silent.');
  assert.equal(newNotices([notice('UNKNOWN', 'u')], memory).length, 1); assert.equal(newNotices([notice('UNKNOWN', 'u')], memory).length, 0);
  assert.equal(newNotices([notice('ACCEPTED', 'k3')], memory).length, 1);
  assert.deepEqual(memory.last, { [projectId]: 'k3' });
});

test('exports are reproducible, inactive, credential-free and built from built-in nodes only', () => {
  const allowed = new Set(['formTrigger', 'form', 'httpRequest', 'code', 'if', 'n8n', 'crypto', 'googleDrive', 'merge', 'stickyNote', 'webhook', 'respondToWebhook', 'set', 'slack', 'emailSend', 'scheduleTrigger']);
  for (const [name, build] of Object.entries(clientSignoffExports)) {
    const text = readFileSync(new URL('../n8n/' + name, import.meta.url), 'utf8'), flow = JSON.parse(text);
    assert.equal(text, JSON.stringify(build(), null, 2) + '\n', name + ' must be rebuilt with scripts/build-n8n-client-signoff.mjs');
    assert.equal(flow.active, false); assert.deepEqual(flow.pinData, {}); assert.equal(flow.id, undefined);
    assert.equal(new Set(flow.nodes.map(n => n.name)).size, flow.nodes.length);
    for (const node of flow.nodes) {
      assert.ok(node.type.startsWith('n8n-nodes-base.') && allowed.has(node.type.slice(15)), node.type); assert.equal(node.credentials, undefined); assert.equal(typeof node.webhookId === 'string', ['formTrigger', 'form', 'webhook'].includes(node.type.slice(15)));
      if (node.type.endsWith('.httpRequest')) {
        assert.ok(String(node.parameters.url).startsWith('={{ ' + BASE_URL_EXPRESSION + " + '/api/agents/v1/"), node.name); assert.equal(node.parameters.genericAuthType, 'httpHeaderAuth');
        assert.equal(node.retryOnFail, undefined, 'No blind retries: an unclear answer is reconciled by reading back.');
        assert.equal(node.onError, node.name === 'Verify event' ? undefined : 'continueRegularOutput', 'A transport failure becomes an unknown answer for the next mapping; an unverified event stops.');
        assert.equal(node.parameters.options.redirect.redirect.followRedirects, false);
      }
    }
    assert.ok(!/delivery_[a-f0-9]{8}-|job_[a-f0-9]{64}|Bearer [A-Za-z0-9_-]{20,}|\/Users\/|xox[abp]-/.test(text), 'No real IDs, tokens or local paths.');
    const settings = flow.nodes.find(n => n.name === SETTINGS); assert.equal(settings.parameters.assignments.assignments.find(a => a.name === 'baseUrl').value, 'https://prooftask.com', 'One ProofTask address per workflow.');
    assert.ok(flow.nodes.filter(n => n.type.endsWith('.stickyNote')).length >= 3); assert.ok(flow.nodes.some(n => n.type.endsWith('.stickyNote') && n.parameters.color === 1 && /Setup/.test(n.parameters.content)));
  }
});

test('the main flow keeps preparation, the one confirmation and submission as separate steps on a single path', () => {
  const flow = clientSignoffWorkflow(), executable = flow.nodes.filter(n => !n.type.endsWith('.stickyNote'));
  assert.equal(executable.length, 22); assert.equal(executable.length - 3, 19, 'Nineteen nodes without the optional workflow export branch.');
  const targets = (from, output = 0) => (flow.connections[from]?.main[output] || []).map(e => e.node);
  assert.deepEqual(targets('Prepare saved job'), ['Review prepared job']); assert.deepEqual(targets('Review prepared job'), ['Confirm sending']); assert.deepEqual(targets('Confirm sending'), ['Confirmed this job?']);
  assert.deepEqual(targets('Confirmed this job?', 0), ['Submit saved job']); assert.deepEqual(targets('Confirmed this job?', 1), ['Result']);
  const intoSubmit = Object.entries(flow.connections).flatMap(([from, c]) => c.main.flatMap(list => (list || []).filter(e => e.node === 'Submit saved job').map(() => from)));
  assert.deepEqual(intoSubmit, ['Confirmed this job?'], 'Submission is reachable only through the explicit confirmation.');
  const writes = executable.filter(n => n.type.endsWith('.httpRequest') && n.parameters.method === 'POST').map(n => n.name);
  assert.deepEqual(writes, ['Prepare saved job', 'Submit saved job']);
  const submit = flow.nodes.find(n => n.name === 'Submit saved job'); assert.match(submit.parameters.url, /Review prepared job'\)\.first\(\)\.json\.jobId \+ '\/submit'/); assert.match(submit.parameters.jsonBody, /confirmed: true/);
  assert.ok(!JSON.stringify(flow).match(/\/review'|\/respond'|ACCEPT'|exports\/record/), 'Nothing in the flow accepts, responds for a party or exports a record.');
  assert.deepEqual(targets('Ready to send?', 1), ['Result']); assert.deepEqual(targets('Result'), ['Show result']);
  for (const other of ['client-signoff-notify.json', 'client-signoff-status.json']) {
    const companion = clientSignoffExports[other]();
    assert.ok(companion.nodes.filter(n => n.type.endsWith('.httpRequest')).every(n => n.parameters.method === 'GET' || /\/verify' }}$/.test(n.parameters.url)), other + ' only reads and verifies.');
  }
});

test('queue examples map the first sample row to the five required business-automation criteria', () => {
  for (const name of ['delivery-lifecycle-example.csv', 'delivery-queue-example.csv']) {
    const line = readFileSync(new URL('../n8n/' + name, import.meta.url), 'utf8').split('\n')[1];
    const materials = JSON.parse(/"(\[.*\])"/.exec(line)[1].replaceAll('""', '"'));
    assert.deepEqual(materials.map(m => m.criterionId), ids);
    for (const m of materials) { assert.equal(m.files.length, 1); assert.equal(m.files[0].reference, m.references[0]); assert.match(m.files[0].sha256, /^[a-f0-9]{64}$/); assert.match(m.references[0], /^https:\/\/example\.com\//); }
  }
});

test('project links accept the absolute humanUrl the API returns, but only on the configured ProofTask address', () => {
  const absolute = path => 'https://prooftask.com' + path;
  const waiting = plan({}, view('SUBMITTED', { view: { humanUrl: absolute('/provider?delivery=' + projectId), nextAction: { responsibleParty: 'BUYER', humanUrl: absolute('/deliveries?task=' + projectId) } } }));
  assert.equal(waiting.outcome.url, 'https://prooftask.com/deliveries?task=' + projectId, 'Absolute humanUrl is kept, not replaced by the home page.');
  const p = plan({}, view('LOCKED', { view: { humanUrl: absolute('/provider?delivery=' + projectId) } }));
  assert.equal(p.projectUrl, 'https://prooftask.com/provider?delivery=' + projectId);
  const foreign = plan({}, view('LOCKED', { view: { humanUrl: 'https://prooftask.com.attacker.example/provider' } }));
  assert.equal(foreign.projectUrl, 'https://prooftask.com/', 'A link on another host is never shown.');
  const notice = decisionNotice(projectId, { statusCode: 200, body: [job({ decisionForSavedSubmission: 'REJECT' }, { state: 'BUYER_REJECTED', reviewId: 'r', humanUrl: absolute('/provider?delivery=' + projectId) }, { nextAction: 'RECORD_REJECTION' })] }, null);
  assert.equal(notice.url, 'https://prooftask.com/provider?delivery=' + projectId); assert.match(notice.text, new RegExp('Project: https://prooftask.com/provider\\?delivery=' + projectId));
  const journal = {}, sp = plan(journal, view('LOCKED', { view: { humanUrl: absolute('/provider?delivery=' + projectId) } })), { request } = freezeRequest(sp, answers, firstFiles, journal.projects[projectId]);
  const reviewed = reviewPrepared(sp, request, prepared(sp, request));
  const readback = view('SUBMITTED', { project: { submission: { id: 'sub-1', requestId: request.requestId } }, view: { humanUrl: absolute('/provider?delivery=' + projectId), nextAction: { responsibleParty: 'BUYER', humanUrl: absolute('/deliveries?task=' + projectId) } } });
  assert.equal(signoffResult(sp, reviewed, reviewed.confirmPhrase, { statusCode: 200, body: {} }, readback).url, 'https://prooftask.com/deliveries?task=' + projectId);
});

test('one base-URL setting moves requests and links to another ProofTask address', () => {
  const sandbox = 'https://sandbox.prooftask.example';
  const p = planDelivery(form, view('LOCKED', { view: { humanUrl: sandbox + '/provider?delivery=' + projectId } }), {}, randomUUID, sandbox + '/');
  assert.equal(p.origin, sandbox); assert.equal(p.projectUrl, sandbox + '/provider?delivery=' + projectId);
  const relative = decisionNotice(projectId, { statusCode: 200, body: [job({ decisionForSavedSubmission: 'REJECT' }, { state: 'BUYER_REJECTED', reviewId: 'r' }, { nextAction: 'RECORD_REJECTION' })] }, null, sandbox);
  assert.equal(relative.url, sandbox + '/provider?delivery=' + projectId);
  assert.match(decisionNotice(projectId, {}, null, sandbox).text, /https:\/\/sandbox\.prooftask\.example\/agents/);
  assert.equal(planDelivery(form, view(), {}, randomUUID, 'javascript:alert(1)').origin, 'https://prooftask.com', 'An invalid address falls back to the default.');
  for (const build of Object.values(clientSignoffExports)) {
    const flow = build();
    for (const node of flow.nodes.filter(n => n.type.endsWith('.httpRequest'))) assert.ok(!node.parameters.url.includes('https://prooftask.com'), node.name + ' must read the address from ' + SETTINGS);
    // Plan delivery and the notices read the setting; later steps take the address from the plan.
    const code = flow.nodes.filter(n => ['Plan delivery', 'Decision notice', 'Status notice'].includes(n.name));
    assert.ok(code.length >= 1);
    for (const node of code) assert.ok(node.parameters.jsCode.includes("$('" + SETTINGS + "').first().json.baseUrl"), node.name + ' passes the configured address');
  }
});

test('the event notifier takes the subscription ID from the event header, so nothing needs pasting', () => {
  const flow = clientSignoffNotifyWorkflow();
  const bytes = flow.nodes.find(n => n.name === 'Exact signed bytes').parameters.jsCode;
  assert.match(bytes, /headers\['prooftask-subscription-id'\]/); assert.match(bytes, /\^wh_\[a-f0-9-\]\{36\}\$/);
  const subscription = flow.nodes.find(n => n.name === SETTINGS).parameters.assignments.assignments.find(a => a.name === 'subscriptionId');
  assert.equal(subscription.value, "={{ $json.sentSubscriptionId || 'REPLACE_SUBSCRIPTION_ID' }}");
  assert.deepEqual(flow.connections['Exact signed bytes'].main[0].map(e => e.node), [SETTINGS]); assert.deepEqual(flow.connections[SETTINGS].main[0].map(e => e.node), ['Verify event']);
});

// C-R3: an agreement ended by termination is reported as such, with the state of its result record.
const ended = (recordIssuance, extra = {}) => view('TERMINATED', { view: { recordIssuance }, ...extra });
const terminatedJob = (overrides = {}, current = {}) => job(overrides, { state: 'TERMINATED', ...current }, { nextAction: 'REVIEW_CURRENT_PROJECT' });

test('a terminated agreement is reported as ended, never as a review or a missing decision, with its record status', () => {
  const pending = decisionNotice(projectId, { statusCode: 200, body: [terminatedJob()] }, ended({ state: 'PENDING', outcome: 'TERMINATED', terminationBasis: 'MUTUAL', continuation: 'WAITING_COVERAGE' }));
  assert.equal(pending.status, 'TERMINATED'); assert.equal(pending.accepted, false); assert.equal(pending.notify, true); assert.equal(pending.state, 'TERMINATED'); assert.equal(pending.recordIssuance, 'PENDING');
  assert.match(pending.subject, /^ProofTask: Agreement ended \(terminated\) for "⁨Synthetic lead intake⁩"\.$/);
  assert.match(pending.text, /Both parties agreed to end the agreement\./); assert.match(pending.text, /Result record: issuance pending, waiting for a credit\./);
  assert.match(pending.text, /The last delivery, sent as job …eeeeeeee \(submission sub-2\), has no recorded decision\./); assert.match(pending.text, /Termination is not acceptance\./);
  assert.doesNotMatch(pending.text, /needs your review|none yet|state TERMINATED/);
  assert.doesNotMatch(pending.text, /eligible for payment|approved|ready to pay/i);
  const issued = decisionNotice(projectId, { statusCode: 200, body: [terminatedJob()] }, ended({ state: 'ISSUED', outcome: 'TERMINATED', terminationBasis: 'UNANSWERED', continuation: 'ISSUED' }));
  assert.equal(issued.status, 'TERMINATED'); assert.equal(issued.recordIssuance, 'ISSUED'); assert.notEqual(issued.key, pending.key, 'record.issued after the termination is a new notice');
  assert.match(issued.text, /Result record: issued \(terminated\)\./); assert.match(issued.text, /not answered within 14 days/);
  const memory = {};
  assert.equal(newNotices([pending], memory).length, 1); assert.equal(newNotices([pending], memory).length, 0); assert.equal(newNotices([issued], memory).length, 1); assert.equal(newNotices([issued], memory).length, 0);
  // The project read is the freshest view: a job read just before the termination, or a milestone job whose agreement ended, is still reported as ended.
  assert.equal(decisionNotice(projectId, { statusCode: 200, body: [job()] }, ended({ state: 'NOT_READY', outcome: null })).status, 'TERMINATED');
  assert.equal(decisionNotice(projectId, { statusCode: 200, body: [terminatedJob({ projectState: 'TERMINATED', obligation: 'm1' }, { state: 'CHANGES_REQUESTED' })] }, null).status, 'TERMINATED');
  const unread = decisionNotice(projectId, { statusCode: 200, body: [terminatedJob()] }, null);
  assert.equal(unread.status, 'TERMINATED'); assert.match(unread.text, /Result record: the status could not be read; open the project\./); assert.equal(unread.recordIssuance, null);
  const decided = decisionNotice(projectId, { statusCode: 200, body: [terminatedJob({ decisionForSavedSubmission: 'REQUEST_CHANGES' }, { reviewId: 'rev-1' })] }, ended({ state: 'NOT_READY', outcome: null }));
  assert.match(decided.text, /Decision: REQUEST_CHANGES — for the delivery sent as job …eeeeeeee/); assert.match(decided.text, /Result record: not issued yet\./);
  const noReview = terminatedJob(); delete noReview.current.reviewId;
  assert.equal(decisionNotice(projectId, { statusCode: 200, body: [noReview] }, ended({ state: 'NOT_READY' })).status, 'TERMINATED', 'A project without any review and a job without reviewId is read safely.');
  // Other states that need a look stay REVIEW_NEEDED.
  assert.equal(decisionNotice(projectId, { statusCode: 200, body: [job({ decisionForSavedSubmission: 'ACCEPT' }, { state: 'CONFIRMATION_CONTESTED', reviewId: 'r' }, { nextAction: 'REVIEW_CURRENT_PROJECT' })] }, view('CONFIRMATION_CONTESTED')).status, 'REVIEW_NEEDED');
});

test('an agreement ended before any delivery is notified once; without termination nothing is sent', () => {
  const none = decisionNotice(projectId, { statusCode: 200, body: [] }, ended({ state: 'ISSUED', outcome: 'TERMINATED', terminationBasis: 'UNANSWERED' }));
  assert.equal(none.status, 'TERMINATED'); assert.equal(none.notify, true); assert.equal(none.jobId, null); assert.equal(none.accepted, false);
  assert.match(none.text, /No delivery was sent for this agreement as a saved job\./); assert.match(none.text, /Result record: issued \(terminated\)\./);
  assert.equal(none.url, 'https://prooftask.com/provider?delivery=' + projectId);
  assert.equal(decisionNotice(projectId, { statusCode: 200, body: [] }, view('LOCKED')).notify, false);
});

test('final outcomes state whether the result record is issued, and its issuance is a new notice', () => {
  const acceptedJob = job({ decisionForSavedSubmission: 'ACCEPT' }, { state: 'BUYER_CONFIRMED', reviewId: 'rev-1' }, { nextAction: 'RECORD_ACCEPTANCE', acceptedForSavedSubmission: true });
  const withRecord = state => { const v = reviewView('ACCEPT'); v.body.recordIssuance = { state, outcome: state === 'ISSUED' ? 'ACCEPTED' : null, continuation: state === 'ISSUED' ? 'ISSUED' : 'NONE' }; return v; };
  const before = decisionNotice(projectId, { statusCode: 200, body: [acceptedJob] }, withRecord('PENDING')), after = decisionNotice(projectId, { statusCode: 200, body: [acceptedJob] }, withRecord('ISSUED'));
  assert.equal(before.status, 'ACCEPTED'); assert.equal(after.status, 'ACCEPTED'); assert.notEqual(before.key, after.key);
  assert.match(before.text, /Result record: issuance pending\. Open the project/); assert.match(after.text, /Result record: issued \(accepted\)\./); assert.match(after.text, /Acceptance is not payment/);
  const rejected = view('BUYER_REJECTED', { view: { recordIssuance: { state: 'ISSUED', outcome: 'REJECTED' } } });
  const r = decisionNotice(projectId, { statusCode: 200, body: [job({ decisionForSavedSubmission: 'REJECT' }, { state: 'BUYER_REJECTED', reviewId: 'r' }, { nextAction: 'RECORD_REJECTION' })] }, rejected);
  assert.equal(r.accepted, false); assert.match(r.text, /Result record: issued \(rejected\)\./);
  const waiting = decisionNotice(projectId, { statusCode: 200, body: [job()] }, view('SUBMITTED', { view: { recordIssuance: { state: 'NOT_READY' } } }));
  assert.ok(!/Result record/.test(waiting.text), 'Only a final outcome has a result record line.');
});

// C-F4: notices in the configured language, with party-supplied text isolated.
test('notices are written in the configured locale, consistently with the product terminology', () => {
  const changesJob = job({ decisionForSavedSubmission: 'REQUEST_CHANGES' }, { state: 'CHANGES_REQUESTED', reviewId: 'rev-1' }, { nextAction: 'PREPARE_CORRECTION' });
  const notMet = reviewView('REQUEST_CHANGES'); notMet.body.project.review.payload.criteria[0].verdict = 'NOT_MET';
  const acceptedJob = job({ decisionForSavedSubmission: 'ACCEPT' }, { state: 'BUYER_CONFIRMED', reviewId: 'rev-1' }, { nextAction: 'RECORD_ACCEPTANCE', acceptedForSavedSubmission: true });
  const expected = { 'zh-CN': ['要求修改', '未达标', '达标', '买方意见', '结果记录：已签发（已验收）'], ja: ['変更を依頼', '未達成', '達成', '買い手のコメント', '結果記録：発行済み（検収済み）'],
    ko: ['변경을 요청', '미충족', '충족', '구매자 의견', '결과 기록: 발급됨(검수 완료)'], ar: ['طلب', 'غير مستوفى', 'مستوفى', 'تعليق المشتري', 'سجل النتيجة: صدر (مقبول)'],
    es: ['solicitó cambios', 'no cumplido', 'cumplido', 'Comentario del comprador', 'Registro de resultado: emitido (aceptada)'], 'pt-BR': ['pediu alterações', 'não atendido', 'atendido', 'Comentário do comprador', 'Registro de resultado: emitido (aceito)'] };
  assert.deepEqual(LOCALES, ['en', ...Object.keys(expected)]);
  for (const [locale, [asked, notMetWord, metWord, comment, issuedLine]] of Object.entries(expected)) {
    const changes = decisionNotice(projectId, { statusCode: 200, body: [changesJob] }, notMet, undefined, locale);
    assert.equal(changes.locale, locale); assert.equal(changes.status, 'CHANGES_REQUESTED'); assert.equal(changes.key, decisionNotice(projectId, { statusCode: 200, body: [changesJob] }, notMet).key, 'The key does not depend on the language.');
    assert.ok(changes.text.includes(asked), locale + ': ' + changes.text); assert.ok(changes.text.includes(': ' + notMetWord) || changes.text.includes('：' + notMetWord), locale + ' verdict'); assert.ok(changes.text.includes(comment), locale);
    assert.doesNotMatch(changes.text, /asked for changes|needs changes|not met|Client's comment|Project:/, locale + ' has no English left');
    const accepted = reviewView('ACCEPT'); accepted.body.recordIssuance = { state: 'ISSUED', outcome: 'ACCEPTED' };
    const a = decisionNotice(projectId, { statusCode: 200, body: [acceptedJob] }, accepted, undefined, locale);
    assert.ok(a.text.includes(issuedLine), locale + ': ' + a.text); assert.ok(a.text.includes(metWord), locale);
    for (const notice of [changes, a, decisionNotice(projectId, { statusCode: 200, body: [terminatedJob()] }, ended({ state: 'PENDING', outcome: 'TERMINATED', terminationBasis: 'MUTUAL', continuation: 'WAITING_COVERAGE' }), undefined, locale),
      decisionNotice(projectId, { statusCode: 200, body: [] }, ended({ state: 'NOT_READY', terminationBasis: 'UNANSWERED' }), undefined, locale), decisionNotice(projectId, { statusCode: 503 }, null, undefined, locale),
      decisionNotice(projectId, { statusCode: 200, body: [job({}, { state: 'SUBMITTED' }, { nextAction: 'WAIT_FOR_HUMAN' })] }, null, undefined, locale)]) {
      assert.doesNotMatch(notice.text + notice.subject, /undefined|\{\w+\}/, locale + ': every string exists in the table');
      assert.notEqual(notice.text, decisionNotice(projectId, { statusCode: 503 }, null).text);
    }
  }
  const en = decisionNotice(projectId, { statusCode: 200, body: [changesJob] }, notMet);
  assert.match(en.text, /: not met — /); assert.equal(en.locale, 'en');
  for (const other of [undefined, '', 'fr', 'EN', 'zh']) assert.equal(decisionNotice(projectId, { statusCode: 200, body: [changesJob] }, notMet, undefined, other).text, en.text, String(other) + ' falls back to English');
  assert.equal(decisionNotice(projectId, { statusCode: 200, body: [changesJob] }, notMet, undefined, 'zh_cn').locale, 'zh-CN');
});

test('party-supplied names, titles and comments are isolated, so right-to-left text cannot reorder the sentence', () => {
  const rtl = view('BUYER_CONFIRMED', { project: { agreement: { digest, title: 'أتمتة‮ العملاء', buyer: { id: 'b', legalName: 'شركة ⁩المشتري' }, criteria: ids.map(id => ({ id, title: 'Criterion ' + id })) },
    review: { id: 'rev-1', payload: { action: 'ACCEPT', submissionId: 'sub-2', reason: 'تم ⁦التحقق', criteria: [{ criterionId: 'test-cases', verdict: 'MET', note: 'ملاحظة' }] } } } });
  rtl.body.recordIssuance = { state: 'ISSUED', outcome: 'ACCEPTED' };
  const acceptedJob = job({ decisionForSavedSubmission: 'ACCEPT' }, { state: 'BUYER_CONFIRMED', reviewId: 'rev-1' }, { nextAction: 'RECORD_ACCEPTANCE', acceptedForSavedSubmission: true });
  for (const locale of LOCALES) {
    const n = decisionNotice(projectId, { statusCode: 200, body: [acceptedJob] }, rtl, undefined, locale);
    for (const value of ['أتمتة العملاء', 'شركة المشتري', 'تم التحقق', 'Criterion test-cases', 'ملاحظة']) assert.ok(n.text.includes('⁨' + value + '⁩'), locale + ': ' + value);
    assert.ok(!/[‪-‮⁦⁧]/.test(n.text), 'Embedded bidi controls are removed.');
    assert.equal((n.text.match(/⁨/g) || []).length, (n.text.match(/⁩/g) || []).length, 'Every isolate is closed.');
    assert.ok(!/⁨https?:/.test(n.text), 'Links stay outside the isolates so Slack still links them.');
  }
});

test('the notice workflows carry one locale setting (default en) and pass it with the address', () => {
  for (const build of [clientSignoffNotifyWorkflow, clientSignoffStatusWorkflow]) {
    const flow = build(), settings = flow.nodes.find(n => n.name === SETTINGS);
    assert.equal(settings.parameters.assignments.assignments.find(a => a.name === 'locale').value, 'en');
    assert.match(settings.notes, /zh-CN, ja, ko, ar, es, pt-BR/);
    const code = flow.nodes.find(n => ['Decision notice', 'Status notice'].includes(n.name)).parameters.jsCode;
    assert.ok(code.includes("$('" + SETTINGS + "').first().json.locale"));
  }
  assert.equal(clientSignoffWorkflow().nodes.find(n => n.name === SETTINGS).parameters.assignments.assignments.some(a => a.name === 'locale'), false, 'The form itself sends no notice.');
  // Run the exported Status notice code as n8n would, in Japanese.
  const flow = clientSignoffStatusWorkflow(), code = flow.nodes.find(n => n.name === 'Status notice').parameters.jsCode;
  const changesJob = job({ decisionForSavedSubmission: 'REQUEST_CHANGES' }, { state: 'CHANGES_REQUESTED', reviewId: 'rev-1' }, { nextAction: 'PREPARE_CORRECTION' });
  const nodes = { 'One item per project': [{ json: { projectId } }], 'Read saved deliveries': [{ json: { statusCode: 200, body: [changesJob] } }], [SETTINGS]: [{ json: { baseUrl: 'https://prooftask.com', locale: 'ja' } }] };
  const $ = name => ({ all: () => nodes[name], first: () => nodes[name][0] }), memory = {};
  const out = new Function('$', '$input', '$getWorkflowStaticData', code)($, { all: () => [reviewView('REQUEST_CHANGES')] }, () => memory);
  assert.equal(out.length, 1); assert.equal(out[0].json.locale, 'ja'); assert.match(out[0].json.text, /変更を依頼しました/);
});

// BC-4 (#870 retest): no repeated words in a waiting notice or the Spanish termination headline.
test('a waiting notice says "no decision yet" once, and the es termination headline does not repeat itself', () => {
  for (const locale of ['en', 'zh-CN', 'ja', 'ko', 'ar', 'es', 'pt-BR']) {
    const waiting = decisionNotice(projectId, { statusCode: 200, body: [job()] }, view('SUBMITTED'), undefined, locale);
    assert.equal(waiting.status, 'WAITING_FOR_CLIENT');
    for (const phrase of ['No decision yet.', '尚无决定。', 'まだ判断はありません。', '아직 결정이 없습니다.', 'لا يوجد قرار بعد.', 'Todavía no hay decisión.', 'Ainda não há decisão.'])
      assert.ok(!waiting.text.includes(phrase), locale + ': the decision line already says there is no decision');
  }
  const ended = decisionNotice(projectId, { statusCode: 200, body: [terminatedJob()] }, view('TERMINATED', { view: { recordIssuance: { state: 'ISSUED', outcome: 'TERMINATED', terminationBasis: 'MUTUAL', continuation: 'ISSUED' } } }), undefined, 'es');
  assert.equal(ended.status, 'TERMINATED'); assert.match(ended.text, /terminó\./); assert.doesNotMatch(ended.text, /terminó \(terminado\)/);
});
