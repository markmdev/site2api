import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compileHar } from '../../compiler/src/graph.js';
import { executeWorkflow } from '../../compiler/src/executor.js';
import type { Json } from '../../compiler/src/types.js';
import { captureFixtures, paceCrates, sources } from './capture.js';
import type { WorkflowId } from './capture.js';

export async function readJson(file: string) {
  const text=await readFile(file,'utf8');
  if (text.length>100_000_000) throw new Error('JSON input exceeds the capture size limit.');
  try {return JSON.parse(text);} catch (error) {if (!(error instanceof SyntaxError)) throw error; throw new Error('Malformed JSON input.');}
}
export async function compileRecorded(id: WorkflowId, root='fixtures') {
  const [a,b]=sources[id].terms;
  const file=(term:string)=>readJson(join(root,'har',`${id}-${term.toLowerCase()}.har`));
  const result=await compileHar(await file(a),await readJson(join(root,'har',`${id}.selection.json`)),await file(b));
  if (!result.ok) throw new Error(JSON.stringify(result.refusal));
  return result.spec;
}
export async function regenerateFixtures() {
  const dest='packages/worker/src/workflows';
  await mkdir(dest,{recursive:true});
  const specs=new Map<WorkflowId,Awaited<ReturnType<typeof compileRecorded>>>();
  await captureFixtures('fixtures',async(id,term,dom:Record<string,Json>)=>{
    let spec=specs.get(id);
    if (!spec) {
      spec=await compileRecorded(id);
      specs.set(id,spec);
      await writeFile(join(dest,`${id}.json`),JSON.stringify(spec,null,2)+'\n');
    }
    const at=new Date().toISOString();
    const start=performance.now();
    const result=await executeWorkflow(spec,{[sources[id].input]:term},{expected:dom,...(id==='crates-package-detail' ? {beforeRequest:paceCrates} : {})});
    const measurement={at,elapsedMs:Math.round(performance.now()-start),requestStarts:result.steps.filter(s=>s.status!==undefined).length,decodedBytes:result.steps.reduce((n,s)=>n+s.decodedBytes,0),workflowDigest:spec.workflowDigest,...result};
    process.stderr.write(`${id} ${term}: ${JSON.stringify(measurement)}\n`);
    return measurement;
  });
  const ledger=await readJson('fixtures/benchmarks/paired-runs.json');
  if (ledger.rows.some((r:{compiled?:{ok:boolean}})=>!r.compiled?.ok)) throw new Error('One or more captured browser pairs did not match compiled replay. See benchmark ledger.');
}
