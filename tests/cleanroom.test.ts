import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { compileHar, generateZip, workflowDigest } from '../packages/compiler/src/index.js';
import { compileRecorded } from '../packages/cli/src/fixtures.js';
import { invented, loopback, readRequest, reply, selection } from './support.js';

const exec=promisify(execFile);
async function verifyExport(t: {after(fn:()=>void|Promise<void>):void},spec:Awaited<ReturnType<typeof compileRecorded>>,mode:'install'|'ci') {
  const dir=await mkdtemp('/tmp/site2api-cleanroom-');
  t.after(()=>rm(dir,{force:true,recursive:true}));
  assert(!((await readdir('/tmp')).includes('node_modules')));
  assert(!((await readdir('/')).includes('node_modules')));
  const archive=join(dir,'workflow.zip');
  await writeFile(archive,generateZip(spec));
  const environment={...process.env,NODE_PATH:''};
  delete (environment as NodeJS.ProcessEnv).NODE_TEST_CONTEXT;
  const run=async(cmd:string,args:string[])=>{
    const result=await exec(cmd,args,{cwd:dir,env:environment,timeout:75_000});
    process.stdout.write(`clean room: ${cmd} ${args.join(' ')}\n${result.stdout}`);
    return result.stdout;
  };
  await run('unzip',['-t','workflow.zip']);
  await run('unzip',['-q','workflow.zip']);
  const exported=JSON.parse(await readFile(join(dir,'workflow.spec.json'),'utf8'));
  assert.equal(exported.workflowDigest,spec.workflowDigest);assert.equal(await workflowDigest(exported),spec.workflowDigest);
  await run('npm',[mode,'--no-audit','--no-fund']);
  await run('npm',['run','typecheck']);
  const result=await run('npm',['test']);assert.match(result,/(?:#|ℹ) pass 2\b/);
  return dir;
}

for (const [id, input, search, correct, wrong, output] of [
  ['usaspending-top-contract', {keyword:'rocket'}, {results:[{generated_internal_id:'contract-123'}]}, {generated_unique_award_id:'contract-123',piid:'X123',base_and_all_options:375}, {generated_unique_award_id:'contract-456',piid:'X456',base_and_all_options:375}, {awardId:'contract-123',piid:'X123',potentialAwardAmount:375}],
  ['crates-package-detail', {query:'amber'}, {crates:[{id:'pkg-amber'}]}, {crate:{id:'pkg-amber',num_versions:12}}, {crate:{id:'pkg-indigo',num_versions:780}}, {crate:'pkg-amber',versionCount:12}],
] as const) {
  await test(`${id} clean-room ZIP: REST and MCP reject same-type wrong records`, {timeout:100_000}, async t => {
    const spec=await compileRecorded(id);
    let mismatch=false;
    const calls: string[]=[];
    const upstream=await loopback((req,res)=>{
      const path=new URL(req.url!, 'http://127.0.0.1').pathname;
      calls.push(path);
      if (path.endsWith('/spending_by_award/') || path==='/api/v1/crates') return reply(res,search);
      if (path.endsWith('/contract-123/') || path.endsWith('/pkg-amber')) return reply(res,mismatch ? wrong : correct);
      res.writeHead(404).end();
    });
    t.after(upstream.close);
    const cwd=await verifyExport(t,spec,'ci');
    await writeFile(join(cwd,'local-fetch.mjs'), `const original=globalThis.fetch;
globalThis.fetch=(url,init)=>{ const source=new URL(url); if(source.origin!==${JSON.stringify(spec.steps[0].origin)}) throw new Error('Unexpected upstream'); return original(${JSON.stringify(upstream.origin)}+source.pathname+source.search,init); };
`);
    const args=['--import','./local-fetch.mjs','--import','tsx'];
    const child=spawn(process.execPath,[...args,'src/server.ts'],{cwd,env:{...process.env,PORT:'0',NODE_PATH:''},stdio:['ignore','ignore','pipe']});
    const exited=once(child,'exit');
    const lines=createInterface({input:child.stderr});
    const transport=new StdioClientTransport({command:process.execPath,args:[...args,'src/mcp.ts'],cwd,env:{NODE_PATH:''},stderr:'pipe'});
    transport.stderr?.on('data',chunk=>process.stderr.write(chunk));
    const client=new Client({name:'record-verifier',version:'1.0.0'});
    try {
      const url=await new Promise<string>((resolve,reject)=>{
        AbortSignal.timeout(10_000).addEventListener('abort',()=>reject(new Error('REST readiness deadline exceeded')),{once:true});
        void exited.then(()=>reject(new Error('REST exited before listening')),reject);
        lines.on('line',line=>{const url=line.match(/http:\/\/127\.0\.0\.1:\d+/);if(url)resolve(url[0]);else process.stderr.write(line+'\n');});
      });
      const run=()=>fetch(`${url}/run`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
      const health=await fetch(`${url}/health`);
      assert.deepEqual(await health.json(),{ok:true,workflowDigest:spec.workflowDigest});
      const valid=await run();
      assert.equal(valid.status,200);
      assert.deepEqual(await valid.json(),output);
      mismatch=true;
      const bad=await run();
      assert.equal(bad.status,502);
      assert.deepEqual(await bad.json(),{ok:false,error:'RECORD_MISMATCH'});
      await client.connect(transport,{timeout:10_000});
      const tools=await client.listTools();
      assert.deepEqual(tools.tools.map(tool=>tool.name),[spec.toolName]);
      mismatch=false;
      const invoke=()=>client.callTool({name:spec.toolName,arguments:input});
      assert.deepEqual((await invoke()).structuredContent,output);
      mismatch=true;
      const failure=await invoke();
      assert.equal(failure.isError,true);
      assert.deepEqual(failure.content,[{type:'text',text:'RECORD_MISMATCH'}]);
      assert.equal(calls.length,8);
      process.stdout.write(`${id} REST /run: 200 + 502 RECORD_MISMATCH; MCP listTools: ${spec.toolName}, correct output + isError RECORD_MISMATCH\n`);
    } finally {
      try { await client.close(); } finally {
        child.kill('SIGTERM');
        const [code,signal]=await exited;
        lines.close();
        assert.equal(code,0);
        assert.equal(signal,null);
      }
    }
  });
}

await test('freight ZIP detects a swapped or coalesced request slot independently of the step template', {timeout:100_000}, async t=>{
  const first=JSON.parse(await readFile('fixtures/har/review/freightA.har','utf8'));
  const second=JSON.parse(await readFile('fixtures/har/review/freightB.har','utf8'));
  const result=await compileHar(first,{outputs:{miles:{path:['miles']}},reviewConstants:true},second);
  assert(result.ok,JSON.stringify(result));
  assert.deepEqual(result.spec.requestInputs,[{step:0,position:['query',0],name:'station_1',captureGroup:0},{step:0,position:['query',1],name:'station_2',captureGroup:1}]);
  const cwd=await verifyExport(t,result.spec,'ci');
  const spec=structuredClone(result.spec);
  spec.steps[0].query[1][1]=spec.steps[0].query[0][1];
  spec.workflowDigest=await workflowDigest(spec);
  await writeFile(join(cwd,'workflow.spec.json'),JSON.stringify(spec));
  const env={...process.env,NODE_PATH:''};
  delete (env as NodeJS.ProcessEnv).NODE_TEST_CONTEXT;
  await assert.rejects(exec('npm',['test'],{cwd,env,timeout:15_000}), error=>{
    assert(error instanceof Error && 'stdout' in error);
    assert.match(String(error.stdout),/Expected values to be strictly deep-equal/);
    assert.match(String(error.stdout),/capture-1-2/);
    return true;
  });
});

await test('fresh ZIP install, generated REST and independent SDK stdio round trip',{timeout:100_000},async t=>{
  const requests:string[]=[];
  const upstream=await loopback(async(req,res)=>{
    requests.push(req.url!);
    if(req.url==='/shelves?phrase=clean') return reply(res,{panels:[{serial:'clean-id-79'},{serial:'other-id-61'}]});
    if(req.url==='/profile/clean-id-79') return reply(res,{proof:'clean-proof'});
    if(req.url==='/report?verification=clean-proof') { assert.deepEqual(await readRequest(req),{serial:'clean-id-79',limit:1});return reply(res,{measure:907,unselected:'not exported'}); }
    res.writeHead(404).end();
  });
  t.after(upstream.close);
  const compiled=await compileHar(invented(upstream.origin,'dawn','id-old-41','proof-one',52),selection,invented(upstream.origin,'dusk','id-new-85','proof-two',65));
  assert(compiled.ok,JSON.stringify(compiled));
  const cwd=await verifyExport(t,compiled.spec,'install');
  const env={...process.env,PORT:'0',NODE_PATH:''};
  const child=spawn(process.execPath,['--import','tsx','src/server.ts'],{cwd,env,stdio:['ignore','ignore','pipe']});
  const exited=once(child,'exit');
  const lines=createInterface({input:child.stderr});
  function waitReady():Promise<string> {
    const signal=AbortSignal.timeout(10_000);
    return new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(new Error('REST readiness deadline exceeded')),{once:true});
      void exited.then(()=>reject(new Error('REST exited before listening')),reject);
      lines.on('line',line=>{const url=line.match(/http:\/\/127\.0\.0\.1:\d+/);if(url)resolve(url[0]);else process.stderr.write(line+'\n');});
    });
  }
  try {
    const url=await waitReady();
    const get=await fetch(`${url}/openapi.json`); assert.equal(get.status,200);
    const document=await get.json() as {openapi:string;paths:{'/run':{post:{operationId:string}}}};
    assert.equal(document.openapi,'3.1.0');assert.equal(document.paths['/run'].post.operationId,'shelf_report');
    const health=await fetch(`${url}/health`); assert.deepEqual(await health.json(),{ok:true,workflowDigest:compiled.spec.workflowDigest});
    const run=await fetch(`${url}/run`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({phrase:'clean'})});
    assert.equal(run.status,200);assert.deepEqual(await run.json(),{measurement:907});
    process.stdout.write('REST /run -> {"measurement":907}; /openapi.json -> 3.1.0; /health digest correct\n');
  } finally {
    child.kill('SIGTERM');
    const [code,signal]=await exited; assert.equal(code,0);assert.equal(signal,null);lines.close();
  }
  const transport=new StdioClientTransport({command:process.execPath,args:['--import','tsx','src/mcp.ts'],cwd,env:{NODE_PATH:''},stderr:'pipe'});
  transport.stderr?.on('data',chunk=>process.stderr.write(chunk));
  const client=new Client({name:'cleanroom-verifier',version:'1.0.0'});
  try {
    await client.connect(transport,{timeout:10_000});
    const tools=await client.listTools();
    assert.deepEqual(tools.tools.map(tool=>tool.name),['shelf_report']);
    assert.deepEqual(tools.tools[0].inputSchema.required,['phrase']);
    const response=await client.callTool({name:'shelf_report',arguments:{phrase:'clean'}});
    assert.equal(response.isError,undefined);assert.deepEqual(response.structuredContent,{measurement:907});
    const invalid=await client.callTool({name:'shelf_report',arguments:{phrase:12}});
    assert.equal(invalid.isError,true);
    assert.deepEqual(requests,['/shelves?phrase=clean','/profile/clean-id-79','/report?verification=clean-proof','/shelves?phrase=clean','/profile/clean-id-79','/report?verification=clean-proof']);
    process.stdout.write('MCP listTools -> shelf_report; valid -> {"measurement":907}; invalid -> rejected without network\n');
  } finally { await client.close(); assert.equal(transport.pid,null); }
});
