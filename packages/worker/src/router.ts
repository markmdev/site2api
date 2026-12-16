import { executeWorkflow, isInvalidJsonError, readCapped, validateInput } from '@site2api/compiler';
import type { ExecuteOptions, WorkflowSpec } from '@site2api/compiler';
export type Approved = { spec: WorkflowSpec; sourceUrl: (output: Record<string,unknown>) => string; benchmarks: unknown[] };
export type ApprovedMap = Readonly<Record<string,Approved>>;
export type Assets = { fetch(request: Request): Promise<Response> };
export type Dispatch = (workflowId: string, input: Record<string,string>) => Promise<Response>;
const response = (body: unknown,status=200) => Response.json(body,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
const reject = (error: string,status: number) => response({ok:false,error},status);

export function createWorker(approved: ApprovedMap, options: ExecuteOptions = {}, dispatch?: Dispatch) {
  return {
    async fetch(request: Request, assets?: Assets): Promise<Response> {
      const path = new URL(request.url).pathname;
      if (path !== '/api' && !path.startsWith('/api/')) return assets ? assets.fetch(request) : reject('NOT_FOUND',404);
      if (request.method==='GET' && path==='/api/health') return response({ok:true,version:'1.0.0',workflows:Object.keys(approved)});
      if (request.method==='GET' && path==='/api/workflows') return response({workflows:Object.values(approved).map(({spec,benchmarks})=>({workflowId:spec.id,workflowDigest:spec.workflowDigest,spec,benchmarks}))});
      if (request.method!=='POST' || path!=='/api/run') return reject('NOT_FOUND',404);
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return reject('EXPECTED_JSON',415);
      if (Number(request.headers.get('content-length'))>1000) return reject('INVALID_REQUEST',400);
      let payload: unknown;
      try { payload=JSON.parse((await readCapped(request.body,1000)).text); }
      catch (error) { if (!isInvalidJsonError(error)) throw error; return reject('INVALID_REQUEST',400); }
      if (!payload || typeof payload!=='object' || Array.isArray(payload) || Object.keys(payload).length!==2 || !Object.hasOwn(payload,'workflowId') || !Object.hasOwn(payload,'input')) return reject('INVALID_REQUEST',400);
      const {workflowId,input}=payload as {workflowId:unknown;input:unknown};
      if (typeof workflowId!=='string' || !Object.hasOwn(approved,workflowId)) return reject('UNKNOWN_WORKFLOW',404);
      const {spec,sourceUrl}=approved[workflowId];
      if (!validateInput(spec,input)) return reject('INVALID_INPUT',400);
      if (dispatch && spec.minSpacingMs>0) return dispatch(workflowId,input);
      const checkedAt=new Date().toISOString(),start=performance.now();
      const result=await executeWorkflow(spec,input,options);
      return response({...result,workflowId,workflowDigest:spec.workflowDigest,mode:'live',checkedAt,elapsedMs:Math.round(performance.now()-start),sourceUrl:result.ok ? sourceUrl(result.output) : null},result.ok ? 200 : result.error==='TIMEOUT' ? 504 : 502);
    },
  };
}
