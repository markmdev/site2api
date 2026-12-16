import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { checkDrift, compileHar, executeWorkflow, generateFiles, generateZip, inferSchema, parseHar, USER_AGENT } from '../packages/compiler/src/index.js';
import { entry, har, invented, loopback, publicMarker, readRequest, reply, selection } from './support.js';

const first=(origin='https://public.example')=>invented(origin,'dawn','id-old-41','proof-one',52);
const second=(origin='https://public.example')=>invented(origin,'dusk','id-new-85','proof-two',65);

await test('unseen three-step workflow binds path, query, and JSON body to changed IDs',async t=>{
  const calls: unknown[]=[];
  const upstream=await loopback(async(req,res)=>{
    const url=new URL(req.url!,'http://127.0.0.1');
    assert.equal(req.headers['user-agent'],USER_AGENT);
    calls.push([req.method,url.pathname,[...url.searchParams]]);
    if(url.pathname==='/shelves') {
      const word=url.searchParams.get('phrase');
      const serial=word==='red'?'from-rank-red':'from-rank-blue';
      return reply(res,{panels:[{serial},{serial:word==='red'?'decoy-low-red':'decoy-low-blue'},{serial:word==='red'?'decoy-low-blue':'decoy-low-red'}]});
    }
    if(url.pathname.startsWith('/profile/')) return reply(res,{proof:`verify-${url.pathname.split('/').at(-1)}`});
    const {serial,limit}=await readRequest(req);
    assert.equal(limit,1);
    assert.equal(url.searchParams.get('verification'),`verify-${serial}`);
    assert(['from-rank-red','from-rank-blue'].includes(serial));
    return reply(res,{measure:serial.endsWith('red')?71:82,discarded:publicMarker});
  });
  t.after(upstream.close);
  const compiled=await compileHar(first(upstream.origin),selection,second(upstream.origin));
  assert(compiled.ok,JSON.stringify(compiled));
  assert.equal(compiled.spec.steps.length,3);
  assert.deepEqual(compiled.spec.inputs,['phrase']);
  for(const [phrase,measurement] of [['red',71],['blue',82]] as const) {
    const run=await executeWorkflow(compiled.spec,{phrase},{expected:{measurement}});
    assert(run.ok,JSON.stringify(run)); assert.equal(run.contract.parity,'matched'); assert.deepEqual(run.output,{measurement});
  }
  assert.equal(calls.length,6);
  assert.deepEqual(calls.filter((_,i)=>[1,4].includes(i)),[['GET','/profile/from-rank-red',[]],['GET','/profile/from-rank-blue',[]]]);
});

await test('HAR explains included/excluded calls and handles base64 across tabs',async()=>{
  const capture=first();
  const leaf=capture.log.entries[2].response.content;
  leaf.text=Buffer.from(leaf.text!).toString('base64'); leaf.encoding='base64';
  const image=entry('https://public.example/content.png',null); image.response.content.mimeType='image/png';
  const html=entry('https://public.example/content',null); html.response.content.mimeType='text/html';
  capture.log.entries.push(image,html,entry('https://telemetry.example/events',{measure:13}));
  const rows=parseHar(capture);
  assert.deepEqual(rows.map(r=>r.diagnostic.classification),['candidate_json_api','candidate_json_api','candidate_json_api','static_asset','unsupported_non_json','telemetry_or_third_party']);
  assert.deepEqual(rows.slice(0,3).map(r=>r.diagnostic.page),[0,1,1]);
  const result=await compileHar(capture,selection,second());
  assert(result.ok,JSON.stringify(result));
  assert.deepEqual(result.diagnostics.requests.map(r=>r.included),[true,true,true,false,false,false]);
});

await test('refuses missing JSON, session/auth, unsupported mutations, and unreviewed constants',async()=>{
  async function refusal(capture:ReturnType<typeof first>,code:string,options=selection) {
    const result=await compileHar(capture,options,second()); assert(!result.ok,JSON.stringify(result)); assert.equal(result.refusal.code,code);
    assert(!JSON.stringify(result).includes(publicMarker));
  }
  for(const text of [undefined,'','  ']) {
    const capture=first();capture.log.entries[2].response.content.text=text;await refusal(capture,'MISSING_BODIES');
    const predecessor=first();predecessor.log.entries[0].response.content.text=text;await refusal(predecessor,'MISSING_BODIES');
  }
  for(const name of ['Cookie','Authorization','Proxy-Authorization','X-API-Key','X-CSRF-Token','X-Session-Id','Set-Cookie']) {
    const capture=first();capture.log.entries[2].request.headers=[{name,value:publicMarker}];await refusal(capture,'AUTH_REQUIRED',{...selection,targetEntry:2});
  }
  const mutation=first();mutation.log.entries[2].request.method='DELETE';await refusal(mutation,'UNSUPPORTED_MUTATION');
  const graph=first();graph.log.entries[2].request.postData!.text=JSON.stringify({document:'mutation { change }'});await refusal(graph,'UNSUPPORTED_MUTATION');
  await refusal(first(),'UNSUPPORTED_MUTATION',{...selection,readonlyPostEntries:[]});
  await refusal(first(),'REVIEW_REQUIRED',{...selection,reviewConstants:false});
  const secret=first();secret.log.entries[2].request.url+=`&api_key=${publicMarker}`;await refusal(secret,'AUTH_REQUIRED');
});

