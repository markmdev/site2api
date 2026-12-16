import { checkDrift } from './drift.js';
import { at } from './schema.js';
import type { DriftReport, Json, StepResult, Template, WorkflowRunResult, WorkflowSpec } from './types.js';

export const USER_AGENT = 'Site2API/1.0 (+https://github.com/markmdev/site2api)';
export const INPUT_PATTERN = /^[\x20-\x7e]{1,80}$/;
const BINDING = /^[A-Za-z0-9._~:/@-]{1,160}$/;
const JSON_MIME = /^application\/(?:json|[\w!#$&^_.+-]+\+json)(?:\s*;|\s*$)/i;
export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;
export type ExecuteOptions = { fetchFn?: FetchFn; expected?: Json; beforeRequest?: (signal: AbortSignal) => Promise<void> };
export function validateInput(spec: WorkflowSpec, input: unknown): input is Record<string,string> {
  return Boolean(input && typeof input === 'object' && !Array.isArray(input) && Object.keys(input).length === spec.inputs.length && spec.inputs.every(k=>Object.hasOwn(input,k) && typeof (input as Record<string,unknown>)[k] === 'string' && INPUT_PATTERN.test((input as Record<string,string>)[k]) && !/[\r\n]/.test((input as Record<string,string>)[k])));
}
export class RunError extends Error {}
const fail = (code: string): never => { throw new RunError(code); };
function materialize(template: Template, input: Record<string,string>, responses: Json[]): Json {
  switch (template[0]) {
    case 'value': return template[1];
    case 'object': return Object.fromEntries(template[1].map(([k,v])=>[k,materialize(v,input,responses)]));
    case 'array': return template[1].map(v=>materialize(v,input,responses));
    case 'bind': {
      const b = template[1];
      if (b.kind === 'input') return input[b.name];
      const v = at(responses[b.step],b.path);
      if (v === undefined) return fail('EMPTY_MATCH');
      if (typeof v !== 'string' || !BINDING.test(v) || /[^A-Za-z0-9._~:/@-]/.test(v) || v.includes('..')) return fail('INVALID_BINDING');
      return v;
    }
  }
}
export function waitUntil(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new RunError('TIMEOUT'));
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const stop = () => { clearTimeout(timer); reject(new RunError('TIMEOUT')); };
    const timer = setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},ms);
    signal.addEventListener('abort',stop,{once:true});
  });
}
export function isInvalidJsonError(error: unknown): boolean {
  return error instanceof SyntaxError || error instanceof TypeError || (error instanceof RunError && error.message==='BYTE_LIMIT');
}
async function cancelStream(stream: {cancel(): Promise<void>} | null) {
  try { await stream?.cancel(); }
  catch (error) { if (!(error instanceof TypeError || (error instanceof DOMException && error.name==='AbortError'))) throw error; }
}
export async function readCapped(stream: ReadableStream<Uint8Array> | null, cap: number): Promise<{ text: string; bytes: number }> {
  if (!stream) return {text:'',bytes:0};
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > cap) {
        await cancelStream(reader);
        return fail('BYTE_LIMIT');
      }
      text += decoder.decode(value,{stream:true});
    }
    return {text:text+decoder.decode(),bytes};
  } finally { reader.releaseLock(); }
}
export async function executeWorkflow(spec: WorkflowSpec, input: unknown, options: ExecuteOptions = {}): Promise<WorkflowRunResult> {
  const steps: StepResult[] = [];
  if (!validateInput(spec,input)) return {ok:false,error:'INVALID_INPUT',steps};
  const budget = performance.now()+12_000;
  const responses: Json[] = [];
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  let previousStart = -Infinity;
  try {
    for (const [index,step] of spec.steps.entries()) {
      const report: StepResult = { step:index,elapsedMs:0,decodedBytes:0 };
      const start = performance.now();
      steps.push(report);
      const remaining = budget-start;
      if (remaining <= 0) fail('TIMEOUT');
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<never>((_,reject)=>{timer=setTimeout(()=>{reject(new RunError('TIMEOUT'));controller.abort();},Math.min(8_000,remaining));});
      try {
        const job = async () => {
          const url = new URL(step.origin);
          if (url.origin !== step.origin || !((url.protocol === 'https:' && !url.port) || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))) return fail('INVALID_DESTINATION');
          url.pathname = '/' + step.path.map(part=>{
            const value = materialize(part,input,responses);
            if (typeof value !== 'string' || value === '.' || value.includes('..') || /[\\/%]/.test(value)) return fail('INVALID_PATH');
            return encodeURIComponent(value);
          }).join('/');
          for (const [k,v] of step.query) url.searchParams.append(k,String(materialize(v,input,responses)));
          const body = step.body === undefined ? undefined : JSON.stringify(materialize(step.body,input,responses));
          if (step.method !== 'GET' && step.method !== 'POST') return fail('INVALID_METHOD');
          for (let remaining = previousStart+spec.minSpacingMs-performance.now(); remaining > 0; remaining = previousStart+spec.minSpacingMs-performance.now())
            await waitUntil(Math.ceil(remaining),controller.signal);
          await options.beforeRequest?.(controller.signal);
          if (controller.signal.aborted) return fail('TIMEOUT');
          previousStart = performance.now();
          const r = await fetchFn(url.href,{method:step.method,redirect:'manual',credentials:'omit',headers:{accept:'application/json','user-agent':USER_AGENT,...(body === undefined ? {} : {'content-type':'application/json'})},body,signal:controller.signal});
          report.status = r.status;
          if (controller.signal.aborted || r.status !== 200 || !JSON_MIME.test(r.headers.get('content-type') ?? '')) {
            await cancelStream(r.body);
            if (controller.signal.aborted) return fail('TIMEOUT');
            return fail(r.status !== 200 ? `UPSTREAM_HTTP_${r.status}` : 'NON_JSON_RESPONSE');
          }
          const {text,bytes} = await readCapped(r.body,2_000_000);
          report.decodedBytes = bytes;
          try { return JSON.parse(text) as Json; } catch (error) { if (!(error instanceof SyntaxError)) throw error; return fail('INVALID_JSON'); }
        };
        const response = await Promise.race([job(),deadline]);
        for (const check of spec.identityChecks ?? []) if (check.step === index) {
          const expected = at(responses[check.sourceStep],check.sourcePath);
          if (typeof expected !== 'string' || at(response,check.responsePath) !== expected) fail('RECORD_MISMATCH');
        }
        responses.push(response);
      } finally { clearTimeout(timer); report.elapsedMs= Math.round(performance.now()-start); }
    }
    const last = responses.at(-1);
    const invalidTransforms: string[] = [];
    const output: Record<string,Json> = Object.fromEntries(Object.entries(spec.outputs).flatMap(([k,s])=>{
      const field = at(last,s.path);
      if (field === undefined) return [];
      if (s.transform === 'length' && !Array.isArray(field)) { invalidTransforms.push(k); return []; }
      return [[k,s.transform === 'length' ? (field as Json[]).length : field]];
    }));
    const contract = checkDrift(output,spec.outputSchema,options.expected);
    for (const k of invalidTransforms) {
      const issue=contract.breaking.find(b=>b.path.length===1 && b.path[0]===k);
      if (issue) issue.code='TYPE_MISMATCH';
    }
    if (!contract.ok) return {ok:false,error:'DRIFT',steps,contract};
    return {ok:true,steps,output,contract};
  } catch (e) {
    const error = e instanceof RunError ? e.message : 'UPSTREAM_FAILURE';
    const contract: DriftReport | undefined = error === 'EMPTY_MATCH' ? {ok:false,breaking:[{code:'EMPTY_MATCH',path:[]}],additive:[],parity:'not_checked'} : undefined;
    return {ok:false,steps,error,...(contract ? {contract} : {})};
  }
}
