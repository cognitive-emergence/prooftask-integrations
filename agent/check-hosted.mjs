// Anonymous, read-only example for Node 24. Never load credentials or follow an arbitrary listing URL.
import assert from 'node:assert/strict';

const scenarios = {
  website: ['website handover','website-build'],
  chatbot: ['AI customer support agent','customer-support-agent'],
  n8n: ['n8n workflow handover','business-automation'],
  software: ['software implementation','software-implementation'],
};
const name = 'com.prooftask/mcp-public';
const registry = 'https://registry.modelcontextprotocol.io/v0.1/servers/' + encodeURIComponent(name) + '/versions/latest';
const endpoint = 'https://prooftask.com/mcp/public';
const protocol = '2025-11-25';

export async function checkHosted(scenario, fetcher = fetch) {
  if (!Object.hasOwn(scenarios, scenario)) throw Error('Choose website, chatbot, software or n8n');
  const [query, slug] = scenarios[scenario];
  const request = (url, options) => fetcher(url, {...options, redirect:'error', signal:AbortSignal.timeout(20000)});
  const response = await request(registry);
  if (!response.ok) throw Error('Registry HTTP ' + response.status);
  const listing = await response.json();
  const meta = listing._meta?.['io.modelcontextprotocol.registry/official'];
  assert.ok(meta?.isLatest && meta.status === 'active' && listing.server.name === name);
  assert.ok(listing.server.remotes.some(r => r.type === 'streamable-http' && r.url === endpoint));

  let id = 0;
  async function rpc(method, params, notify = false) {
    const message = {jsonrpc:'2.0',method,params,...(notify ? {} : {id:++id})};
    const headers = {accept:'application/json, text/event-stream','content-type':'application/json'};
    if (method !== 'initialize') headers['mcp-protocol-version'] = protocol;
    const r = await request(endpoint, {method:'POST',headers,body:JSON.stringify(message)});
    if (!r.ok) throw Error(method + ' HTTP ' + r.status);
    if (notify) return;
    const result = await r.json();
    if (result.jsonrpc !== '2.0' || result.id !== id || result.error || !result.result || result.result.isError)
      throw Error('Failed ' + method);
    return result.result;
  }

  const hello = await rpc('initialize',{protocolVersion:protocol, capabilities:{}, clientInfo:{name:'public-review-example',version:'1.0.0'}});
  assert.equal(hello.protocolVersion, protocol);
  await rpc('notifications/initialized',{ },true);
  const {tools} = await rpc('tools/list',{});
  assert.ok(tools.every(t => t.annotations?.readOnlyHint === true));
  for (const tool of ['findTemplates','getTemplate']) assert.ok(tools.some(t => t.name === tool));
  const read = async (name,args) => (await rpc('tools/call',{name,arguments:args})).structuredContent;
  const selected = (await read('findTemplates',{query})).items[0];
  assert.equal(selected?.slug,slug);
  assert.ok(Number.isInteger(selected.version) && selected.version > 0 && selected.digest);
  const pinned = await read('getTemplate',{slug,version:selected.version});
  for (const key of ['slug','version','digest']) assert.equal(pinned[key],selected[key],key + ' mismatch');
  return {registryVersion:listing.server.version,endpoint,scenario,slug,version:pinned.version,digest:pinned.digest,
    template:'https://prooftask.com/api/public/specifications/' + slug + '?version=' + pinned.version};
}

if (import.meta.main) console.log(JSON.stringify(await checkHosted(process.argv[2] ?? 'website'),null,2));
