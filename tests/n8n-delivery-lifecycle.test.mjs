import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deliveryLifecycleWorkflow, validateConfiguration, selectReviewedJob, LOCALES } from '../scripts/build-n8n-delivery-lifecycle.mjs';
const config = { operation: 'submit', spreadsheetId: 'sheet-with-a-long-identifier', sheetId: '0', reviewedTaskId: 'task-1', reviewedJobId: 'job_' + 'a'.repeat(64), reviewedRequestId: '11111111-1111-4111-8111-111111111111', submitConfirmed: true, baseUrl: 'https://prooftask.com' };
const row = { task_id: config.reviewedTaskId, job_id: config.reviewedJobId, request_id: config.reviewedRequestId, project_id: 'delivery_test' };
row.request_json = JSON.stringify({ requestId: row.request_id, projectId: row.project_id, workflowReference: 'sheet:' + row.task_id });

test('submit requires explicit operator approval; queue fields cannot provide it', () => {
  assert.deepEqual(validateConfiguration(config), config);
  for (const change of [{ operation: 'automatic' }, { submitConfirmed: false }, { reviewedJobId: '' }, { reviewedRequestId: '' }, { reviewedTaskId: '' }, { baseUrl: '' }, { baseUrl: 'http://prooftask.com' }, { baseUrl: 'https://prooftask.com/api' }]) assert.throws(() => validateConfiguration({ ...config, ...change }));
  assert.throws(() => selectReviewedJob([{ json: { ...row, confirmed: true } }], { ...config, submitConfirmed: false }));
  assert.throws(() => selectReviewedJob([{ json: row }], { ...config, operation: 'prepare' }));
});
test('changed, missing, duplicate or mismatched saved identity blocks submission', () => {
  assert.equal(selectReviewedJob([{ json: row }], config)[0].json.id, row.job_id);
  for (const change of [{ job_id: 'job_' + 'b'.repeat(64) }, { request_id: 'other' }, { task_id: 'other' }, { project_id: 'other' }, { request_json: '{}' }, { request_json: 'broken' }]) assert.throws(() => selectReviewedJob([{ json: { ...row, ...change } }], config));
  assert.throws(() => selectReviewedJob([], config));
  assert.throws(() => selectReviewedJob(Array.from({length:201}, (_, i) => ({json:{...row, task_id:'task-' + i}})), config), /200/);
  assert.throws(() => selectReviewedJob([{ json: row }, { json: row }], config));
});
test('single manual entry routes exclusively and submits before fresh queue sync', () => {
  const flow = deliveryLifecycleWorkflow();
  assert.deepEqual(JSON.parse(readFileSync(new URL('../n8n/delivery-lifecycle.json', import.meta.url))), flow);
  assert.equal(flow.nodes.filter(n => n.type.endsWith('.manualTrigger')).length, 1);
  assert.equal(new Set(flow.nodes.map(n => n.name)).size, flow.nodes.length);
  const configuration = flow.nodes.find(n => n.name === 'Configuration');
  assert.equal(configuration.type, 'n8n-nodes-base.set');
  const values = Object.fromEntries(configuration.parameters.assignments.assignments.map(a => [a.name, a.value]));
  assert.equal(values.submitConfirmed, false); assert.equal(values.operation, 'demo');
  assert.equal(flow.connections['Prepare deliveries'].main[0][0].node, 'Prepare · Read delivery queue');
  assert.equal(flow.connections['Prepare deliveries'].main[1][0].node, 'Submit reviewed job');
  assert.equal(flow.connections['Submit reviewed job'].main[0][0].node, 'Read queue for explicit submission');
  assert.equal(flow.connections['Submit reviewed job'].main[1][0].node, 'Sync · Read saved delivery queue');
  assert.equal(flow.connections['Submit saved job'].main[0][0].node, 'Sync · Read saved delivery queue');
  const submit = flow.nodes.find(n => n.name === 'Submit saved job');
  assert.equal(submit.onError, undefined); assert.equal(submit.parameters.options.response.response.neverError, false);
  const names = new Set(flow.nodes.map(n => n.name));
  for (const node of flow.nodes) {
    if (node.type.endsWith('.code')) new Function(node.parameters.jsCode);
    for (const match of JSON.stringify(node.parameters).matchAll(/\$\('([^']+)'\)/g)) assert.ok(names.has(match[1]), 'Unknown paired-item reference: ' + match[1]);
    assert.equal(node.credentials, undefined);
  }
  // Exercise namespaced embedded approval code, rather than only its source function.
  const code = flow.nodes.find(n => n.name === 'Bind explicit approval to saved task').parameters.jsCode;
  assert.equal(new Function('$input', '$', code)({ all: () => [{ json: row }] }, () => ({ first: () => ({ json: config }) }))[0].json.id, row.job_id);
});

test('only an explicitly enabled manual sync can request a signed export', () => {
  const flow = deliveryLifecycleWorkflow();
  const get = name => flow.nodes.find(node => node.name === name);
  assert.equal(get('Configuration').parameters.assignments.assignments.find(a => a.name === 'exportSignedRecord').value, false);
  const expression = get('Export this accepted revision').parameters.conditions.conditions[0].leftValue.slice(3, -2);
  const evaluate = new Function('$', 'return ' + expression);
  for (const setting of [undefined, false, 'true', true]) for (const op of ['prepare', 'submit', 'sync']) {
    for (const status of ['NO', 'UNKNOWN', 'YES']) {
      const values = name => name === 'Configuration' ? { first: () => ({json:{operation:op,exportSignedRecord:setting}}) } : {item:{json:{review_accepted:status}}};
      assert.equal(evaluate(values), setting === true && op === 'sync' && status === 'YES');
    }
  }
  assert.equal(flow.connections['Export this accepted revision'].main[1][0].node,'Sync · One saved job at a time');
});

test('export preserves issued response bytes and refuses unissued, stale or unrelated results', async () => {
  const { assessSignedExport } = await import('../scripts/n8n-signed-export.mjs');
  const selection={projectId:'delivery-test',agreementDigest:'a'.repeat(64),headEventHash:'sha256:'+'b'.repeat(64),jobId:'job_test',reviewId:'review-1',nonce:'test-nonce'};
  const file={schema:'prooftask.result-review/v1',record:{files:[{path:'record.sd-jwt'}]},status:{signature:{value:'signed'},
    body:{state:'BUYER_CONFIRMED',taskId:selection.projectId,agreementDigest:selection.agreementDigest,headEventHash:selection.headEventHash,nonce:selection.nonce},
    record:{body:{resultRecord:{state:'ISSUED',confirmationId:selection.reviewId}}}}};
  const response={statusCode:200,body:JSON.stringify(file,null,2)+'\n'};
  assert.equal(assessSignedExport(response,selection).content,response.body);
  for(const key of ['projectId','nonce','reviewId','agreementDigest','headEventHash']){
    const result=assessSignedExport(response,{...selection,[key]:'changed'});
    assert.equal(result.exportState,'INVALID_RESPONSE');assert.equal(result.content,undefined);
  }
  for(const bad of [{statusCode:403},{statusCode:409},{error:'timeout'},{statusCode:200,body:'{}'}]) {
    assert.equal(assessSignedExport(bad,selection).content,undefined);
  }
  file.status.record.body.resultRecord={state:'NOT_ISSUED'};
  assert.equal(assessSignedExport({statusCode:200,body:JSON.stringify(file)},selection).exportState,'NOT_ISSUED');
});

test('locale is one Configuration value (default en) that only the reminder reads', () => {
  for (const locale of LOCALES) assert.equal(validateConfiguration({ ...config, locale }).locale, locale);
  assert.equal(validateConfiguration({ ...config, locale: '' }).locale, '');
  for (const locale of ['fr', 'zh', 'EN']) assert.throws(() => validateConfiguration({ ...config, locale }), /Set locale/);
  const flow = deliveryLifecycleWorkflow(), get = name => flow.nodes.find(n => n.name === name);
  assert.equal(get('Configuration').parameters.assignments.assignments.find(a => a.name === 'locale').value, 'en');
  // The embedded validation runs on its own in the Code node, without module scope.
  const validate = get('Validate configuration').parameters.jsCode;
  assert.throws(() => new Function('$input', validate)({ first: () => ({ json: { ...config, locale: 'fr' } }) }), /Set locale/);
  assert.equal(new Function('$input', validate)({ first: () => ({ json: { ...config, locale: 'ar' } }) })[0].json.locale, 'ar');
  const reminder = get('Prepare · Build owner reminder').parameters.jsCode;
  const out = new Function('$input', '$', reminder)({ first: () => ({ json: { task_id: 'task-1', job_id: 'job_' + 'a'.repeat(64), human_url: '' } }) }, () => ({ first: () => ({ json: { spreadsheetId: 's', sheetId: '0', locale: 'ja' } }) }));
  assert.match(out[0].json.text, /^担当者のレビュー待ちの納品：task-1\n/);
});

test('demo and read-only audit isolate material, retry identity, duplicates and prior notifications',()=>{
 const f=deliveryLifecycleWorkflow(), get=name=>f.nodes.find(n=>n.name===name);
 const rows=new Function(get('Load three fictional deliveries').parameters.jsCode)();
 const audit=items=>new Function('$input',get('Show fixes before sending').parameters.jsCode)({all:()=>items}).map(i=>i.json);
 const results=audit(rows);
 assert.deepEqual(results.map(r=>r.result),['FORMAT_OK','FIX_INPUT','RECONCILE']);
 assert.ok(!JSON.stringify(results).includes('https://'));
 assert.deepEqual(audit([rows[0],rows[0],rows[1]]).map(r=>r.queueIdentity),Array(3).fill('FIX_IDS_FIRST'));
 assert.equal(audit([rows[0],rows[0]])[0].result,'DUPLICATE');
 assert.equal(audit([{json:{task_id:' =1'}}])[0].result,'FIX_ID');
 assert.equal(audit([{json:{...rows[0].json,notified_job_id:'old'}}])[0].result,'RECONCILE');
 assert.throws(()=>audit(Array(201).fill(rows[0])));
 assert.equal(get('Read queue without changing it').parameters.operation,'read');
 assert.equal(f.connections['Show fixes before sending'].main[0][0].node, 'Prioritize fixes by owner');
 assert.equal(f.connections['Try three examples'].main[0][0].node,'Load three fictional deliveries');
 assert.equal(f.connections['Check the sheet only'].main[0][0].node,'Read queue without changing it');
 assert.equal(f.connections['Check the sheet only'].main[1][0].node,'Prepare deliveries');
});

test('handover files separate recovery, missing evidence and human review in priority order', () => {
  const flow = deliveryLifecycleWorkflow();
  const node = name => flow.nodes.find(n => n.name === name);
  const execute = (name, rows) => new Function('$input', node(name).parameters.jsCode)({all: () => rows});
  const plan = rows => execute('Prioritize fixes by owner', execute('Show fixes before sending', rows));
  const rows = execute('Load three fictional deliveries');
  const files = plan(rows);
  assert.deepEqual(files.map(({json, pairedItem}) => [json.list, json.owner, pairedItem.item]), [
    ['Follow-up','Operations',2], ['Follow-up','Delivery author',1], ['Review','Reviewer',0],
  ]);
  assert.ok(!/https:|request_json":|materials_json":|11111111-/.test(JSON.stringify(files)));
  const blocked = plan([...rows, rows[1]]);
  assert.ok(blocked.every(r => r.json.list === 'Follow-up'));
  assert.equal(blocked[0].json.result, 'DUPLICATE');
  assert.match(blocked.at(-1).json.nextStep, /Hold this row/);
  const selected = plan([{json:{...rows[0].json, task_id:'-123', ready_for_review:'YES'}}])[0].json;
  assert.equal(selected.task, 'Task -123');
  assert.match(selected.nextStep, /Already marked YES/);
  assert.deepEqual(plan([]), []);
  const outputs = flow.connections['Needs follow-up'].main;
  assert.deepEqual(outputs.map(([edge]) => node(edge.node).parameters.options.fileName),
    ['delivery-follow-up.csv','delivery-review.csv']);
  for (const [edge] of outputs) {
    assert.equal(node(edge.node).parameters.operation, 'csv');
    assert.equal(flow.connections[edge.node], undefined);
  }
});
