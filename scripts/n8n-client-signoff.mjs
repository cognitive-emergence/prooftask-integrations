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
      message: 'ProofTask recorded this delivery' + (submit.statusCode === 200 ? '' : ' (confirmed by reading the project back after an uncertain response)') + '. The client reviews it in ProofTask, signed in with their own account. The link below opens this project for you. '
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

/** One notice per project from a saved-jobs read and a project read. A failed read is UNKNOWN, never acceptance.
 * locale (en, zh-CN, ja, ko, ar, es, pt-BR; anything else is en) sets only the language of subject and text: status, key and IDs are the same in every language. */
export function decisionNotice(projectId, jobsResponse, projectResponse, baseUrl, locale) {
  const origin = (b => /^https:\/\/[^\s/?#@]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(b) ? b : 'https://prooftask.com')(String(baseUrl ?? '').trim().replace(/\/+$/, ''));
  // humanUrl is absolute since API 2026-12-05 and was a path before; accept both, but only on the configured ProofTask address.
  const link = url => typeof url !== 'string' ? '' : url.startsWith('/') && !url.startsWith('//') ? origin + url : url.startsWith(origin + '/') ? url : '';
  const T = {
    en: { q: ['"', '"'], client: 'The client', unknownSubject: 'ProofTask: status unknown', unknownHead: 'ProofTask status UNKNOWN for {id}.', unknownHeadAny: 'ProofTask status UNKNOWN.',
      unknownTail: 'This is not acceptance. Check the Header Auth credential and its expiry, then open {url}.', whyJobs: 'The saved deliveries could not be read ({detail}).', noResponse: 'no response',
      whyMatch: 'The saved delivery did not match this project or the supported contract.', whyConflict: 'The acceptance facts for the saved delivery conflict. Open the project before relying on any status.',
      whyStep: 'The saved delivery returned an unsupported next step ({step}).',
      head: { ACCEPTED: '{client} accepted the delivery for {title}.', CHANGES_REQUESTED: '{client} asked for changes on {title}.', EVIDENCE_REQUESTED: '{client} asked for more evidence on {title}.',
        REJECTED: '{client} rejected the delivery for {title}.', WAITING_FOR_CLIENT: 'The delivery for {title} is waiting for the client.', WAIT_FOR_HUMAN: 'A person must act on {title}.',
        TERMINATED: 'Agreement ended (terminated) for {title}.', REVIEW_NEEDED: 'The project {title} needs your review (state {state}).' },
      follow: { ACCEPTED: 'This decision applies to exactly this delivery. Acceptance is not payment, and the signed record is issued separately.',
        CHANGES_REQUESTED: 'Fix what the client named, then run the sign-off form again for the same project: the revision is tied to this request.',
        EVIDENCE_REQUESTED: 'Add the evidence the client named, then run the sign-off form again for the same project: the revision is tied to this request.',
        REJECTED: 'The client recorded a rejection. Open the project; do not treat this as completed work.', WAITING_FOR_CLIENT: 'No decision yet.',
        WAIT_FOR_HUMAN: 'Open the link and complete the step in ProofTask. Automation does not retry it.',
        TERMINATED: 'Termination is not acceptance. No further delivery can be sent under this agreement; open the project for the recorded history.',
        REVIEW_NEEDED: 'Open the project before relying on any earlier decision.' },
      basis: { MUTUAL: 'Both parties agreed to end the agreement.', UNANSWERED: 'A termination request was not answered within 14 days, and the requesting party recorded that.' },
      decisionLine: 'Decision: {decision} — for the delivery sent as job …{job} (submission {submission}).', noDecision: 'none yet', lastDelivery: 'The last delivery, sent as job …{job} (submission {submission}), has no recorded decision.',
      decisions: { ACCEPT: 'ACCEPT', REQUEST_CHANGES: 'REQUEST_CHANGES', REQUEST_EVIDENCE: 'REQUEST_EVIDENCE', REJECT: 'REJECT' },
      noDelivery: 'No delivery was sent for this agreement as a saved job.', comment: 'Client\'s comment: {comment}', noComments: 'The client\'s comments could not be read; open the project.',
      verdicts: { MET: 'met', MET_WITH_ISSUES: 'met with issues', NEEDS_CHANGES: 'needs changes', NOT_MET: 'not met', UNDETERMINED: 'undetermined' }, project: 'Project: {url}',
      record: { ISSUED: 'Result record: issued ({outcome}).', WAITING_COVERAGE: 'Result record: issuance pending, waiting for a credit. A person with billing access completes that step in ProofTask; the record is then issued.',
        PENDING: 'Result record: issuance pending. Open the project to see what it waits for.', NOT_READY: 'Result record: not issued yet.', UNREAD: 'Result record: the status could not be read; open the project.' },
      outcomes: { ACCEPTED: 'accepted', REJECTED: 'rejected', TERMINATED: 'terminated' } },
    'zh-CN': { q: ['“', '”'], client: '买方', unknownSubject: 'ProofTask：状态未知', unknownHead: 'ProofTask 状态未知（UNKNOWN）：{id}。', unknownHeadAny: 'ProofTask 状态未知（UNKNOWN）。',
      unknownTail: '这不表示已验收。请检查 Header Auth 凭据及其有效期，然后打开 {url}。', whyJobs: '无法读取已保存的交付（{detail}）。', noResponse: '无响应',
      whyMatch: '已保存的交付与此项目或受支持的接口约定不符。', whyConflict: '已保存交付的验收信息相互矛盾。在依据任何状态之前，请先打开项目。',
      whyStep: '已保存的交付返回了不受支持的下一步（{step}）。',
      head: { ACCEPTED: '{client}已验收{title}的交付。', CHANGES_REQUESTED: '{client}要求修改{title}。', EVIDENCE_REQUESTED: '{client}要求为{title}补充证据。',
        REJECTED: '{client}拒绝了{title}的交付。', WAITING_FOR_CLIENT: '{title}的交付正在等待买方决定。', WAIT_FOR_HUMAN: '{title}需要有人处理。',
        TERMINATED: '{title}的约定已终止。', REVIEW_NEEDED: '项目{title}需要你查看（状态 {state}）。' },
      follow: { ACCEPTED: '此决定只适用于这次交付。验收不等于付款，结果记录另行签发。',
        CHANGES_REQUESTED: '按买方指出的问题修改后，对同一项目再次运行签收表单：修订会与这次请求关联。',
        EVIDENCE_REQUESTED: '补充买方要求的证据后，对同一项目再次运行签收表单：修订会与这次请求关联。',
        REJECTED: '买方记录了拒绝。请打开项目；不要把它当作已完成的工作。', WAITING_FOR_CLIENT: '尚无决定。',
        WAIT_FOR_HUMAN: '打开链接，在 ProofTask 中完成该步骤。自动化不会重试。',
        TERMINATED: '终止不等于验收。此约定下不能再发送交付；打开项目可查看记录的历史。',
        REVIEW_NEEDED: '在依据任何先前的决定之前，请先打开项目。' },
      basis: { MUTUAL: '双方已同意终止约定。', UNANSWERED: '终止请求 14 天未获回复，发起方已记录这一情况。' },
      decisionLine: '决定：{decision}，针对作为作业 …{job} 发送的交付（提交 {submission}）。', noDecision: '尚无', lastDelivery: '最后一次交付（作业 …{job}，提交 {submission}）没有记录的决定。',
      decisions: { ACCEPT: '验收', REQUEST_CHANGES: '要求修改', REQUEST_EVIDENCE: '要求补充证据', REJECT: '拒绝' },
      noDelivery: '此约定没有以已保存作业的方式发送过交付。', comment: '买方意见：{comment}', noComments: '无法读取买方意见；请打开项目。',
      verdicts: { MET: '达标', MET_WITH_ISSUES: '达标（有已知问题）', NEEDS_CHANGES: '需要修正', NOT_MET: '未达标', UNDETERMINED: '尚无法判断' }, project: '项目：{url}',
      record: { ISSUED: '结果记录：已签发（{outcome}）。', WAITING_COVERAGE: '结果记录：待签发，正在等待额度。有账单权限的人在 ProofTask 中完成这一步后，记录即签发。',
        PENDING: '结果记录：待签发。打开项目查看它在等待什么。', NOT_READY: '结果记录：尚未签发。', UNREAD: '结果记录：无法读取状态；请打开项目。' },
      outcomes: { ACCEPTED: '已验收', REJECTED: '已拒绝', TERMINATED: '已终止' } },
    ja: { q: ['「', '」'], client: '買い手', unknownSubject: 'ProofTask：ステータス不明', unknownHead: 'ProofTask のステータスは不明（UNKNOWN）です：{id}。', unknownHeadAny: 'ProofTask のステータスは不明（UNKNOWN）です。',
      unknownTail: 'これは検収ではありません。Header Auth の認証情報と有効期限を確認してから、{url} を開いてください。', whyJobs: '保存済みの納品を読み取れませんでした（{detail}）。', noResponse: '応答なし',
      whyMatch: '保存済みの納品がこのプロジェクトまたはサポートされている契約形式と一致しません。', whyConflict: '保存済みの納品の検収情報が矛盾しています。どのステータスにも頼る前にプロジェクトを開いてください。',
      whyStep: '保存済みの納品がサポートされていない次のステップ（{step}）を返しました。',
      head: { ACCEPTED: '{client}が{title}の納品を検収しました。', CHANGES_REQUESTED: '{client}が{title}の変更を依頼しました。', EVIDENCE_REQUESTED: '{client}が{title}の証拠の追加を依頼しました。',
        REJECTED: '{client}が{title}の納品を却下しました。', WAITING_FOR_CLIENT: '{title}の納品は買い手の判断を待っています。', WAIT_FOR_HUMAN: '{title}について人の対応が必要です。',
        TERMINATED: '{title}の合意は終了しました。', REVIEW_NEEDED: 'プロジェクト{title}を確認してください（状態 {state}）。' },
      follow: { ACCEPTED: 'この判断はこの納品だけに適用されます。検収は支払いではなく、署名済みの記録は別に発行されます。',
        CHANGES_REQUESTED: '買い手が挙げた点を修正し、同じプロジェクトでサインオフフォームをもう一度実行してください。改訂はこの依頼に結び付けられます。',
        EVIDENCE_REQUESTED: '買い手が求めた証拠を追加し、同じプロジェクトでサインオフフォームをもう一度実行してください。改訂はこの依頼に結び付けられます。',
        REJECTED: '買い手は却下を記録しました。プロジェクトを開いてください。完了した作業として扱わないでください。', WAITING_FOR_CLIENT: 'まだ判断はありません。',
        WAIT_FOR_HUMAN: 'リンクを開き、ProofTask でそのステップを完了してください。自動化は再試行しません。',
        TERMINATED: '終了は検収ではありません。この合意ではこれ以上納品を送れません。記録された履歴はプロジェクトで確認できます。',
        REVIEW_NEEDED: '以前の判断に頼る前にプロジェクトを開いてください。' },
      basis: { MUTUAL: '両当事者が合意の終了に同意しました。', UNANSWERED: '終了の申し入れに14日間回答がなく、申し入れた当事者がそれを記録しました。' },
      decisionLine: '判断：{decision}（ジョブ …{job} として送った納品、提出 {submission}）。', noDecision: 'まだありません', lastDelivery: '最後の納品（ジョブ …{job}、提出 {submission}）には記録された判断がありません。',
      decisions: { ACCEPT: '検収', REQUEST_CHANGES: '変更を依頼', REQUEST_EVIDENCE: '証拠の追加を依頼', REJECT: '却下' },
      noDelivery: 'この合意では保存済みジョブとして送った納品はありません。', comment: '買い手のコメント：{comment}', noComments: '買い手のコメントを読み取れませんでした。プロジェクトを開いてください。',
      verdicts: { MET: '達成', MET_WITH_ISSUES: '達成（既知の問題あり）', NEEDS_CHANGES: '修正が必要', NOT_MET: '未達成', UNDETERMINED: 'まだ判断できない' }, project: 'プロジェクト：{url}',
      record: { ISSUED: '結果記録：発行済み（{outcome}）。', WAITING_COVERAGE: '結果記録：発行待ち（クレジット待ち）。請求の権限を持つ人が ProofTask でその手順を完了すると、記録が発行されます。',
        PENDING: '結果記録：発行待ち。何を待っているかはプロジェクトで確認してください。', NOT_READY: '結果記録：まだ発行されていません。', UNREAD: '結果記録：ステータスを読み取れませんでした。プロジェクトを開いてください。' },
      outcomes: { ACCEPTED: '検収済み', REJECTED: '却下済み', TERMINATED: '終了' } },
    ko: { q: ['“', '”'], client: '구매자', unknownSubject: 'ProofTask: 상태 알 수 없음', unknownHead: 'ProofTask 상태를 알 수 없음(UNKNOWN): {id}.', unknownHeadAny: 'ProofTask 상태를 알 수 없음(UNKNOWN).',
      unknownTail: '이는 검수가 아닙니다. Header Auth 자격 증명과 만료 시점을 확인한 뒤 {url}을(를) 여세요.', whyJobs: '저장된 납품을 읽을 수 없습니다({detail}).', noResponse: '응답 없음',
      whyMatch: '저장된 납품이 이 프로젝트 또는 지원되는 계약 형식과 일치하지 않습니다.', whyConflict: '저장된 납품의 검수 정보가 서로 맞지 않습니다. 어떤 상태든 믿기 전에 프로젝트를 여세요.',
      whyStep: '저장된 납품이 지원되지 않는 다음 단계({step})를 반환했습니다.',
      head: { ACCEPTED: '{client}이(가) {title} 납품을 검수했습니다.', CHANGES_REQUESTED: '{client}이(가) {title}의 변경을 요청했습니다.', EVIDENCE_REQUESTED: '{client}이(가) {title}에 대한 추가 증거를 요청했습니다.',
        REJECTED: '{client}이(가) {title} 납품을 거절했습니다.', WAITING_FOR_CLIENT: '{title} 납품이 구매자의 결정을 기다리고 있습니다.', WAIT_FOR_HUMAN: '{title}에 사람의 조치가 필요합니다.',
        TERMINATED: '{title} 합의가 종료되었습니다.', REVIEW_NEEDED: '프로젝트 {title}을(를) 확인해야 합니다(상태 {state}).' },
      follow: { ACCEPTED: '이 결정은 정확히 이 납품에만 적용됩니다. 검수는 결제가 아니며, 서명된 기록은 별도로 발급됩니다.',
        CHANGES_REQUESTED: '구매자가 지적한 부분을 수정한 뒤 같은 프로젝트로 승인 요청 양식을 다시 실행하세요. 수정본은 이 요청에 연결됩니다.',
        EVIDENCE_REQUESTED: '구매자가 요청한 증거를 추가한 뒤 같은 프로젝트로 승인 요청 양식을 다시 실행하세요. 수정본은 이 요청에 연결됩니다.',
        REJECTED: '구매자가 거절을 기록했습니다. 프로젝트를 여세요. 완료된 작업으로 취급하지 마세요.', WAITING_FOR_CLIENT: '아직 결정이 없습니다.',
        WAIT_FOR_HUMAN: '링크를 열고 ProofTask에서 해당 단계를 완료하세요. 자동화는 다시 시도하지 않습니다.',
        TERMINATED: '종료는 검수가 아닙니다. 이 합의로는 더 이상 납품을 보낼 수 없습니다. 기록된 이력은 프로젝트에서 확인하세요.',
        REVIEW_NEEDED: '이전 결정을 믿기 전에 프로젝트를 여세요.' },
      basis: { MUTUAL: '양측이 합의 종료에 동의했습니다.', UNANSWERED: '종료 요청에 14일간 응답이 없었고, 요청한 당사자가 이를 기록했습니다.' },
      decisionLine: '결정: {decision} — 작업 …{job}(으)로 보낸 납품(제출 {submission}).', noDecision: '아직 없음', lastDelivery: '마지막 납품(작업 …{job}, 제출 {submission})에는 기록된 결정이 없습니다.',
      decisions: { ACCEPT: '검수', REQUEST_CHANGES: '변경 요청', REQUEST_EVIDENCE: '증거 요청', REJECT: '거절' },
      noDelivery: '이 합의에서 저장된 작업으로 보낸 납품이 없습니다.', comment: '구매자 의견: {comment}', noComments: '구매자 의견을 읽을 수 없습니다. 프로젝트를 여세요.',
      verdicts: { MET: '충족', MET_WITH_ISSUES: '충족(알려진 문제 있음)', NEEDS_CHANGES: '수정 필요', NOT_MET: '미충족', UNDETERMINED: '아직 판단 불가' }, project: '프로젝트: {url}',
      record: { ISSUED: '결과 기록: 발급됨({outcome}).', WAITING_COVERAGE: '결과 기록: 발급 대기, 크레딧을 기다리는 중입니다. 결제 권한이 있는 사람이 ProofTask에서 그 단계를 마치면 기록이 발급됩니다.',
        PENDING: '결과 기록: 발급 대기. 무엇을 기다리는지 프로젝트에서 확인하세요.', NOT_READY: '결과 기록: 아직 발급되지 않았습니다.', UNREAD: '결과 기록: 상태를 읽을 수 없습니다. 프로젝트를 여세요.' },
      outcomes: { ACCEPTED: '검수 완료', REJECTED: '거절됨', TERMINATED: '종료됨' } },
    ar: { q: ['«', '»'], client: 'المشتري', unknownSubject: 'ProofTask: الحالة غير معروفة', unknownHead: 'حالة ProofTask غير معروفة (UNKNOWN) للمشروع {id}.', unknownHeadAny: 'حالة ProofTask غير معروفة (UNKNOWN).',
      unknownTail: 'هذا ليس قبولًا. تحقّق من بيانات اعتماد Header Auth ومن تاريخ انتهائها، ثم افتح {url}.', whyJobs: 'تعذّرت قراءة التسليمات المحفوظة ({detail}).', noResponse: 'لا استجابة',
      whyMatch: 'التسليم المحفوظ لا يطابق هذا المشروع أو صيغة الواجهة المدعومة.', whyConflict: 'معلومات القبول الخاصة بالتسليم المحفوظ متعارضة. افتح المشروع قبل الاعتماد على أي حالة.',
      whyStep: 'أعاد التسليم المحفوظ خطوة تالية غير مدعومة ({step}).',
      head: { ACCEPTED: 'قبل {client} التسليم الخاص بـ {title}.', CHANGES_REQUESTED: 'طلب {client} تغييرات على {title}.', EVIDENCE_REQUESTED: 'طلب {client} أدلة إضافية بشأن {title}.',
        REJECTED: 'رفض {client} التسليم الخاص بـ {title}.', WAITING_FOR_CLIENT: 'التسليم الخاص بـ {title} بانتظار قرار المشتري.', WAIT_FOR_HUMAN: 'يلزم أن يتخذ شخص إجراءً بشأن {title}.',
        TERMINATED: 'انتهى الاتفاق (بالإنهاء) بشأن {title}.', REVIEW_NEEDED: 'المشروع {title} يحتاج إلى مراجعتك (الحالة {state}).' },
      follow: { ACCEPTED: 'ينطبق هذا القرار على هذا التسليم تحديدًا. القبول ليس دفعًا، ويُصدر السجل الموقّع بشكل منفصل.',
        CHANGES_REQUESTED: 'أصلح ما ذكره المشتري، ثم شغّل نموذج الاعتماد مرة أخرى للمشروع نفسه: ترتبط المراجعة بهذا الطلب.',
        EVIDENCE_REQUESTED: 'أضف الأدلة التي طلبها المشتري، ثم شغّل نموذج الاعتماد مرة أخرى للمشروع نفسه: ترتبط المراجعة بهذا الطلب.',
        REJECTED: 'سجّل المشتري رفضًا. افتح المشروع؛ ولا تعامل هذا على أنه عمل مكتمل.', WAITING_FOR_CLIENT: 'لا يوجد قرار بعد.',
        WAIT_FOR_HUMAN: 'افتح الرابط وأكمل الخطوة في ProofTask. لا تعيد الأتمتة المحاولة.',
        TERMINATED: 'الإنهاء ليس قبولًا. لا يمكن إرسال تسليم آخر بموجب هذا الاتفاق؛ افتح المشروع للاطلاع على السجل التاريخي المسجّل.',
        REVIEW_NEEDED: 'افتح المشروع قبل الاعتماد على أي قرار سابق.' },
      basis: { MUTUAL: 'اتفق الطرفان على إنهاء الاتفاق.', UNANSWERED: 'لم يُرد على طلب الإنهاء خلال 14 يومًا، وسجّل الطرف الطالب ذلك.' },
      decisionLine: 'القرار: {decision} — للتسليم المرسل بوصفه المهمة …{job} (الإرسال {submission}).', noDecision: 'لا يوجد بعد', lastDelivery: 'آخر تسليم، المرسل بوصفه المهمة …{job} (الإرسال {submission})، ليس له قرار مسجّل.',
      decisions: { ACCEPT: 'قبول', REQUEST_CHANGES: 'طلب تغييرات', REQUEST_EVIDENCE: 'طلب أدلة', REJECT: 'رفض' },
      noDelivery: 'لم يُرسل أي تسليم لهذا الاتفاق بوصفه مهمة محفوظة.', comment: 'تعليق المشتري: {comment}', noComments: 'تعذّرت قراءة تعليقات المشتري؛ افتح المشروع.',
      verdicts: { MET: 'مستوفى', MET_WITH_ISSUES: 'مستوفى، مع مشكلات معروفة', NEEDS_CHANGES: 'يحتاج إلى تصحيحات', NOT_MET: 'غير مستوفى', UNDETERMINED: 'لا يمكن التحديد بعد' }, project: 'المشروع: {url}',
      record: { ISSUED: 'سجل النتيجة: صدر ({outcome}).', WAITING_COVERAGE: 'سجل النتيجة: بانتظار الإصدار، في انتظار رصيد. يُكمل شخص لديه صلاحية الفوترة هذه الخطوة في ProofTask، ثم يصدر السجل.',
        PENDING: 'سجل النتيجة: بانتظار الإصدار. افتح المشروع لمعرفة ما ينتظره.', NOT_READY: 'سجل النتيجة: لم يُصدر بعد.', UNREAD: 'سجل النتيجة: تعذّرت قراءة الحالة؛ افتح المشروع.' },
      outcomes: { ACCEPTED: 'مقبول', REJECTED: 'مرفوض', TERMINATED: 'منتهٍ' } },
    es: { q: ['«', '»'], client: 'El comprador', unknownSubject: 'ProofTask: estado desconocido', unknownHead: 'Estado de ProofTask DESCONOCIDO (UNKNOWN) para {id}.', unknownHeadAny: 'Estado de ProofTask DESCONOCIDO (UNKNOWN).',
      unknownTail: 'Esto no es una aceptación. Revise la credencial Header Auth y su vencimiento, y luego abra {url}.', whyJobs: 'No se pudieron leer las entregas guardadas ({detail}).', noResponse: 'sin respuesta',
      whyMatch: 'La entrega guardada no coincide con este proyecto ni con el contrato de API admitido.', whyConflict: 'Los datos de aceptación de la entrega guardada se contradicen. Abra el proyecto antes de confiar en cualquier estado.',
      whyStep: 'La entrega guardada devolvió un siguiente paso no admitido ({step}).',
      head: { ACCEPTED: '{client} aceptó la entrega de {title}.', CHANGES_REQUESTED: '{client} solicitó cambios en {title}.', EVIDENCE_REQUESTED: '{client} solicitó más pruebas sobre {title}.',
        REJECTED: '{client} rechazó la entrega de {title}.', WAITING_FOR_CLIENT: 'La entrega de {title} está a la espera de la decisión del comprador.', WAIT_FOR_HUMAN: 'Una persona debe actuar en {title}.',
        TERMINATED: 'El acuerdo de {title} terminó.', REVIEW_NEEDED: 'El proyecto {title} necesita su revisión (estado {state}).' },
      follow: { ACCEPTED: 'Esta decisión se aplica exactamente a esta entrega. La aceptación no es un pago, y el registro firmado se emite por separado.',
        CHANGES_REQUESTED: 'Corrija lo que indicó el comprador y vuelva a ejecutar el formulario de aprobación para el mismo proyecto: la revisión queda vinculada a esta solicitud.',
        EVIDENCE_REQUESTED: 'Agregue las pruebas que indicó el comprador y vuelva a ejecutar el formulario de aprobación para el mismo proyecto: la revisión queda vinculada a esta solicitud.',
        REJECTED: 'El comprador registró un rechazo. Abra el proyecto; no lo trate como trabajo terminado.', WAITING_FOR_CLIENT: 'Todavía no hay decisión.',
        WAIT_FOR_HUMAN: 'Abra el enlace y complete el paso en ProofTask. La automatización no lo reintenta.',
        TERMINATED: 'La terminación no es una aceptación. No se pueden enviar más entregas con este acuerdo; abra el proyecto para ver el historial registrado.',
        REVIEW_NEEDED: 'Abra el proyecto antes de confiar en cualquier decisión anterior.' },
      basis: { MUTUAL: 'Ambas partes acordaron terminar el acuerdo.', UNANSWERED: 'Una solicitud de terminación no tuvo respuesta en 14 días, y la parte solicitante lo registró.' },
      decisionLine: 'Decisión: {decision} — para la entrega enviada como trabajo …{job} (envío {submission}).', noDecision: 'ninguna todavía', lastDelivery: 'La última entrega, enviada como trabajo …{job} (envío {submission}), no tiene una decisión registrada.',
      decisions: { ACCEPT: 'aceptar', REQUEST_CHANGES: 'solicitar cambios', REQUEST_EVIDENCE: 'solicitar pruebas', REJECT: 'rechazar' },
      noDelivery: 'No se envió ninguna entrega para este acuerdo como trabajo guardado.', comment: 'Comentario del comprador: {comment}', noComments: 'No se pudieron leer los comentarios del comprador; abra el proyecto.',
      verdicts: { MET: 'cumplido', MET_WITH_ISSUES: 'cumplido, con problemas conocidos', NEEDS_CHANGES: 'requiere correcciones', NOT_MET: 'no cumplido', UNDETERMINED: 'aún no se puede determinar' }, project: 'Proyecto: {url}',
      record: { ISSUED: 'Registro de resultado: emitido ({outcome}).', WAITING_COVERAGE: 'Registro de resultado: emisión pendiente, a la espera de un crédito. Una persona con acceso a facturación completa ese paso en ProofTask y entonces se emite el registro.',
        PENDING: 'Registro de resultado: emisión pendiente. Abra el proyecto para ver qué espera.', NOT_READY: 'Registro de resultado: aún no emitido.', UNREAD: 'Registro de resultado: no se pudo leer el estado; abra el proyecto.' },
      outcomes: { ACCEPTED: 'aceptada', REJECTED: 'rechazada', TERMINATED: 'terminado' } },
    'pt-BR': { q: ['“', '”'], client: 'O comprador', unknownSubject: 'ProofTask: status desconhecido', unknownHead: 'Status do ProofTask DESCONHECIDO (UNKNOWN) para {id}.', unknownHeadAny: 'Status do ProofTask DESCONHECIDO (UNKNOWN).',
      unknownTail: 'Isto não é aceite. Verifique a credencial Header Auth e a validade dela e depois abra {url}.', whyJobs: 'Não foi possível ler as entregas salvas ({detail}).', noResponse: 'sem resposta',
      whyMatch: 'A entrega salva não corresponde a este projeto nem ao contrato de API compatível.', whyConflict: 'Os dados de aceite da entrega salva são contraditórios. Abra o projeto antes de confiar em qualquer status.',
      whyStep: 'A entrega salva retornou uma próxima etapa não compatível ({step}).',
      head: { ACCEPTED: '{client} aceitou a entrega de {title}.', CHANGES_REQUESTED: '{client} pediu alterações em {title}.', EVIDENCE_REQUESTED: '{client} pediu mais evidências sobre {title}.',
        REJECTED: '{client} rejeitou a entrega de {title}.', WAITING_FOR_CLIENT: 'A entrega de {title} aguarda a decisão do comprador.', WAIT_FOR_HUMAN: 'Uma pessoa precisa agir em {title}.',
        TERMINATED: 'O acordo de {title} foi encerrado (rescindido).', REVIEW_NEEDED: 'O projeto {title} precisa da sua revisão (estado {state}).' },
      follow: { ACCEPTED: 'Esta decisão vale exatamente para esta entrega. Aceite não é pagamento, e o registro assinado é emitido separadamente.',
        CHANGES_REQUESTED: 'Corrija o que o comprador indicou e execute de novo o formulário de aprovação para o mesmo projeto: a revisão fica vinculada a este pedido.',
        EVIDENCE_REQUESTED: 'Adicione as evidências que o comprador indicou e execute de novo o formulário de aprovação para o mesmo projeto: a revisão fica vinculada a este pedido.',
        REJECTED: 'O comprador registrou uma rejeição. Abra o projeto; não trate isto como trabalho concluído.', WAITING_FOR_CLIENT: 'Ainda não há decisão.',
        WAIT_FOR_HUMAN: 'Abra o link e conclua a etapa no ProofTask. A automação não tenta de novo.',
        TERMINATED: 'O encerramento não é aceite. Nenhuma outra entrega pode ser enviada neste acordo; abra o projeto para ver o histórico registrado.',
        REVIEW_NEEDED: 'Abra o projeto antes de confiar em qualquer decisão anterior.' },
      basis: { MUTUAL: 'As duas partes concordaram em encerrar o acordo.', UNANSWERED: 'Uma solicitação de encerramento ficou sem resposta por 14 dias, e a parte solicitante registrou isso.' },
      decisionLine: 'Decisão: {decision} — para a entrega enviada como trabalho …{job} (envio {submission}).', noDecision: 'nenhuma ainda', lastDelivery: 'A última entrega, enviada como trabalho …{job} (envio {submission}), não tem decisão registrada.',
      decisions: { ACCEPT: 'aceitar', REQUEST_CHANGES: 'pedir alterações', REQUEST_EVIDENCE: 'pedir evidências', REJECT: 'rejeitar' },
      noDelivery: 'Nenhuma entrega foi enviada para este acordo como trabalho salvo.', comment: 'Comentário do comprador: {comment}', noComments: 'Não foi possível ler os comentários do comprador; abra o projeto.',
      verdicts: { MET: 'atendido', MET_WITH_ISSUES: 'atendido, com problemas conhecidos', NEEDS_CHANGES: 'precisa de correções', NOT_MET: 'não atendido', UNDETERMINED: 'ainda não é possível determinar' }, project: 'Projeto: {url}',
      record: { ISSUED: 'Registro de resultado: emitido ({outcome}).', WAITING_COVERAGE: 'Registro de resultado: emissão pendente, aguardando um crédito. Uma pessoa com acesso ao faturamento conclui essa etapa no ProofTask e então o registro é emitido.',
        PENDING: 'Registro de resultado: emissão pendente. Abra o projeto para ver o que ele aguarda.', NOT_READY: 'Registro de resultado: ainda não emitido.', UNREAD: 'Registro de resultado: não foi possível ler o status; abra o projeto.' },
      outcomes: { ACCEPTED: 'aceito', REJECTED: 'rejeitado', TERMINATED: 'encerrado' } }
  };
  const wanted = String(locale ?? '').trim().replace(/_/g, '-').toLowerCase(), S = T[Object.keys(T).find(k => k.toLowerCase() === wanted) || 'en'];
  const fmt = (template, values = {}) => template.replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? ''));
  // Names, titles and comments come from the parties. Each sits in a first-strong isolate (U+2068 … U+2069), with any bidi
  // control of its own removed, so Arabic, Hebrew or mixed text cannot reorder the sentence around it.
  const iso = v => '⁨' + String(v ?? '').replace(/[‎‏‪-‮⁦-⁩]/g, '') + '⁩';
  const base = { projectId: /^delivery_[a-f0-9-]{36}$/.test(projectId || '') ? projectId : null, accepted: false, paymentVerified: false, recordVerified: false, locale: Object.keys(T).find(k => T[k] === S) };
  const unknown = why => ({ ...base, status: 'UNKNOWN', notify: true, key: (base.projectId || 'workspace') + ':UNKNOWN', url: '', jobId: null, submissionId: null, subject: S.unknownSubject,
    text: (base.projectId ? fmt(S.unknownHead, { id: base.projectId }) : S.unknownHeadAny) + '\n' + why + '\n' + fmt(S.unknownTail, { url: origin + '/agents' }) });
  const jobs = jobsResponse?.body;
  if (!base.projectId || jobsResponse?.statusCode !== 200 || !Array.isArray(jobs)) return unknown(fmt(S.whyJobs, { detail: jobs?.error || jobsResponse?.statusCode || S.noResponse }));
  const view = projectResponse?.statusCode === 200 ? projectResponse.body : null, t = view?.project?.taskId === projectId ? view.project : null;
  const title = t?.agreement?.title ? S.q[0] + iso(t.agreement.title) + S.q[1] : projectId, client = t?.agreement?.buyer?.legalName ? iso(t.agreement.buyer.legalName) : S.client;
  // The result record of a final outcome (acceptance, rejection, termination): read from the project, so a record.issued event or the next check reports it.
  const issuance = t && view.recordIssuance && typeof view.recordIssuance === 'object' ? view.recordIssuance : null;
  const recordState = issuance && ['ISSUED', 'PENDING', 'NOT_READY'].includes(issuance.state) ? issuance.state : null;
  const recordLine = !recordState ? S.record.UNREAD : recordState === 'ISSUED' ? fmt(S.record.ISSUED, { outcome: S.outcomes[issuance.outcome] || String(issuance.outcome || '').toLowerCase() })
    : recordState === 'PENDING' && issuance.continuation === 'WAITING_COVERAGE' ? S.record.WAITING_COVERAGE : S.record[recordState];
  const basis = t?.state === 'TERMINATED' && S.basis[issuance?.terminationBasis] || '';
  const applied = jobs.filter(j => j?.submitted === true && j.appliesToSavedSubmission === true);
  if (!applied.length) {
    // C-R3: an agreement can end by termination before anything was sent; say so instead of staying silent.
    if (t?.state !== 'TERMINATED') return { ...base, status: 'NO_CURRENT_DELIVERY', notify: false, key: projectId + ':NONE', url: '', jobId: null, submissionId: null, subject: '', text: '' };
    const url = link(view.humanUrl) || origin + '/', headline = fmt(S.head.TERMINATED, { title });
    return { ...base, status: 'TERMINATED', notify: true, key: [projectId, 'none', 'TERMINATED', '', recordState || ''].join(':'), url, jobId: null, requestId: null, submissionId: null, reviewId: null, decision: null,
      state: 'TERMINATED', recordIssuance: recordState, observedAt: null, subject: 'ProofTask: ' + headline,
      text: ['ProofTask: ' + headline, ...(basis ? [basis] : []), S.noDelivery, recordLine, fmt(S.project, { url }), S.follow.TERMINATED].join('\n') };
  }
  const job = applied[0], current = job.current, next = job.continuation;
  if (applied.length !== 1 || !/^job_[a-f0-9]{64}$/.test(job.id || '') || current?.projectId !== projectId || typeof current.state !== 'string' || !current.submissionId
    || next?.schema !== 'prooftask.automation-continuation/v1' || typeof next.nextAction !== 'string') return unknown(S.whyMatch);
  const decision = job.decisionForSavedSubmission ?? null;
  // A milestone job reports its milestone in current.state and the agreement in projectState; the project read is the freshest view.
  const terminated = current.state === 'TERMINATED' || job.projectState === 'TERMINATED' || t?.state === 'TERMINATED';
  const accepted = !terminated && decision === 'ACCEPT' && current.state === 'BUYER_CONFIRMED' && next.acceptedForSavedSubmission === true && next.nextAction === 'RECORD_ACCEPTANCE';
  if ((next.acceptedForSavedSubmission === true || next.nextAction === 'RECORD_ACCEPTANCE') && !accepted) return unknown(S.whyConflict);
  const status = terminated ? 'TERMINATED' : accepted ? 'ACCEPTED'
    : next.nextAction === 'PREPARE_CORRECTION' && decision === 'REQUEST_CHANGES' ? 'CHANGES_REQUESTED'
    : next.nextAction === 'PREPARE_CORRECTION' && decision === 'REQUEST_EVIDENCE' ? 'EVIDENCE_REQUESTED'
    : next.nextAction === 'RECORD_REJECTION' && decision === 'REJECT' ? 'REJECTED'
    : next.nextAction === 'WAIT_FOR_BUYER' && decision === null ? 'WAITING_FOR_CLIENT'
    : next.nextAction === 'WAIT_FOR_HUMAN' ? 'WAIT_FOR_HUMAN'
    : next.nextAction === 'REVIEW_CURRENT_PROJECT' ? 'REVIEW_NEEDED' : null;
  if (!status) return unknown(fmt(S.whyStep, { step: next.nextAction }));
  const final = ['ACCEPTED', 'REJECTED', 'TERMINATED'].includes(status);
  const review = t?.review?.id && t.review.id === current.reviewId && t.review.payload?.submissionId === current.submissionId && t.review.payload.action === decision ? t.review.payload : null;
  const names = new Map((t?.agreement?.criteria || []).map(c => [c.id, c.title]));
  const verdict = v => S.verdicts[v] || String(v).replace(/_/g, ' ').toLowerCase();
  const lines = review ? (review.criteria || []).filter(c => status === 'ACCEPTED' || c.verdict !== 'MET')
    .map(c => '• ' + iso(names.get(c.criterionId) || c.criterionId) + ': ' + verdict(c.verdict) + (c.note ? ' — ' + iso(c.note) : '')) : [];
  const url = link(current.humanUrl) || link(view?.humanUrl) || origin + '/';
  const headline = fmt(S.head[status], { client, title, state: current.state });
  const text = ['ProofTask: ' + headline, ...(status === 'TERMINATED' && basis ? [basis] : []),
    status === 'TERMINATED' && !decision ? fmt(S.lastDelivery, { job: job.id.slice(-8), submission: current.submissionId })
      : fmt(S.decisionLine, { decision: decision ? S.decisions[decision] || decision : S.noDecision, job: job.id.slice(-8), submission: current.submissionId }),
    ...(review ? [fmt(S.comment, { comment: iso(review.reason) }), ...lines] : decision && status !== 'TERMINATED' ? [S.noComments] : []), ...(final ? [recordLine] : []), fmt(S.project, { url }),
    // The decision line already says there is no decision yet; do not say it twice (BC-4).
    ...(status === 'WAITING_FOR_CLIENT' && !decision ? [] : [S.follow[status]])].join('\n');
  return { ...base, status, accepted, notify: status !== 'WAITING_FOR_CLIENT', key: [projectId, job.id, status, current.reviewId || '', ...(final && recordState ? [recordState] : [])].join(':'), url, jobId: job.id, requestId: job.requestId || null,
    submissionId: current.submissionId, reviewId: current.reviewId || null, decision, state: terminated ? 'TERMINATED' : current.state, recordIssuance: final ? recordState : null, observedAt: current.observedAt || null, subject: 'ProofTask: ' + headline, text };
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
