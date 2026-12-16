import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileRecorded, readJson } from '../packages/cli/src/fixtures.js';
import { executeWorkflow } from '../packages/compiler/src/index.js';

for(const [id,term,key] of [['usaspending-top-contract','Lockheed','keyword'],['crates-package-detail','clap','query']] as const) {
  await test(`live held-out ${id} / ${term} matches the independently recorded browser DOM`,{skip:process.env.SITE2API_LIVE!=='1'},async()=>{
    const spec=await compileRecorded(id);
    const ledger=await readJson('fixtures/benchmarks/paired-runs.json');
    const row=ledger.rows.find((r:{workflowId:string;input:Record<string,string>})=>r.workflowId===id && r.input[key]===term);
    assert(row);
    const bundled=await readJson(`packages/worker/src/workflows/${id}.json`);
    assert.deepEqual(bundled,spec);
    const result=await executeWorkflow(spec,{[key]:term},{expected:row.observed});
    assert(result.ok,JSON.stringify(result));assert.equal(result.contract.parity,'matched');
    process.stdout.write(`${id} ${term}: ${JSON.stringify(result.output)}\n`);
  });
}
