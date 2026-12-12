// Pure mappings for the client sign-off workflows. No network calls and no business commands.
// Builders embed these functions with Function#toString(), so each one is self-contained.

/** Read the project the consultant named and decide whether a delivery can be prepared now. */
export function planDelivery(form, response, journal, makeId, baseUrl) {
  const origin = (b => /^https:\/\/[^\s/?#@]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(b) ? b : 'https://prooftask.com')(String(baseUrl ?? '').trim().replace(/\/+$/, ''));
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // humanUrl is absolute since API 2026-12-05 and was a path before; accept both, but only on the configured ProofTask address.
  const link = url => typeof url !== 'string' ? '' : url.startsWith('/') && !url.startsWith('//') ? origin + url : url.startsWith(origin + '/') ? url : '';
  const stop = (status, title, message, url = '') => ({ ready: false, outcome: { status, title, message, url, sent: false } });
  const projectId = (String(form?.project ?? '').match(/delivery_[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}/) || [''])[0];
  const summary = String(form?.summary ?? '').trim();
  if (!projectId) return stop('NEEDS_INPUT', 'Project not recognised', 'Paste the project link or the project ID (it starts with delivery_) from ProofTask. Nothing was sent.');
  if (summary.length < 10 || summary.length > 4000) return stop('NEEDS_INPUT', 'Summary needed', 'Write a summary of 10 to 4000 characters for the client. Nothing was sent.');
  const body = response?.body, t = body?.project;
  if (response?.statusCode === 401 || response?.statusCode === 403) return stop('UNKNOWN', 'This token cannot read the project',
    'ProofTask answered ' + esc(body?.error || response.statusCode) + '. Check that the Header Auth credential holds the token granted for this exact project and that it has not expired. Nothing was sent.', link(body?.humanUrl) || origin + '/agents');
  if (response?.statusCode !== 200 || !t || t.taskId !== projectId || typeof t.state !== 'string' || !/^[a-f0-9]{64}$/.test(t.agreement?.digest || '')
    || !Array.isArray(t.agreement.criteria) || !t.agreement.criteria.length || t.agreement.criteria.length > 20
    || t.agreement.criteria.some(c => typeof c?.id !== 'string' || typeof c.title !== 'string'))
    return stop('UNKNOWN', 'The project could not be read', 'The project state is unknown, so nothing was prepared or sent. Check the connection and run the form again.');
  const projectUrl = link(body.humanUrl) || origin + '/';
  const title = String(t.agreement.title || 'this project');
  const next = body.nextAction || {};
  const steps = Array.isArray(body.signing?.waitingFor) ? body.signing.waitingFor : [];
  const human = (message, url) => ({ ready: false, outcome: { status: 'WAIT_FOR_HUMAN', title: 'A person must act first',
    message: message + ' Nothing was sent. Run the form again after that step is done; this flow does not retry on its own.', url: url || projectUrl, sent: false } });
  if (t.state === 'SUBMITTED') return stop('WAITING_FOR_CLIENT', 'Already with the client',
    'A delivery for "' + esc(title) + '" is waiting for the client\'s decision. Nothing new was sent. You will be told when the client decides.', next.responsibleParty === 'BUYER' && link(next.humanUrl) || projectUrl);
  if (t.state === 'BUYER_CONFIRMED') return stop('ACCEPTED', 'The client already accepted',
    'The project shows the client\'s acceptance of the delivery for "' + esc(title) + '". Nothing was sent.', projectUrl);
  if (t.state === 'AWAITING_SUPPLIER') return human('The agreement for "' + esc(title) + '" is not confirmed yet. The named supplier reviews and accepts the exact terms in ProofTask.', link(next.humanUrl));
  if (!['LOCKED', 'CHANGES_REQUESTED', 'AWAITING_EVIDENCE'].includes(t.state)) return stop('STOPPED', 'This project cannot take a delivery now',
    'Current state: ' + esc(t.state) + '. ' + esc(next.label || 'Open the project to see what happens next.') + ' Nothing was sent.', link(next.humanUrl) || projectUrl);
  const agreementSteps = steps.filter(s => s?.step === 'BIND_SIGNER' || s?.step === 'SIGN_AGREEMENT');
  if (body.signing?.status === 'WAIT_FOR_HUMAN' && agreementSteps.length) return human('The agreement requires a personal signature before delivery: '
    + esc(agreementSteps.map(s => (s.role === 'PROVIDER' ? 'supplier' : 'client') + ' ' + (s.step === 'BIND_SIGNER' ? 'chooses a signer' : 'signs the agreement')).join('; ')) + '. Send that person the link.', link(body.signing.humanUrl));
  const blocked = (Array.isArray(body.blockedActions) ? body.blockedActions : []).find(b => b?.action === 'SUBMIT_MATERIALS');
  if (blocked?.nextAction === 'WAIT_FOR_HUMAN' || body.automation?.mode === 'HUMAN') return human(esc(blocked?.requiredHumanAction || 'Automation is paused for this project. A person reviews it and resumes automation in ProofTask.'), link(blocked?.humanUrl));
  if (body.automation?.mode !== 'AGENT' || !Array.isArray(body.availableActions) || !body.availableActions.includes('SUBMIT_MATERIALS')) return stop('STOPPED', 'This token cannot submit materials',
    'The project is readable, but submitting materials is not available to this token now. ' + esc(blocked?.reason || next.label || '') + ' Nothing was sent.', origin + '/agents');
  const review = t.review, previous = t.submission, correcting = t.state !== 'LOCKED';
  if (correcting && (!previous?.id || !review?.id || !['REQUEST_CHANGES', 'REQUEST_EVIDENCE'].includes(review.payload?.action) || review.payload.submissionId !== previous.id))
    return stop('UNKNOWN', 'The client\'s request could not be matched', 'The project asks for a correction, but the request does not match the last delivery. Open the project. Nothing was sent.', projectUrl);
  const verdicts = new Map((correcting ? review.payload.criteria || [] : []).map(c => [c.criterionId, c]));
  const earlier = new Map((correcting ? previous.payload?.items || [] : []).map(i => [i.criterionId, i]));
  const criteria = t.agreement.criteria.map((c, index) => {
    const last = verdicts.get(c.id), kept = earlier.get(c.id);
    const reusable = correcting && last?.verdict === 'MET' && Array.isArray(kept?.files) && kept.files.length > 0;
    return { index, id: c.id, title: c.title, requirement: String(c.requirement || ''), evidenceRequired: String(c.evidenceRequired || ''),
      lastVerdict: last?.verdict || null, lastNote: last?.note || null, previous: reusable ? { summary: kept.summary, references: kept.references, files: kept.files } : null };
  });
  const exportWorkflow = (String(form?.workflowExport ?? '').trim().match(/[A-Za-z0-9]{6,64}(?=[^A-Za-z0-9]*$)/) || [''])[0];
  const fields = [];
  if (correcting) fields.push({ fieldType: 'html', elementName: 'clientRequest', html: '<p><b>The client asked for ' + (review.payload.action === 'REQUEST_EVIDENCE' ? 'more evidence' : 'changes') + ':</b> ' + esc(review.payload.reason)
    + '</p><p>This revision continues the same project and answers that request. Criteria the client marked as met keep their earlier files unless you upload new ones.</p>' });
  for (const c of criteria) {
    fields.push({ fieldType: 'html', elementName: 'criterion_' + c.index, html: '<h3>' + (c.index + 1) + '. ' + esc(c.title) + '</h3><p>' + esc(c.requirement) + '</p><p><b>Evidence agreed:</b> ' + esc(c.evidenceRequired) + '</p>'
      + (c.lastVerdict ? '<p><b>Client\'s last review:</b> ' + esc(c.lastVerdict.replace(/_/g, ' ').toLowerCase()) + (c.lastNote ? ' — ' + esc(c.lastNote) : '') + '</p>' : '') });
    fields.push({ fieldLabel: (c.index + 1) + '. What shows this is done', fieldName: 'summary_' + c.index, fieldType: 'textarea', requiredField: true,
      placeholder: 'One or two sentences the client can check against the files', ...(c.previous ? { defaultValue: c.previous.summary } : {}) });
    fields.push({ fieldLabel: (c.index + 1) + '. Files' + (c.previous ? ' (leave empty to keep the earlier files)' : ''), fieldName: 'files_' + c.index, fieldType: 'file', multipleFiles: true, requiredField: !c.previous });
  }
  if (exportWorkflow) fields.push({ fieldLabel: 'Attach the exported n8n workflow to', fieldName: 'attachExport', fieldType: 'dropdown', requiredField: true,
    fieldOptions: { values: criteria.map(c => ({ option: (c.index + 1) + '. ' + c.title })) } });
  // Reserve the request identity before the materials page: the engine saves workflow static data when the
  // execution starts waiting for that page, which is before anything is sent.
  const round = (previous?.id || 'first') + ':' + (correcting ? review.id : 'none');
  const projects = journal.projects && typeof journal.projects === 'object' ? journal.projects : (journal.projects = {});
  let entry = projects[projectId];
  if (!entry || entry.round !== round) entry = projects[projectId] = { round, next: null, frozen: null };
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(entry.next || '')) entry.next = makeId();
  entry.at = new Date().toISOString();
  const known = Object.keys(projects);
  if (known.length > 50) for (const id of known.sort((a, b) => String(projects[a].at).localeCompare(String(projects[b].at))).slice(0, known.length - 50)) delete projects[id];
  return { ready: true, origin, projectId, projectUrl, title, clientName: String(t.agreement.buyer?.legalName || 'the client'), agreementDigest: t.agreement.digest, state: t.state,
    previousSubmissionId: previous?.id ?? null, respondsToReviewId: correcting ? review.id : null,
    clientRequest: correcting ? { action: review.payload.action, reason: review.payload.reason } : null,
    decisionSigning: steps.some(s => s?.step === 'SIGN_DECISION'), headEventHash: t.headEventHash ?? null, automationRevision: body.automation.revision ?? null, summary, exportWorkflow, criteria, fields, round, reservedRequestId: entry.next };
}

/** Turn a workflow read from the consultant's own n8n into a hand-over file without credential bindings. */
export function workflowExportFile(workflow) {
  if (!workflow || typeof workflow !== 'object' || !Array.isArray(workflow.nodes) || !workflow.nodes.length || typeof workflow.name !== 'string') throw new Error('The n8n workflow could not be read. Check the workflow ID and the n8n API credential.');
  const suspicious = /bearer\s+[A-Za-z0-9._~+/-]{16,}|\bsk-[A-Za-z0-9_-]{16,}|\bxox[abp]-[A-Za-z0-9-]{10,}|\bgh[pousr]_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/i;
  const warnings = [];
  const nodes = workflow.nodes.map(node => {
    const { credentials, webhookId, ...kept } = node;
    if (suspicious.test(JSON.stringify(kept.parameters ?? {}))) warnings.push(String(node.name));
    return kept;
  });
  const clean = { name: workflow.name, nodes, connections: workflow.connections ?? {}, settings: { executionOrder: workflow.settings?.executionOrder ?? 'v1' }, active: false, pinData: {} };
  const fileName = (workflow.name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'workflow') + '.json';
  return { fileName, text: JSON.stringify(clean, null, 2) + '\n', nodeCount: nodes.length, credentialBindingsRemoved: workflow.nodes.filter(n => n.credentials).length, warnings };
}

/** Map the uploaded binaries (and the optional workflow export) to the agreed criteria. One entry per file. */
export function assignFiles(plan, answers, binaryKeys, hasExport) {
  const files = [];
  for (const c of plan.criteria) {
    const prefix = 'files_' + c.index + '_';
    const keys = binaryKeys.filter(k => k === 'files_' + c.index || k.startsWith(prefix) && /^\d+$/.test(k.slice(prefix.length)))
      .sort((a, b) => Number(a.slice(prefix.length) || 0) - Number(b.slice(prefix.length) || 0));
    for (const key of keys) files.push({ criterionId: c.id, binaryKey: key, source: 'upload' });
  }
  if (hasExport) {
    const chosen = plan.criteria.find(c => (c.index + 1) + '. ' + c.title === answers?.attachExport);
    if (!chosen) throw new Error('Choose the criterion that the exported workflow belongs to.');
    files.push({ criterionId: chosen.id, binaryKey: 'workflowExport', source: 'n8n-export' });
  }
  if (!files.length) throw new Error('No file was received. Add at least one file and submit the form again.');
  return files;
}

/** Build the exact request once and keep it, so a repeated run sends the same identity and the same body. */
export function freezeRequest(plan, answers, files, entry) {
  const drive = /^[A-Za-z0-9_-]{10,200}$/;
  const fileRows = files.map(f => {
    if (!/^[a-f0-9]{64}$/.test(f.sha256 || '') || !Number.isSafeInteger(f.size) || f.size < 0 || typeof f.name !== 'string' || !f.name) throw new Error('A file is missing its name, size or SHA-256.');
    const reference = f.driveFileId === undefined ? 'urn:sha256:' + f.sha256 : drive.test(f.driveFileId) ? 'https://drive.google.com/file/d/' + f.driveFileId + '/view' : null;
    if (!reference) throw new Error('Google Drive did not return a file ID for ' + f.name + '.');
    return { criterionId: f.criterionId, reference, name: f.name.slice(0, 255), size: f.size, sha256: f.sha256 };
  });
  const materials = plan.criteria.map(c => {
    const own = fileRows.filter(f => f.criterionId === c.id).map(({ criterionId, ...file }) => file);
    const summary = String(answers?.['summary_' + c.index] ?? '').trim() || c.previous?.summary || '';
    if (!own.length && c.previous) return { criterionId: c.id, summary, references: c.previous.references, files: c.previous.files };
    return { criterionId: c.id, summary, references: own.map(f => f.reference), files: own };
  });
  const content = JSON.stringify([plan.projectId, plan.round, plan.summary, materials.map(m => [m.criterionId, m.summary, m.files.map(f => [f.name, f.size, f.sha256])])]);
  if (entry.frozen && entry.frozen.content === content && entry.frozen.request?.projectId === plan.projectId) return { request: entry.frozen.request, reused: true };
  const valid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  if (!valid.test(entry.next || '')) throw new Error('No reserved request identity. Start the form again from its first page.');
  const request = { requestId: entry.next, projectId: plan.projectId, workflowReference: 'n8n-client-signoff:' + plan.projectId, summary: plan.summary, materials };
  entry.frozen = { content, request };
  entry.next = null;
  return { request, reused: false };
}

/** Compare the job the server saved with what was built, then describe exactly that job for the person. */
export function reviewPrepared(plan, request, response) {
  const origin = (b => /^https:\/\/[^\s/?#@]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(b) ? b : 'https://prooftask.com')(String(plan?.origin ?? '').trim().replace(/\/+$/, ''));
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // humanUrl is absolute since API 2026-12-05 and was a path before; accept both, but only on the configured ProofTask address.
  const link = url => typeof url !== 'string' ? '' : url.startsWith('/') && !url.startsWith('//') ? origin + url : url.startsWith(origin + '/') ? url : '';
  const anchor = url => '<p><a href="' + esc(url) + '" target="_blank">' + esc(url) + '</a></p>';
  const fail = (status, title, message, url = plan.projectUrl, extra = {}) => ({ prepared: false, confirmPhrase: null, outcome: { status, title, message, url, sent: false }, ...extra,
    fields: [{ fieldType: 'html', elementName: 'notPrepared', html: '<h3>' + esc(title) + '</h3><p>' + message + '</p>' + anchor(url) },
      { fieldLabel: 'Nothing was sent to the client', fieldName: 'decision', fieldType: 'dropdown', requiredField: true, fieldOptions: { values: [{ option: 'Close' }] } }] });
  const body = response?.body, code = response?.statusCode;
  if (body?.nextAction === 'WAIT_FOR_HUMAN') return fail('WAIT_FOR_HUMAN', 'A person must act first', esc(body.requiredHumanAction || (body.error === 'AGENT_PAUSED'
    ? 'Automation is paused for this project. A person reviews it and resumes automation in ProofTask.' : 'ProofTask needs a person to complete a step (' + (body.error || 'human step') + ').'))
    + ' Nothing was sent. Run the form again after that step is done; this flow does not retry on its own.', link(body.humanUrl) || plan.projectUrl);
  if (body?.error === 'AUTOMATION_JOB_CONFLICT') return fail('NOT_SENT', 'An earlier unsent draft used this identity', 'A different version was saved earlier under the same request identity and was never sent. '
    + 'Run the form again: a new identity is reserved for this version.', plan.projectUrl, { retireIdentity: true });
  if (typeof code === 'number' && code >= 400 && code < 500) return fail('NOT_SENT', 'ProofTask did not accept this delivery',
    esc([body?.error, body?.detail || body?.reason || body?.message].filter(Boolean).join(': ') || 'HTTP ' + code) + '. Correct it and run the form again. Nothing was sent.');
  const input = body?.prepared?.envelope?.input;
  if ((code !== 200 && code !== 201) || !/^job_[a-f0-9]{64}$/.test(body?.id || '') || !input) return fail('UNKNOWN', 'The saved job could not be confirmed',
    'ProofTask did not confirm that the job was saved. Nothing was sent to the client. Run the form again with the same files: the same request identity is reused, so no second job is created.');
  // A job saved by an earlier run is tied to the project head and automation revision of that moment; the server would refuse it later.
  if (body.prepared.envelope.expectedEventHash !== plan.headEventHash || body.prepared.envelope.automationRevision !== plan.automationRevision) return fail('NOT_SENT', 'An earlier unsent draft is out of date',
    'The project changed after this delivery was first saved, so that saved job can no longer be sent. Nothing was sent. Run the form again: the delivery is saved afresh.', plan.projectUrl, { retireIdentity: true });
  if (body.submitted !== false) return fail('WAITING_FOR_CLIENT', 'This delivery was already sent', 'This exact delivery was sent earlier. Nothing new was sent.');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const items = v => (Array.isArray(v) ? v : []).map(m => [m.criterionId, m.summary, m.references, (m.files || []).map(f => [f.reference, f.name, f.size, f.sha256])]);
  if (body.prepared.projectId !== plan.projectId || input.requestId !== request.requestId || input.agreementDigest !== plan.agreementDigest
    || (input.previousSubmissionId ?? null) !== plan.previousSubmissionId || (input.respondsToReviewId ?? null) !== plan.respondsToReviewId
    || input.summary !== request.summary || !same(items(input.items), items(request.materials)))
    return fail('NOT_SENT', 'The project changed while you were filling the form', 'The job ProofTask saved does not match what this form built for the project state you saw. Nothing was sent. Run the form again.');
  const size = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
  const titles = new Map(plan.criteria.map(c => [c.id, (c.index + 1) + '. ' + c.title]));
  const confirmPhrase = 'Send job …' + body.id.slice(-8) + ' to ' + plan.clientName + ' for sign-off';
  const html = '<h3>' + esc(plan.title) + '</h3><p><b>To:</b> ' + esc(plan.clientName) + '<br><b>This is:</b> '
    + (plan.respondsToReviewId ? 'a revision answering the client\'s request' + (plan.clientRequest ? ' ("' + esc(plan.clientRequest.reason) + '")' : '') : 'the first delivery for this agreement')
    + '<br><b>Summary:</b> ' + esc(input.summary) + '</p>'
    + input.items.map(m => '<p><b>' + esc(titles.get(m.criterionId) || m.criterionId) + '</b><br>' + esc(m.summary) + '</p><ul>'
      + m.files.map(f => '<li>' + esc(f.name) + ' · ' + size(f.size) + '<br><code>sha256 ' + esc(f.sha256) + '</code><br>' + esc(f.reference) + '</li>').join('') + '</ul>').join('')
    + '<p>ProofTask stores these names, sizes, SHA-256 digests and references, not the files. The client checks the originals and decides; nothing here accepts for them.'
    + (plan.decisionSigning ? ' The client signs their decision personally.' : '') + '</p>'
    + '<p><code>saved job ' + esc(body.id) + '</code><br><code>request ' + esc(input.requestId) + '</code></p>';
  return { prepared: true, jobId: body.id, requestId: input.requestId, confirmPhrase, outcome: null,
    fields: [{ fieldType: 'html', elementName: 'preparedJob', html },
      { fieldLabel: 'Send exactly this to the client?', fieldName: 'decision', fieldType: 'dropdown', requiredField: true, fieldOptions: { values: [{ option: confirmPhrase }, { option: 'Do not send' }] } }] };
}

/** Final page. A delivery counts as sent only when the project readback shows this exact request. */
export function signoffResult(plan, reviewed, decision, submit, readback) {
  const origin = (b => /^https:\/\/[^\s/?#@]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(b) ? b : 'https://prooftask.com')(String(plan?.origin ?? '').trim().replace(/\/+$/, ''));
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // humanUrl is absolute since API 2026-12-05 and was a path before; accept both, but only on the configured ProofTask address.
  const link = url => typeof url !== 'string' ? '' : url.startsWith('/') && !url.startsWith('//') ? origin + url : url.startsWith(origin + '/') ? url : '';
  const page = o => ({ ...o, html: '<h2>' + esc(o.title) + '</h2><p>' + o.message + '</p>' + (o.url ? '<p><a href="' + esc(o.url) + '" target="_blank">' + esc(o.url) + '</a></p>' : '') });
  if (!plan?.ready) return page(plan?.outcome || { status: 'UNKNOWN', title: 'Nothing was sent', message: 'The project could not be read.', url: '', sent: false });
  if (!reviewed?.prepared) return page(reviewed?.outcome || { status: 'UNKNOWN', title: 'Nothing was sent', message: 'The delivery was not prepared.', url: plan.projectUrl, sent: false });
  if (decision !== reviewed.confirmPhrase || !submit) return page({ status: 'NOT_SENT', title: 'Nothing was sent',
    message: 'You chose not to send. The saved job ' + esc(reviewed.jobId) + ' stays unsent. Run the form again when the delivery is ready.', url: plan.projectUrl, sent: false });
  const view = readback?.statusCode === 200 ? readback.body : null, t = view?.project;
  const landed = !!t && t.taskId === plan.projectId && t.submission?.requestId === reviewed.requestId;
  if (landed) {
    const next = view.nextAction || {};
    const url = next.responsibleParty === 'BUYER' && link(next.humanUrl) || link(view.humanUrl) || plan.projectUrl;
    return page({ status: 'SENT', title: 'Sent to ' + plan.clientName + ' for sign-off', sent: true, url, jobId: reviewed.jobId, submissionId: t.submission.id,
      message: 'ProofTask recorded this delivery' + (submit.statusCode === 200 ? '' : ' (confirmed by reading the project back after an uncertain response)') + '. The client reviews it at the link below, signed in with their own account. '
        + 'Sending is not acceptance: only the client\'s explicit decision counts.' });
  }
  const body = submit.body;
  // A definite refusal means this saved job will not be sent; the next run saves the delivery afresh under a new identity.
  const refused = !!view && typeof submit.statusCode === 'number' && submit.statusCode >= 400 && submit.statusCode < 500;
  const blocked = (Array.isArray(view?.blockedActions) ? view.blockedActions : []).find(b => b?.action === 'SUBMIT_MATERIALS' && b.nextAction === 'WAIT_FOR_HUMAN');
  if (body?.nextAction === 'WAIT_FOR_HUMAN' || blocked || view?.automation?.mode === 'HUMAN') return page({ status: 'WAIT_FOR_HUMAN', title: 'A person must act first', sent: false, retireIdentity: refused,
    url: link(body?.humanUrl) || link(blocked?.humanUrl) || plan.projectUrl,
    message: esc(body?.requiredHumanAction || blocked?.requiredHumanAction || (body?.error === 'AGENT_PAUSED' || view?.automation?.mode === 'HUMAN' ? 'Automation is paused for this project. A person reviews it and resumes automation in ProofTask.' : 'ProofTask needs a person to complete a step (' + (body?.error || 'human step') + ').'))
      + ' Nothing was sent. Run the form again after that step is done; this flow does not retry on its own.' });
  if (view) return page({ status: 'NOT_SENT', title: 'Not sent', sent: false, url: plan.projectUrl, retireIdentity: refused,
    message: 'The project does not show this delivery' + (body?.error ? ' (' + esc(body.error) + ')' : '') + '. Nothing reached the client. '
      + (refused ? 'ProofTask refused this saved job. Run the form again: the delivery is saved afresh.' : 'Run the form again with the same files: the saved request is reused, so no second job is created.') });
  return page({ status: 'UNKNOWN', title: 'Not confirmed', sent: false, url: plan.projectUrl,
    message: 'The project could not be read back, so it is unknown whether the delivery reached the client. Do not assume it was sent. Run the form again: it reads the project first and will not send a second copy.' });
}

/** One notice per project from a saved-jobs read and a project read. A failed read is UNKNOWN, never acceptance. */
export function decisionNotice(projectId, jobsResponse, projectResponse, baseUrl) {
  const origin = (b => /^https:\/\/[^\s/?#@]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(b) ? b : 'https://prooftask.com')(String(baseUrl ?? '').trim().replace(/\/+$/, ''));
  // humanUrl is absolute since API 2026-12-05 and was a path before; accept both, but only on the configured ProofTask address.
  const link = url => typeof url !== 'string' ? '' : url.startsWith('/') && !url.startsWith('//') ? origin + url : url.startsWith(origin + '/') ? url : '';
  const base = { projectId: /^delivery_[a-f0-9-]{36}$/.test(projectId || '') ? projectId : null, accepted: false, paymentVerified: false, recordVerified: false };
  const unknown = why => ({ ...base, status: 'UNKNOWN', notify: true, key: (base.projectId || 'workspace') + ':UNKNOWN', url: '', jobId: null, submissionId: null, subject: 'ProofTask: status unknown',
    text: 'ProofTask status UNKNOWN' + (base.projectId ? ' for ' + base.projectId : '') + '.\n' + why + '\nThis is not acceptance. Check the Header Auth credential and its expiry, then open ' + origin + '/agents.' });
  const jobs = jobsResponse?.body;
  if (!base.projectId || jobsResponse?.statusCode !== 200 || !Array.isArray(jobs)) return unknown('The saved deliveries could not be read (' + (jobs?.error || jobsResponse?.statusCode || 'no response') + ').');
  const applied = jobs.filter(j => j?.submitted === true && j.appliesToSavedSubmission === true);
  if (!applied.length) return { ...base, status: 'NO_CURRENT_DELIVERY', notify: false, key: projectId + ':NONE', url: '', jobId: null, submissionId: null, subject: '', text: '' };
  const job = applied[0], current = job.current, next = job.continuation;
  if (applied.length !== 1 || !/^job_[a-f0-9]{64}$/.test(job.id || '') || current?.projectId !== projectId || typeof current.state !== 'string' || !current.submissionId
    || next?.schema !== 'prooftask.automation-continuation/v1' || typeof next.nextAction !== 'string') return unknown('The saved delivery did not match this project or the supported contract.');
  const decision = job.decisionForSavedSubmission ?? null;
  const accepted = decision === 'ACCEPT' && current.state === 'BUYER_CONFIRMED' && next.acceptedForSavedSubmission === true && next.nextAction === 'RECORD_ACCEPTANCE';
  if ((next.acceptedForSavedSubmission === true || next.nextAction === 'RECORD_ACCEPTANCE') && !accepted) return unknown('The acceptance facts for the saved delivery conflict. Open the project before relying on any status.');
  const status = accepted ? 'ACCEPTED'
    : next.nextAction === 'PREPARE_CORRECTION' && decision === 'REQUEST_CHANGES' ? 'CHANGES_REQUESTED'
    : next.nextAction === 'PREPARE_CORRECTION' && decision === 'REQUEST_EVIDENCE' ? 'EVIDENCE_REQUESTED'
    : next.nextAction === 'RECORD_REJECTION' && decision === 'REJECT' ? 'REJECTED'
    : next.nextAction === 'WAIT_FOR_BUYER' && decision === null ? 'WAITING_FOR_CLIENT'
    : next.nextAction === 'WAIT_FOR_HUMAN' ? 'WAIT_FOR_HUMAN'
    : next.nextAction === 'REVIEW_CURRENT_PROJECT' ? 'REVIEW_NEEDED' : null;
  if (!status) return unknown('The saved delivery returned an unsupported next step (' + next.nextAction + ').');
  const view = projectResponse?.statusCode === 200 ? projectResponse.body : null, t = view?.project?.taskId === projectId ? view.project : null;
  const title = t?.agreement?.title ? '"' + t.agreement.title + '"' : projectId, client = t?.agreement?.buyer?.legalName || 'The client';
  const review = t?.review?.id === current.reviewId && t.review.payload?.submissionId === current.submissionId && t.review.payload.action === decision ? t.review.payload : null;
  const names = new Map((t?.agreement?.criteria || []).map(c => [c.id, c.title]));
  const lines = review ? (review.criteria || []).filter(c => status === 'ACCEPTED' || c.verdict !== 'MET')
    .map(c => '• ' + (names.get(c.criterionId) || c.criterionId) + ': ' + String(c.verdict).replace(/_/g, ' ').toLowerCase() + (c.note ? ' — ' + c.note : '')) : [];
  const url = link(current.humanUrl) || link(view?.humanUrl) || origin + '/';
  const headline = { ACCEPTED: client + ' accepted the delivery for ' + title + '.', CHANGES_REQUESTED: client + ' asked for changes on ' + title + '.', EVIDENCE_REQUESTED: client + ' asked for more evidence on ' + title + '.',
    REJECTED: client + ' rejected the delivery for ' + title + '.', WAITING_FOR_CLIENT: 'The delivery for ' + title + ' is waiting for the client.', WAIT_FOR_HUMAN: 'A person must act on ' + title + '.',
    REVIEW_NEEDED: 'The project ' + title + ' needs your review (state ' + current.state + ').' }[status];
  const follow = { ACCEPTED: 'This decision applies to exactly this delivery. Acceptance is not payment, and the signed record is issued separately.',
    CHANGES_REQUESTED: 'Fix what the client named, then run the sign-off form again for the same project: the revision is tied to this request.',
    EVIDENCE_REQUESTED: 'Add the evidence the client named, then run the sign-off form again for the same project: the revision is tied to this request.',
    REJECTED: 'The client recorded a rejection. Open the project; do not treat this as completed work.', WAITING_FOR_CLIENT: 'No decision yet.',
    WAIT_FOR_HUMAN: 'Open the link and complete the step in ProofTask. Automation does not retry it.', REVIEW_NEEDED: 'Open the project before relying on any earlier decision.' }[status];
  const text = ['ProofTask: ' + headline, 'Decision: ' + (decision || 'none yet') + ' — for the delivery sent as job …' + job.id.slice(-8) + ' (submission ' + current.submissionId + ').',
    ...(review ? ['Client\'s comment: ' + review.reason, ...lines] : decision ? ['The client\'s comments could not be read; open the project.'] : []), 'Project: ' + url, follow].join('\n');
  return { ...base, status, accepted, notify: status !== 'WAITING_FOR_CLIENT', key: [projectId, job.id, status, current.reviewId || ''].join(':'), url, jobId: job.id, requestId: job.requestId || null,
    submissionId: current.submissionId, reviewId: current.reviewId || null, decision, state: current.state, observedAt: current.observedAt || null, subject: 'ProofTask: ' + headline, text };
}

/** Keep the last notice per project so a repeated event or the next scheduled read does not notify twice. */
export function newNotices(notices, memory) {
  const last = memory.last && typeof memory.last === 'object' ? memory.last : (memory.last = {});
  const fresh = [];
  for (const notice of notices) {
    const id = notice.projectId || 'workspace';
    if (last[id] === notice.key) continue;
    last[id] = notice.key;
    if (notice.notify) fresh.push(notice);
  }
  const ids = Object.keys(last);
  if (ids.length > 500) for (const id of ids.slice(0, ids.length - 500)) delete last[id];
  return fresh;
}
