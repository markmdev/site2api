import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { compileHar, decodeWorkflowSpec, executeWorkflow, generateFiles, generateZip, workflowDigest } from '@site2api/compiler';
import type { Selection } from '@site2api/compiler';
import { readJson, regenerateFixtures } from './fixtures.js';

async function main() {
  const [command,...args]=process.argv.slice(2);
  if (command==='capture-fixtures' && !args.length) return regenerateFixtures();
  if (command==='compile') {
    const {values,positionals}=parseArgs({args,allowPositionals:true,options:{out:{type:'string'},zip:{type:'string'},selection:{type:'string'},'second-har':{type:'string'}}});
    if (positionals.length!==1 || !values.out) throw new Error('Usage: compile <harPath> --out <dir> [--zip <zipPath>] [--selection <jsonPath>] [--second-har <harPath>]');
    const selection: Selection=values.selection ? await readJson(values.selection) : {outputs:{}};
    const result=await compileHar(await readJson(positionals[0]),selection,values['second-har'] ? await readJson(values['second-har']) : undefined);
    if (!result.ok) { process.stdout.write(JSON.stringify(result,null,2)+'\n'); process.exitCode=2; return; }
    for (const [path,text] of Object.entries(generateFiles(result.spec))) {
      const dest=join(values.out,path);
      await mkdir(dirname(dest),{recursive:true});
      await writeFile(dest,text);
    }
    if (values.zip) { await mkdir(dirname(values.zip),{recursive:true}); await writeFile(values.zip,generateZip(result.spec)); }
    process.stdout.write(JSON.stringify({ok:true,workflowDigest:result.spec.workflowDigest,diagnostics:result.diagnostics},null,2)+'\n');
    return;
  }
  if (command==='verify') {
    const {values,positionals}=parseArgs({args,allowPositionals:true,options:{input:{type:'string'},live:{type:'boolean'},'expected-dom':{type:'string'}}});
    if (positionals.length!==1 || !values.input) throw new Error('Usage: verify <specOrDir> --input <json> [--live] [--expected-dom <json>]');
    const path=positionals[0];
    const folder=(await stat(path)).isDirectory();
    const text=await readFile(folder ? join(path,'workflow.spec.json') : path,'utf8');
    const spec=decodeWorkflowSpec(JSON.parse(text));
    if (spec.workflowDigest!==await workflowDigest(spec)) throw new Error('Workflow digest did not match.');
    if (!values.live && spec.steps.some(s=>new URL(s.origin).hostname!=='127.0.0.1')) throw new Error('Use --live to confirm requests to public upstream services.');
    const result=await executeWorkflow(spec,JSON.parse(values.input),{expected:values['expected-dom'] ? JSON.parse(values['expected-dom']) : undefined});
    process.stdout.write(JSON.stringify({...result,workflowDigest:spec.workflowDigest},null,2)+'\n');
    if (!result.ok) process.exitCode=2;
    return;
  }
  throw new Error('Usage: site2api <compile | verify | capture-fixtures>');
}
await main().catch(e=>{process.stderr.write(`Site2API: ${e instanceof Error ? e.message : 'Unexpected error'}\n`);process.exitCode=1;});
