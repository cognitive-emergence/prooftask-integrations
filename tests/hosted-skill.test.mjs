import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkHosted} from '../agent/check-hosted.mjs';

const endpoint = 'https://prooftask.com/mcp/public';
function fake({url = endpoint, digest = 'fixture', writable = false} = {}) {
  const calls = [];
  const item = {slug:'website-build',version:3,digest:'fixture'};
  const fetcher = async (target, options) => {
    assert.equal(options.redirect,'error');
    assert.equal(new Headers(options.headers).has('authorization'),false);
    if (!calls.length) {
      assert.equal(target,'https://registry.modelcontextprotocol.io/v0.1/servers/com.prooftask%2Fmcp-public/versions/latest');
      calls.push('registry');
      return Response.json({server:{name:'com.prooftask/mcp-public',version:'2.0.0',remotes:[{type:'streamable-http',url}]},
        _meta:{'io.modelcontextprotocol.registry/official':{isLatest:true,status:'active'}}});
    }
    assert.equal(target,endpoint);
    const {id,method,params} = JSON.parse(options.body);
    calls.push(params.name ?? method);
    const reply = result => Response.json({jsonrpc:'2.0',id,result});
    if (method === 'initialize') return reply({protocolVersion:params.protocolVersion});
    if (method === 'notifications/initialized') return new Response(null,{status:202});
    if (method === 'tools/list') return reply({tools:['findTemplates','getTemplate'].map(name=>({name,annotations:{readOnlyHint:!writable}}))});
    assert.equal(method,'tools/call');
    if (params.name === 'findTemplates') return reply({structuredContent:{items:[item]}});
    assert.equal(params.name,'getTemplate');
    assert.deepEqual(params.arguments,{slug:item.slug,version:item.version});
    return reply({structuredContent:{...item,digest}});
  };
  return {fetcher,calls};
}

test('anonymous example reads only a pinned template through the official hosted connection',async()=>{
  const {fetcher,calls} = fake();
  const result = await checkHosted('website',fetcher);
  assert.equal(result.digest,'fixture');
  assert.deepEqual(calls,['registry','initialize','notifications/initialized','tools/list','findTemplates','getTemplate']);
  const skill = readFileSync(new URL('../skills/client-sign-off/SKILL.md',import.meta.url),'utf8');
  assert.ok(skill.startsWith('---\nname: client-sign-off\ndescription: '));
  const guide = readFileSync(new URL('../agent/QUICKSTART.md',import.meta.url),'utf8');
  assert.ok(guide.includes(endpoint), 'The optional hosted example must document the checked endpoint');
  assert.doesNotMatch(skill, /https?:\/\/|findTemplates|getTemplate|\]\(/i, 'Offline review must not depend on a remote template or another file');
});

test('stop before unexpected destinations, capabilities, private input or changed versions',async()=>{
  const bad = fake({url:'https://example.org/mcp'});
  await assert.rejects(checkHosted('website',bad.fetcher));
  assert.deepEqual(bad.calls,['registry']);
  const unsafe = fake({writable:true});
  await assert.rejects(checkHosted('website',unsafe.fetcher));
  assert.equal(unsafe.calls.at(-1),'tools/list');
  await assert.rejects(checkHosted('website',fake({digest:'different'}).fetcher),/digest mismatch/);
  const privateQuery = fake();
  await assert.rejects(checkHosted('client name',privateQuery.fetcher),/Choose/);
  assert.equal(privateQuery.calls.length,0);
});
