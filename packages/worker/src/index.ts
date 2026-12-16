import { decodeWorkflowSpec, waitUntil } from '@site2api/compiler';
import usa from './workflows/usaspending-top-contract.json' with { type: 'json' };
import crates from './workflows/crates-package-detail.json' with { type: 'json' };
import ledger from '../../../fixtures/benchmarks/paired-runs.json' with { type: 'json' };
import { createWorker } from './router.js';
import type { ApprovedMap, Assets } from './router.js';

const crateId='crates-package-detail';
const workflows: ApprovedMap={
  'usaspending-top-contract':{spec:decodeWorkflowSpec(usa),sourceUrl:out=>`https://www.usaspending.gov/award/${encodeURIComponent(String(out.awardId))}`,benchmarks:ledger.rows.filter(r=>r.workflowId==='usaspending-top-contract')},
  [crateId]:{spec:decodeWorkflowSpec(crates),sourceUrl:out=>`https://crates.io/crates/${encodeURIComponent(String(out.crate))}`,benchmarks:ledger.rows.filter(r=>r.workflowId===crateId)},
};
interface Storage { get<T>(key:string):Promise<T|undefined>; put(key:string,value:number):Promise<void> }
interface Env { ASSETS?: Assets; CRATE_PACER: {idFromName(name:string):unknown;get(id:unknown):{fetch(request:Request):Promise<Response>}} }
const privateUrl='https://site2api.internal/api/run';
export class CratePacer {
  private next=0;
  private pending=0;
  private gate:Promise<void>;
  private router: ReturnType<typeof createWorker>;
  constructor(private readonly state:{storage:Storage}) {
    this.gate=state.storage.get<number>('next').then(n=>{this.next=n??0;});
    this.router=createWorker({[crateId]:workflows[crateId]},{beforeRequest:signal=>this.reserve(signal)});
  }
  private async reserve(signal: AbortSignal) {
    const previous=this.gate;
    let release!:()=>void;
    this.gate=new Promise(resolve=>{release=resolve;});
    try {
      await previous;
      await waitUntil(this.next-Date.now(),signal);
      await this.state.storage.put('next',Date.now()+1_200);
      this.next=Date.now()+1_100;
    } finally { release(); }
  }
  async fetch(request: Request): Promise<Response> {
    if(this.pending>=4) return Response.json({ok:false,error:'RATE_LIMITED'},{status:429,headers:{'retry-after':'2'}});
    this.pending++;
    try { return await this.router.fetch(request); }
    finally { this.pending--; }
  }
}
export default {
  async fetch(request: Request,env: Env): Promise<Response> {
    return createWorker(workflows,{},async(workflowId,input)=>{
      try {
        return await env.CRATE_PACER.get(env.CRATE_PACER.idFromName('crates-public-v1')).fetch(new Request(privateUrl,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({workflowId,input})}));
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        console.error('Crate pacing dispatch failed',error.name);
        return Response.json({ok:false,error:'PACING_UNAVAILABLE'},{status:503});
      }
    }).fetch(request,env?.ASSETS);
  },
};
