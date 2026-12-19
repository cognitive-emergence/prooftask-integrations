// Verify both distribution copies without installing anything or executing skill content.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const root = 'https://prooftask.com/.well-known/agent-skills/';
const read = async path => {
  const response = await fetch(root + path, { redirect:'error', signal:AbortSignal.timeout(20000) });
  if (!response.ok) throw Error(path + ' HTTP ' + response.status);
  return response;
};
const index = await (await read('index.json')).json();
const entry = index.skills.find(s => s.name === 'client-sign-off');
assert.equal(entry?.type, 'skill-md');
assert.equal(entry.url, '/.well-known/agent-skills/client-sign-off/SKILL.md');
const bytes = Buffer.from(await (await read('client-sign-off/SKILL.md')).arrayBuffer());
assert.equal('sha256:' + createHash('sha256').update(bytes).digest('hex'), entry.digest);
assert.ok(bytes.equals(readFileSync(new URL('../skills/client-sign-off/SKILL.md',import.meta.url))), 'Website and repository skill differ');
console.log(JSON.stringify({name:entry.name, digest:entry.digest, matches:true}));