await test('reports every duplicate-value candidate and honors explicit ranking confirmation',async()=>{
  const a=first(),b=second();
  for(const [archive,id] of [[a,'id-old-41'],[b,'id-new-85']] as const) archive.log.entries[0].response.content.text=JSON.stringify({panels:[{serial:id,alias:id},{serial:id}]});
  const refused=await compileHar(a,{...selection,selections:[]},b);
  assert(!refused.ok); assert.equal(refused.refusal.code,'AMBIGUOUS_BINDING');
  assert.deepEqual(refused.refusal.candidates?.map(c=>c.sourcePath),[['panels',0,'serial'],['panels',0,'alias'],['panels',1,'serial']]);
  const solved=await compileHar(a,selection,b); assert(solved.ok,JSON.stringify(solved));
  assert.match(JSON.stringify(solved.spec),/First row in upstream rank/);
});

await test('diff distinguishes absent, null, wrong type, new fields and independent value mismatch',()=>{
  const observed=inferSchema([{rows:[{level:1,bonus:null},{level:2,bonus:'x'},{level:3}]}]);
  const row=observed.properties?.rows.items;
  assert.deepEqual(row?.required,['level']);
  assert.deepEqual(row?.properties?.bonus.anyOf,[{type:'null'},{type:'string'}]);
  const schema=inferSchema([{level:1}]);
  assert.equal(checkDrift({},schema).breaking[0].code,'MISSING_REQUIRED_FIELD');
  assert.equal(checkDrift({level:null},schema).breaking[0].code,'NULL_NOT_ALLOWED');
  assert.equal(checkDrift({level:'1'},schema).breaking[0].code,'TYPE_MISMATCH');
  assert.equal(checkDrift({level:2},schema,{level:1}).breaking[0].code,'VALUE_MISMATCH');
  const added=checkDrift({level:1,extra:2},schema); assert(added.ok); assert.equal(added.additive[0].code,'ADDED_OPTIONAL_FIELD');
});

await test('no sample, cookie or secret marker escapes into compiler JSON, standalone artifacts or ZIP',async()=>{
  const capture=first();
  const noise=entry(`https://telemetry.example/events?secret=${publicMarker}`,{private:publicMarker});
  noise.request.headers=[{name:'Cookie',value:publicMarker}];noise.response.headers=[{name:'Set-Cookie',value:publicMarker}];
  capture.log.entries.push(noise);
  const result=await compileHar(capture,selection,second());
  assert(result.ok,JSON.stringify(result)); assert(!JSON.stringify(result).includes(publicMarker));
  for(const [path,text] of Object.entries(generateFiles(result.spec))) assert(!text.includes(publicMarker),path);
  const zip=generateZip(result.spec);
  assert(!Buffer.from(zip).includes(publicMarker)); assert.deepEqual(zip,generateZip(result.spec));
  const retained=har([entry(`https://public.example/report?hint=${publicMarker}`,{measure:7}),noise]);
  const refused=await compileHar(retained,{outputs:{measurement:{path:['measure']}},reviewConstants:true});
  assert(!refused.ok);assert.equal(refused.refusal.code,'AUTH_REQUIRED');assert(!JSON.stringify(refused).includes(publicMarker));
  execFileSync(process.execPath,['packages/compiler/scripts/sync-export.mjs','--check']);
});

await test('executor refuses extracted traversal and caps decoded streaming bytes',async()=>{
  const compiled=await compileHar(first(),selection,second()); assert(compiled.ok);
  let calls=0;
  const invalid=await executeWorkflow(compiled.spec,{phrase:'testing'},{fetchFn:async()=>{calls++;return Response.json({panels:[{serial:'../walk'}]});}});
  assert(!invalid.ok);assert.equal(invalid.error,'INVALID_BINDING');assert.equal(calls,1);
  let canceled=false;
  const stream=new ReadableStream<Uint8Array>({pull(c){c.enqueue(new Uint8Array(1_000_001));},cancel(){canceled=true;}});
  const oversize=await executeWorkflow(compiled.spec,{phrase:'testing'},{fetchFn:async()=>new Response(stream,{headers:{'content-type':'application/json'}})});
  assert(!oversize.ok);assert.equal(oversize.error,'BYTE_LIMIT');assert(canceled);
});
