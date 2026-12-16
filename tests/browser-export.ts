import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { compileRecorded, readJson } from '../packages/cli/src/fixtures.js';
import { generateZip } from '../packages/compiler/src/index.js';
import { loopback } from './support.js';

const artifact=await build({entryPoints:['packages/compiler/src/index.ts'],bundle:true,platform:'browser',format:'iife',globalName:'Site2API',write:false});
const base=await loopback((_,res)=>res.writeHead(200,{'content-type':'text/html'}).end('<title>Site2API local verification</title>'));
const modulePath=process.env.PLAYWRIGHT_MODULE ?? join(homedir(),'.cache/page-pictures/packages/node_modules/playwright/index.mjs');
let browser;
try {
  const {chromium}=await import(pathToFileURL(modulePath).href);
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage();
  await page.goto(base.origin);
  let network=0;
  await page.route('**/*',async (route:{abort():Promise<void>})=>{network++;await route.abort();});
  await page.addScriptTag({content:artifact.outputFiles[0].text});
  for(const [id,a,b] of [['usaspending-top-contract','nasa','spacex'],['crates-package-detail','serde','tokio']] as const) {
    const read=(suffix:string)=>readJson(`fixtures/har/${id}${suffix}`);
    const data={first:await read(`-${a}.har`),second:await read(`-${b}.har`),selection:await read('.selection.json')};
    const actual=await page.evaluate(async ({first,second,selection}:typeof data)=>{
      const compiler=(globalThis as typeof globalThis & {Site2API:typeof import('../packages/compiler/src/index.js')}).Site2API;
      const compiled=await compiler.compileHar(first,selection,second);
      if (!compiled.ok) throw new Error(compiled.refusal.code);
      const blob=new Blob([compiler.generateZip(compiled.spec)],{type:'application/zip'});
      const sum=new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()));
      return {digest:compiled.spec.workflowDigest,zipDigest:Array.from(sum,b=>b.toString(16).padStart(2,'0')).join('')};
    },data);
    const spec=await compileRecorded(id);
    assert.equal(actual.digest,spec.workflowDigest);
    assert.equal(actual.zipDigest,createHash('sha256').update(generateZip(spec)).digest('hex'));
    process.stdout.write(`${id} browser == Node: workflow ${actual.digest}, ZIP SHA-256 ${actual.zipDigest}\n`);
  }
  assert.equal(network,0);
  process.stdout.write(`Chromium ${browser.version()}: 2 identical ZIPs; 0 network attempts after loading local verification page\n`);
} finally { await browser?.close(); await base.close(); }
