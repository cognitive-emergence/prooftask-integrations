// Verify the provider journey and nested setup guides, not just the root README.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../', import.meta.url));
const site = 'https://prooftask.com';
export function documentationLinks() {
  const files = execFileSync('git', ['ls-files', '-z', '--', '*.md'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const links = new Map();
  for (const file of files) {
    const body = readFileSync(resolve(root, file), 'utf8');
    for (const [, raw] of body.matchAll(/\]\(([^\s)]+)\)/g)) {
      if (raw.startsWith(site + '/')) {
        const { pathname } = new URL(raw);
        assert.doesNotMatch(pathname, /^\/(for-providers|showcase)(\/|$)/, file);
        if (!links.has(pathname)) links.set(pathname, file);
      } else if (!/^(?:[a-z]+:|#)/i.test(raw)) {
        const target = resolve(root, dirname(file), decodeURIComponent(raw.split(/[?#]/)[0]));
        assert.ok(existsSync(target), file + ' missing target ' + raw);
      }
    }
  }
  return links;
}

if (import.meta.main) {
  const paths = documentationLinks();
  for (const [path, source] of paths) {
    const res = await fetch(site + path, { signal: AbortSignal.timeout(20000), redirect: 'manual' });
    await res.body?.cancel();
    if (path === '/zh' && [301,302,307,308].includes(res.status)) {
      assert.equal(new URL(res.headers.get('location'), site).href, site + '/zh-CN/');
      const target = await fetch(site + '/zh-CN/', {redirect:'error',signal:AbortSignal.timeout(20000)});
      await target.body?.cancel();
      assert.equal(target.status, 200);
    } else {
      assert.equal(res.status, 200, source + ' ' + path + ' returned ' + res.status);
    }
  }
  console.log('Verified ' + paths.size + ' public paths in tracked Markdown and all local targets.');
}
