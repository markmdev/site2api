import { parseHar } from './har-parser.js';
import type { Parsed } from './har-parser.js';
import { credentialFragments, identifier, privateField, safePath, sensitive } from './redactor.js';
import { at, canonical, inferSchema, workflowDigest } from './schema.js';
import type { Binding, CandidateBinding, CompileRefusal, CompileResult, HarArchive, Json, OutputSelection, Path, Position, Selection, Step, Template, WorkflowSpec } from './types.js';

class Refused extends Error {
  constructor(readonly refusal: CompileRefusal) { super(refusal.code); }
}
function refuse(code: CompileRefusal['code'], message: string, candidates?: CandidateBinding[]): never {
  throw new Refused({ code, message, ...(candidates ? { candidates } : {}) });
}
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
function leaves(value: Json | undefined, path: Path = [], out: [Path, Json][] = []): [Path, Json][] {
  if (path.length > 36 || out.length > 100_000) refuse('INVALID_CAPTURE', 'Capture exceeds structural limits.');
  if (Array.isArray(value)) value.forEach((v,i) => leaves(v, [...path,i], out));
  else if (value !== null && typeof value === 'object') Object.entries(value).forEach(([k,v]) => leaves(v, [...path,k], out));
  else if (value !== undefined) out.push([path,value]);
  return out;
}
const segments = (p: Parsed) => p.url.pathname.slice(1).split('/').map(decodeURIComponent);
const query = (p: Parsed) => [...p.url.searchParams];
const positions = (p: Parsed): [Position, Json][] => [
  ...segments(p).map((v,i): [Position, Json] => [['path',i],v]),
  ...query(p).map(([,v],i): [Position, Json] => [['query',i],v]),
  ...leaves(p.body).map(([k,v]): [Position, Json] => [['body',...k],v]),
];
const causal = (p: Parsed, target: Parsed) => {
  const start = Date.parse(p.entry.startedDateTime ?? '');
  const next = Date.parse(target.entry.startedDateTime ?? '');
  return Number.isFinite(start) && Number.isFinite(next) && (p.entry.time ?? -1) >= 0 ? start + p.entry.time! <= next && p.index !== target.index : p.index < target.index;
};
const eligible = (p: Parsed) => p.diagnostic.classification === 'candidate_json_api';
const identity = (v: Json) => typeof v === 'string' && /^[A-Za-z0-9._~:/@-]{3,160}$/.test(v) && /[A-Za-z]/.test(v) && !/^\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?(?:T|$)/.test(v) && !v.includes('..');
const arrayIndex = (path: Path) => path.find((part): part is number => typeof part === 'number');
const comparable = (a: Parsed, b: Parsed) => a.url.origin === b.url.origin && a.entry.request.method === b.entry.request.method && segments(a).length === segments(b).length && same(query(a).map(([k])=>k),query(b).map(([k])=>k)) && same(positions(a).map(([k])=>k), positions(b).map(([k])=>k));
const supportedOrigin = (url: URL) => (url.protocol === 'https:' && !url.port) || (url.protocol === 'http:' && url.hostname === '127.0.0.1');
export function selectedValue(response: Json | undefined, selection: OutputSelection): Json | undefined {
  const result = at(response, selection.path);
  return selection.transform === 'length' ? Array.isArray(result) ? result.length : undefined : result;
}

