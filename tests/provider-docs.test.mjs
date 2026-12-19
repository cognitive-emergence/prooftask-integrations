import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { documentationLinks } from '../scripts/check-doc-links.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('the provider journey reaches current examples and separates a demo from a real customer', () => {
  const paths = documentationLinks();
  for (const path of ['/example', '/guides/ai-chatbot-acceptance', '/specifications', '/pricing']) assert.ok(paths.has(path), path);
  const guide = read('providers/README.md');
  assert.match(guide, /prooftask\.com\/example\?utm_source=partner&utm_campaign=provider_integrations/);
  assert.match(guide, /fictional and unsigned/);
  assert.match(guide, /n8n\/examples\/client-signoff/);
  assert.match(guide, /both parties approve/);
});

test('current provider guidance uses live listing links instead of stale submission or version snapshots', () => {
  const fit = read('providers/WHEN_TO_USE.md');
  for (const name of ['mcp', 'mcp-public']) assert.ok(fit.includes('com.prooftask%2F' + name + '/versions/latest'));
  assert.doesNotMatch(fit, /prooftask-mcp@|Registry version \d/);
  for (const path of ['providers/WHEN_TO_USE.md','n8n/DELIVERY_QUEUE.md','n8n/DELIVERY_LOOP.md']) {
    const text = read(path);
    assert.match(text, /https:\/\/n8n.io\/workflows\/21159\//);
    assert.match(text, /DELIVERY_LIFECYCLE.md/);
    assert.doesNotMatch(text, /awaiting human review|currently unavailable|not currently verified as published/i);
  }
});
