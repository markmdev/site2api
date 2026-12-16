import { identifier, safePath } from './redactor.js';
import type { Json, Schema, Step, Template, WorkflowSpec } from './types.js';

const record = (v:unknown):v is Record<string,unknown> => v !== null && typeof v==='object' && !Array.isArray(v);
export const isJson = (v:unknown,depth=0):v is Json => depth<=64 && (v===null || typeof v==='string' || typeof v==='boolean' || (typeof v==='number' && Number.isFinite(v)) || (Array.isArray(v) && v.every(x=>isJson(x,depth+1))) || (record(v) && Object.values(v).every(x=>isJson(x,depth+1))));
const strId = (v:unknown):v is string => typeof v==='string' && identifier(v);
const index = (v:unknown):v is number => typeof v==='number' && Number.isSafeInteger(v) && v>=0;
const path = (v:unknown) => Array.isArray(v) && safePath(v);
function schema(v:unknown, depth=0):v is Schema {
  return depth<=40 && record(v)
    && (v.type===undefined || ['null','boolean','number','string','array','object'].includes(String(v.type)))
    && (v.anyOf===undefined || (Array.isArray(v.anyOf) && v.anyOf.length>0 && v.anyOf.every(x=>schema(x,depth+1))))
    && (v.properties===undefined || (record(v.properties) && Object.entries(v.properties).every(([k,x])=>strId(k) && schema(x,depth+1))))
    && (v.required===undefined || (Array.isArray(v.required) && v.required.every(strId)))
    && (v.items===undefined || schema(v.items,depth+1))
    && (v.additionalProperties===undefined || v.additionalProperties===false)
    && (v.$schema===undefined || v.$schema==='https://json-schema.org/draft/2020-12/schema');
}
function template(v:unknown, step:number, inputs:string[],depth=0):v is Template {
  if (depth>40 || !Array.isArray(v) || v.length!==2) return false;
  const [kind,value]=v;
  if (kind==='value') return isJson(value);
  if (kind==='array') return Array.isArray(value) && value.every(x=>template(x,step,inputs,depth+1));
  if (kind==='object') return Array.isArray(value) && value.every(p=>Array.isArray(p) && p.length===2 && path([p[0]]) && typeof p[0]==='string' && template(p[1],step,inputs,depth+1));
  if (kind!=='bind' || !record(value)) return false;
  if (value.kind==='input') return strId(value.name) && inputs.includes(value.name);
  return value.kind==='step' && index(value.step) && value.step<step && path(value.path)
    && (value.selectIndex===undefined || (index(value.selectIndex) && typeof value.sortRule==='string' && Boolean(value.sortRule.trim())));
}
function step(v:unknown,i:number,inputs:string[]):v is Step {
  return record(v) && typeof v.origin==='string' && (v.method==='GET' || v.method==='POST')
    && Array.isArray(v.path) && v.path.every(p=>template(p,i,inputs))
    && Array.isArray(v.query) && v.query.every(p=>Array.isArray(p) && p.length===2 && typeof p[0]==='string' && path([p[0]]) && template(p[1],i,inputs))
    && (v.method==='GET' ? v.body===undefined : template(v.body,i,inputs));
}
function isSpec(v:unknown):v is WorkflowSpec {
  if (!record(v) || v.version!==1 || !strId(v.id) || !strId(v.toolName) || typeof v.workflowDigest!=='string' || !/^[a-f0-9]{64}$/.test(v.workflowDigest)
    || !Array.isArray(v.inputs) || !v.inputs.every(strId) || new Set(v.inputs).size!==v.inputs.length || !index(v.minSpacingMs) || v.minSpacingMs>8_000) return false;
  const inputs=v.inputs;
  return Array.isArray(v.steps) && v.steps.length>0 && v.steps.every((s,i)=>step(s,i,inputs)) && record(v.outputs) && Object.keys(v.outputs).length>0
    && Object.entries(v.outputs).every(([k,s])=>strId(k) && record(s) && path(s.path) && (s.transform===undefined || s.transform==='length'))
    && (v.identityChecks === undefined || (Array.isArray(v.identityChecks) && v.identityChecks.every(c => record(c) && index(c.step) && c.step < (v.steps as unknown[]).length && index(c.sourceStep) && c.sourceStep < c.step && path(c.sourcePath) && path(c.responsePath))))
    && (v.requestInputs === undefined || (Array.isArray(v.requestInputs) && v.requestInputs.every(c => record(c) && index(c.step) && c.step < (v.steps as unknown[]).length && strId(c.name) && inputs.includes(c.name) && index(c.captureGroup) && Array.isArray(c.position) && (c.position[0] === 'body' ? path(c.position.slice(1)) : ['path','query'].includes(c.position[0]) && c.position.length === 2 && index(c.position[1])))))
    && schema(v.outputSchema) && v.outputSchema.type==='object';
}
export function decodeWorkflowSpec(v:unknown):WorkflowSpec {
  if (!isSpec(v)) throw new Error('Invalid WorkflowSpec');
  return v;
}
