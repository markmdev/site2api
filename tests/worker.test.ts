import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorker } from '../packages/worker/src/router.js';
import deployed from '../packages/worker/src/index.js';
import { compileRecorded } from '../packages/cli/src/fixtures.js';
import { generateFiles, USER_AGENT, workflowDigest } from '../packages/compiler/src/index.js';
import type { WorkflowSpec } from '../packages/compiler/src/index.js';
import { loopback, readRequest, reply } from './support.js';

const endpoint='http://127.0.0.1/api/run';
const post=(payload:unknown,headers:Record<string,string>={})=>new Request(endpoint,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(payload)});
const nasa='usaspending-top-contract';

await test('closed Worker rejects malformed inputs without network and verifies local upstream failures',async t=>{
  const requests:{url:string;agent?:string;cookie?:string;auth?:string;method?:string;body?:unknown}[]=[];
  let mode='valid';
  const local=await loopback(async(req,res)=>{
    requests.push({url:req.url!,agent:req.headers['user-agent'],cookie:req.headers.cookie,auth:req.headers.authorization,method:req.method,...(req.method==='POST'?{body:await readRequest(req)}:{})});
    if(mode==='redirect') return res.writeHead(302,{location:'/not-called'}).end();
    if(mode==='html403') return res.writeHead(403,{'content-type':'text/html'}).end('<html>blocked</html>');
    if(mode==='html200') return res.writeHead(200,{'content-type':'text/html'}).end('<html>not JSON</html>');
    if(req.method==='POST') return reply(res,{results:mode==='empty'?[]:[{generated_internal_id:'contract-fixture-18'}]});
    return reply(res,mode==='drift'?{generated_unique_award_id:'contract-fixture-18',piid:19}:{generated_unique_award_id:'contract-fixture-18',piid:'PIID18',base_and_all_options:51});
  });
  t.after(local.close);
  const spec=await compileRecorded(nasa);
  const copy:WorkflowSpec={...spec,steps:spec.steps.map(s=>({...s,origin:local.origin}))};
  const router=createWorker({[nasa]:{spec:copy,benchmarks:[],sourceUrl:()=> 'https://example.com/result'}});
  for(const payload of [null,[],{}, {workflowId:'__proto__',input:{keyword:'valid'}},{workflowId:'unknown',input:{keyword:'valid'}},{workflowId:nasa,input:'valid'},{workflowId:nasa,input:{keyword:'💥'}},{workflowId:nasa,input:{keyword:'x\n'}},{workflowId:nasa,input:{keyword:''}},{workflowId:nasa,input:{keyword:'A'.repeat(81)}},{workflowId:nasa,input:{keyword:'A'.repeat(2000)}},{workflowId:nasa,input:{keyword:'valid',url:'https://external.example/'}},{workflowId:nasa,input:{keyword:'valid'},url:'https://external.example/'},{workflowId:nasa,input:{keyword:'valid'},method:'GET'},{workflowId:nasa,input:{keyword:'valid'},headers:{cookie:'fake'}}]) {
    const response=await router.fetch(post(payload)); assert(response.status>=400&&response.status<500,JSON.stringify(payload));assert.equal(requests.length,0);
  }
  const payload={workflowId:nasa,input:{keyword:'valid'}};
  for(const [failure,expected] of [['redirect','UPSTREAM_HTTP_302'],['html403','UPSTREAM_HTTP_403'],['html200','NON_JSON_RESPONSE'],['empty','EMPTY_MATCH'],['drift','DRIFT']] as const) {
    mode=failure;requests.length=0;
    const result=await router.fetch(post(payload));assert.equal(result.status,502);assert.equal((await result.json() as {error:string}).error,expected);
    assert.equal(requests.length,failure==='drift'?2:1);
  }
  mode='valid';requests.length=0;
  const response=await router.fetch(post({workflowId:nasa,input:{keyword:'https://not-a-destination.example/'}},{cookie:'fictitious',authorization:'fictitious'}));
  assert.equal(response.status,200);
  assert.deepEqual(requests.map(r=>[r.method,r.url,r.agent,r.cookie,r.auth]),[['POST','/api/v2/search/spending_by_award/',USER_AGENT,undefined,undefined],['GET','/api/v2/awards/contract-fixture-18/',USER_AGENT,undefined,undefined]]);
  assert.deepEqual((requests[0].body as {filters:{keywords:string[]}}).filters.keywords,['https://not-a-destination.example/']);
  const data=await response.json() as {workflowDigest:string;output:unknown};assert.equal(data.workflowDigest,spec.workflowDigest);
  assert.deepEqual(data.output,{awardId:'contract-fixture-18',piid:'PIID18',potentialAwardAmount:51});
});

await test('approved Worker digests match the real captures and exact generated export definitions',async()=>{
  let dispatches=0;
  const env={CRATE_PACER:{idFromName:()=>0,get:()=>({fetch:async()=>{dispatches++;return Response.json({ok:false},{status:429});}})}};
  const list=await deployed.fetch(new Request('http://127.0.0.1/api/workflows'),env);
  const body=await list.json() as {workflows:{spec:WorkflowSpec;benchmark?:unknown;workflowDigest:string}[]};
  assert.equal(body.workflows.length,2);
  for(const id of [nasa,'crates-package-detail'] as const) {
    const spec=await compileRecorded(id);
    const row=body.workflows.find(r=>r.spec.id===id);
    assert(row);assert.deepEqual(row.spec,spec);
    assert.equal(await workflowDigest(JSON.parse(generateFiles(spec)['workflow.spec.json'])),row.workflowDigest);
  }
  const invalid=await deployed.fetch(post({workflowId:'crates-package-detail',input:{query:'z',headers:{}}}),env);
  assert.equal(invalid.status,400);assert.equal(dispatches,0);
  const paced=await deployed.fetch(post({workflowId:'crates-package-detail',input:{query:'valid'}}),env);
  assert.equal(paced.status,429);assert.equal(dispatches,1);
});

await test('static asset forwarding never intercepts the closed API routes',async()=>{
  const { createWorker }=await import('../packages/worker/src/router.js');
  const worker=createWorker({});
  const forwarded: Request[]=[];
  const assets={fetch:async(request:Request)=>{forwarded.push(request);return new Response('Studio');}};
  for (const path of ['/','/results','/assets/app.js']) {
    const request=new Request(`https://local.example${path}`);
    assert.equal(await (await worker.fetch(request,assets)).text(),'Studio');
    assert.equal(forwarded.at(-1),request);
  }
  assert.equal((await worker.fetch(new Request('https://local.example/results'))).status,404);
  for (const path of ['/api','/api/nope','/api/run']) {
    const response=await worker.fetch(new Request(`https://local.example${path}`),assets);
    assert.equal(response.status,404);
    assert.deepEqual(await response.json(),{ok:false,error:'NOT_FOUND'});
  }
  assert.equal((await worker.fetch(new Request('https://local.example/api/health'),assets)).status,200);
  assert.equal(forwarded.length,3);
});