export async function compileHar(archive: HarArchive, selection: Selection, paired?: HarArchive): Promise<CompileResult> {
  const diagnostics: CompileResult['diagnostics'] = { requests: [] };
  try {
    const all = parseHar(archive);
    diagnostics.requests = all.map(p => p.diagnostic);
    const second = paired ? parseHar(paired) : undefined;
    if (second) diagnostics.pairedRequests = second.map(p => p.diagnostic);
    const credentials = new Set<string>();
    for (const row of [...all,...(second ?? [])]) {
      const values = [...row.url.searchParams].filter(([name])=>sensitive(name)).map(([,value])=>value);
      values.push(row.url.username,row.url.password);
      for (const header of [...(row.entry.request.headers ?? []),...(row.entry.response.headers ?? [])]) if (sensitive(header.name)) values.push(header.value);
      for (const cookie of [...(row.entry.request.cookies ?? []),...(row.entry.response.cookies ?? [])]) if (cookie && typeof cookie==='object' && 'value' in cookie && typeof cookie.value==='string') values.push(cookie.value);
      for (const value of values) for (const fragment of credentialFragments(value)) {
        if (credentials.size>=20_000) refuse('INVALID_CAPTURE','Capture exceeds redaction limits.');
        credentials.add(fragment);
      }
    }
    const outputEntries = Object.entries(selection?.outputs ?? {});
    const id = selection?.id ?? 'compiled-workflow';
    const toolName = selection?.toolName ?? 'run_workflow';
    if (!identifier(id) || !identifier(toolName) || !outputEntries.length || outputEntries.some(([name, s]) => !identifier(name) || privateField(name) || !safePath(s?.path) || (s.transform !== undefined && s.transform !== 'length')))
      refuse('NO_MATCHING_OUTPUT', 'Select named non-sensitive scalar outputs, or array lengths, at structured JSON paths.');
    const anchor = (rows: Parsed[], idx?: number) => {
      if (idx !== undefined) {
        const chosen = rows[idx];
        if (!chosen) refuse('NO_MATCHING_OUTPUT', 'The selected target entry does not exist.');
        if (chosen.auth) refuse('AUTH_REQUIRED', 'The selected request uses authentication or session state.');
        if (chosen.missing) refuse('MISSING_BODIES', chosen.diagnostic.reason);
      }
      const targets = rows.filter(p => eligible(p) && (idx === undefined || p.index === idx) && outputEntries.every(([,s]) => selectedValue(p.response,s) !== undefined));
      if (!targets.length) {
        if (rows.some(p => (idx === undefined || idx === p.index) && p.missing)) refuse('MISSING_BODIES', 'Re-record the full browser context with response content included.');
        refuse('NO_MATCHING_OUTPUT', 'No successful JSON entry contains the selected output paths.');
      }
      if (targets.length > 1) refuse('AMBIGUOUS_BINDING', 'Multiple JSON entries match the outputs. Select the intended target entry.');
      return targets[0];
    };
    const target = anchor(all, selection.targetEntry);
    const pairTarget = second ? anchor(second, selection.pairedTargetEntry) : undefined;
    const steps: Step[] = [];
    const inputs = new Set<string>();
    const compiled = new Map<number, { index: number; pair?: number }>();
    const unusedInputs = new Set(selection.inputs ?? []);
    const unusedSelections = new Set(selection.selections ?? []);
    const spacing = selection.minSpacingMs ?? 0;
    if (!Number.isInteger(spacing) || spacing < 0 || spacing > 8_000) refuse('INVALID_CAPTURE', 'Invalid workflow pacing.');

    function compile(p: Parsed, q?: Parsed): number {
      const existing = compiled.get(p.index);
      if (existing) {
        if (existing.pair !== q?.index) refuse('AMBIGUOUS_BINDING', 'The same source entry maps to different paired entries.');
        return existing.index;
      }
      if (p.auth || q?.auth) refuse('AUTH_REQUIRED', 'A retained request uses authentication or session state.');
      if (p.missing || q?.missing) refuse('MISSING_BODIES', 'A retained request has no embedded JSON. Re-record with response content included.');
      if ([p, ...(q ? [q] : [])].some(r => r.entry.response.status < 200 || r.entry.response.status >= 300)) refuse('NO_MATCHING_OUTPUT', 'A retained request did not succeed.');
      const method = p.entry.request.method.toUpperCase();
      if ((method !== 'GET' && method !== 'POST') || (method === 'POST' && (!selection.readonlyPostEntries?.includes(p.index) || p.body === undefined)) || p.invalidBody || q?.invalidBody || (method === 'GET' && p.body !== undefined))
        refuse('UNSUPPORTED_MUTATION', 'Only GET and explicitly confirmed read-only JSON POST requests are supported.');
      if (p.body !== undefined && (leaves(p.body).some(([path]) => path.some(k => typeof k === 'string' && sensitive(k))))) refuse('AUTH_REQUIRED', 'Sensitive request body fields cannot be replayed.');
      if (p.body !== undefined && (/graphql/i.test(p.url.pathname) || leaves(p.body).some(([,v]) => typeof v === 'string' && /^\s*(mutation|subscription)\b/i.test(v)))) refuse('UNSUPPORTED_MUTATION', 'GraphQL and mutation documents are not supported.');
      if (!supportedOrigin(p.url) || p.url.hash || (q && !comparable(p,q))) refuse('NO_MATCHING_OUTPUT', 'The retained request does not have a supported matching HTTP structure.');
      const pairPositions = q ? new Map(positions(q).map(([pos,v]) => [canonical(pos),v])) : undefined;
      const prior = all.filter(r => eligible(r) && causal(r,p));
      const pairPrior = q && second ? second.filter(r => eligible(r) && causal(r,q)) : [];
      const sourceLeaves = prior.map(r => [r, leaves(r.response).filter(([path,v]) => safePath(path) && identity(v))] as const);
      const mapped = new Map<string, Template>();
      for (const [pos,value] of positions(p)) {
        const key = canonical(pos);
        const pairedValue = pairPositions?.get(key);
        const explicit = selection.inputs?.filter(i => i.entry === p.index && same(i.position,pos)) ?? [];
        if (explicit.length > 1) refuse('AMBIGUOUS_BINDING','More than one input is assigned to a request position.');
        const select = selection.selections?.filter(i => i.targetEntry === p.index && same(i.position,pos)) ?? [];
        let bound: Binding | undefined;
        if (select.some(s=>all[s.sourceEntry]?.missing)) refuse('MISSING_BODIES','The confirmed predecessor has no embedded JSON. Re-record with response content included.');
        if (!explicit.length && identity(value) && (!q || pairedValue !== value || select.length)) {
          const offers = sourceLeaves.flatMap(([r,items]) => items.flatMap(([path,v]) => {
            if (value !== v) return [];
            const pairs = q ? pairPrior.filter(other => comparable(r,other) && at(other.response,path) === pairedValue && identity(pairedValue!)) : [undefined];
            const row = arrayIndex(path);
            return pairs.map(other => ({ other, candidate: { targetEntry: p.index, position: pos, sourceEntry: r.index, sourcePath: path, ...(row === undefined ? {} : { selectIndex: row }) } }));
          }));
          const choices = select.length ? offers.filter(({candidate: c}) => select.some(s => c.sourceEntry === s.sourceEntry && same(c.sourcePath,s.sourcePath) && c.selectIndex === s.selectIndex && (c.selectIndex === undefined || Boolean(s.sortRule?.trim())))) : offers;
          if ((offers.length > 1 || offers.some(o => o.candidate.selectIndex !== undefined) || select.length) && (choices.length !== 1 || select.length !== 1))
            refuse('AMBIGUOUS_BINDING', 'Confirm a source field and, for array rows, its index and ordering rule.', offers.map(o=>o.candidate));
          if (choices.length === 1) {
            const {candidate,other} = choices[0];
            if (select[0]) unusedSelections.delete(select[0]);
            bound = { kind: 'step', step: compile(all[candidate.sourceEntry],other), path: candidate.sourcePath, ...(candidate.selectIndex === undefined ? {} : {selectIndex:candidate.selectIndex,sortRule:select[0].sortRule}) };
          }
        }
        if (!bound && (explicit.length || (q && !same(value,pairedValue)))) {
          if (!explicit.length && (pos[0] === 'path' || prior.some(r => r.missing))) {
            if (prior.some(r => r.missing)) refuse('MISSING_BODIES', 'A possible predecessor is missing its JSON; re-record with content included.');
            refuse('AMBIGUOUS_BINDING', 'A changing path segment requires an explicit input or verified predecessor.');
          }
          const name = explicit[0]?.name ?? (pos[0] === 'query' ? query(p)[pos[1]][0] : [...pos].reverse().find(k => typeof k === 'string' && k !== 'body') ?? '');
          if (!identifier(String(name)) || privateField(String(name)) || typeof value !== 'string' || (q && typeof pairedValue !== 'string')) refuse('INVALID_CAPTURE', 'Only explicitly named, non-sensitive string inputs are supported.');
          if (explicit[0]) unusedInputs.delete(explicit[0]);
          inputs.add(String(name)); bound = { kind: 'input', name: String(name) };
        }
        mapped.set(key,bound ? ['bind',bound] : ['value',value]);
      }
      if (query(p).some(([name]) => !safePath([name])) || leaves(p.body).some(([path]) => !safePath(path))) refuse('INVALID_CAPTURE', 'The request contains unsafe field names.');
      const buildBody = (v: Json, path: Path): Template => Array.isArray(v) ? ['array',v.map((part,i)=>buildBody(part,[...path,i]))] : v !== null && typeof v === 'object' ? ['object',Object.entries(v).map(([k,part]): [string,Template]=>[k,buildBody(part,[...path,k])])] : mapped.get(canonical(['body',...path]))!;
      const index = steps.push({ origin: p.url.origin, method, path: segments(p).map((_,i)=>mapped.get(canonical(['path',i]))!), query: query(p).map(([k],i)=>[k,mapped.get(canonical(['query',i]))!]), ...(p.body === undefined ? {} : {body:buildBody(p.body,[])}) }) - 1;
      p.diagnostic.included = true; if (q) q.diagnostic.included = true;
      compiled.set(p.index,{index,pair:q?.index});
      return index;
    }
    compile(target,pairTarget);
    if (unusedInputs.size || unusedSelections.size) refuse('AMBIGUOUS_BINDING', 'At least one supplied binding did not match the retained graph.');
    const samples = [target,...(pairTarget ? [pairTarget] : [])].map(p=>Object.fromEntries(outputEntries.map(([name,s])=>[name,selectedValue(p.response,s)!])));
    if (samples.some(sample=>Object.values(sample).some(v=>v !== null && typeof v === 'object'))) refuse('NO_MATCHING_OUTPUT','Project scalar fields or array lengths instead of raw response subtree data.');
    if (!selection.reviewConstants) refuse('REVIEW_REQUIRED','Review and confirm retained request constants before export.');
    const definition = {version:1 as const,id,toolName,steps,inputs:[...inputs].sort(),outputs:Object.fromEntries(outputEntries.map(([k,s])=>[k,{path:s.path,...(s.transform ? {transform:s.transform} : {})}])),outputSchema:{$schema:'https://json-schema.org/draft/2020-12/schema',...inferSchema(samples),additionalProperties:false as const},minSpacingMs:spacing};
    const persisted=canonical(definition);
    if ([...credentials].some(value=>persisted.includes(value) || persisted.includes(JSON.stringify(value).slice(1,-1)))) refuse('AUTH_REQUIRED','A retained definition value overlaps captured credentials. Remove sensitive capture material and re-record.');
    const spec: WorkflowSpec = {...definition,workflowDigest:await workflowDigest(definition)};
    for (const report of [diagnostics.requests,diagnostics.pairedRequests ?? []]) for (const row of report) if (row.classification === 'candidate_json_api' && !row.included && row.reason.startsWith('Embedded')) row.reason = 'JSON call excluded: not on the selected output dependency graph.';
    return {ok:true,spec,diagnostics};
  } catch (error) {
    if (error instanceof Refused) return {ok:false,refusal:error.refusal,diagnostics};
    if (error instanceof TypeError || error instanceof RangeError || error instanceof SyntaxError || error instanceof URIError || (error instanceof Error && error.message === 'INVALID_CAPTURE')) return {ok:false,refusal:{code:'INVALID_CAPTURE',message:'Malformed or oversized HAR or selection.'},diagnostics};
    throw error;
  }
}
