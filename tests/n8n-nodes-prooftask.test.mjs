// C-R6: n8n-nodes-prooftask in this repository is the one publishing source of the npm package. These checks run offline;
// the full request and webhook tests against a running ProofTask service live with the service.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';

const dir = new URL('../n8n-nodes-prooftask/', import.meta.url), path = name => new URL(name, dir).pathname;
const require = createRequire(import.meta.url);
const pkg = JSON.parse(readFileSync(path('package.json'), 'utf8'));

test('the package is 0.2.0, published from this directory, with no runtime dependency', () => {
  assert.equal(pkg.name, 'n8n-nodes-prooftask'); assert.equal(pkg.version, '0.2.0'); assert.equal(pkg.license, 'Apache-2.0');
  assert.deepEqual(pkg.repository, { type: 'git', url: 'git+https://github.com/cognitive-emergence/prooftask-integrations.git', directory: 'n8n-nodes-prooftask' });
  assert.ok(pkg.keywords.includes('n8n-community-node-package'));
  assert.equal(pkg.dependencies, undefined, 'n8n community nodes carry no runtime dependency');
  assert.deepEqual(pkg.peerDependencies, { 'n8n-workflow': '*' });
  // The publish workflow runs `npm ci --ignore-scripts` and `npm run release` here.
  assert.match(pkg.scripts.release, /npm run typecheck && npm publish --provenance/); assert.ok(existsSync(path('package-lock.json')));
  const lock = JSON.parse(readFileSync(path('package-lock.json'), 'utf8'));
  assert.equal(lock.packages[''].version, pkg.version); assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies);
  for (const file of [...pkg.n8n.credentials, ...pkg.n8n.nodes, pkg.main, 'LICENSE', 'README.md', 'CHANGELOG.md']) assert.ok(existsSync(path(file)), file);
  for (const node of pkg.n8n.nodes) assert.ok(existsSync(path(node.replace(/\.js$/, '.json'))), node + ' codex');
  assert.match(readFileSync(path('CHANGELOG.md'), 'utf8'), /^## 0\.2\.0/m);
  assert.match(readFileSync(path('README.md'), 'utf8'), /single publishing source/);
});

test('every node and the credential load, and the 0.1.1 public template node keeps its type and parameters', () => {
  const { Prooftask } = require(path('nodes/PublicTemplates/Prooftask.node.js')), d = new Prooftask().description;
  assert.equal(JSON.parse(readFileSync(path('nodes/PublicTemplates/Prooftask.node.json'), 'utf8')).node, 'n8n-nodes-prooftask.prooftask');
  assert.equal(d.name, 'prooftask'); assert.equal(d.version, 1); assert.equal(d.credentials, undefined); assert.equal(d.usableAsTool, true);
  assert.equal(d.requestDefaults.baseURL, 'https://prooftask.com/api/public');
  const param = name => d.properties.find(p => p.name === name);
  // The parameter definitions of the published 0.1.1 node (nodes/Prooftask/Prooftask.node.ts before this sync).
  assert.deepEqual(param('resource').options.map(o => o.value), ['specification']);
  assert.deepEqual(param('operation').options.map(o => [o.value, o.routing.request.method, o.routing.request.url]),
    [['get', 'GET', '=/specifications/{{encodeURIComponent($parameter.specificationId)}}'], ['search', 'GET', '/specifications']]);
  assert.equal(param('operation').default, 'search');
  assert.deepEqual(['query', 'specificationId', 'version'].map(name => [param(name).type, param(name).default, param(name).routing?.send?.property ?? null]),
    [['string', '', 'q'], ['string', '', null], ['number', 2, 'version']]);
  const { ProofTask } = require(path('nodes/ProofTask/ProofTask.node.js')), { ProofTaskTrigger } = require(path('nodes/ProofTaskTrigger/ProofTaskTrigger.node.js'));
  const { ProofTaskApi } = require(path('credentials/ProofTaskApi.credentials.js'));
  const credential = new ProofTaskApi();
  for (const node of [new ProofTask(), new ProofTaskTrigger()]) {
    assert.ok(node.description.name && node.description.version); assert.deepEqual(node.description.credentials.map(c => c.name), [credential.name]);
  }
  assert.equal(typeof new ProofTask().execute, 'function'); assert.equal(typeof new ProofTaskTrigger().webhook, 'function');
  const text = JSON.stringify([new ProofTask().description, new ProofTaskTrigger().description, d]);
  assert.doesNotMatch(text, /eligible for payment|ready to pay|\bapproved\b/i, 'neutral wording');
});

test('the trigger signature check accepts the exact signed bytes only', () => {
  const api = require(path('nodes/shared/prooftask-api.js'));
  const secret = 'whsec-' + randomUUID(), body = JSON.stringify({ id: 'evt_1', projectId: 'delivery_' + randomUUID() }), now = Date.now(), timestamp = String(Math.floor(now / 1000));
  const signature = 'v1=' + createHmac('sha256', secret).update(timestamp + '.' + body).digest('hex');
  assert.equal(api.sign(secret, timestamp, body), signature);
  assert.equal(api.signatureValid(secret, timestamp, body, signature, now), true);
  assert.equal(api.signatureValid(secret, timestamp, body + ' ', signature, now), false);
  assert.equal(api.signatureValid(secret, String(Number(timestamp) - 301), body, 'v1=' + createHmac('sha256', secret).update((Number(timestamp) - 301) + '.' + body).digest('hex'), now), false, 'older than five minutes');
  assert.equal(api.checkSignedRequest({ secret, headers: { 'prooftask-timestamp': timestamp, 'prooftask-signature': signature }, rawBody: body, now }).ok, true);
  assert.equal(api.checkSignedRequest({ secret, subscriptionId: 'wh_a', headers: { 'prooftask-timestamp': timestamp, 'prooftask-signature': signature, 'prooftask-subscription-id': 'wh_b' }, rawBody: body, now }).reason, 'SUBSCRIPTION_MISMATCH');
});
