import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { USER_AGENT } from '../../compiler/src/executor.js';
import type { HarArchive, HarEntry, Json, Selection } from '../../compiler/src/types.js';

const US = 'usaspending-top-contract';
const CRATES = 'crates-package-detail';
export const sources = {
  [US]: { terms:['NASA','SpaceX','Lockheed'], input:'keyword', toolName:'top_contract' },
  [CRATES]: { terms:['serde','tokio','clap'], input:'query', toolName:'crate_detail' },
} as const;
export type WorkflowId = keyof typeof sources;
const usSearch = 'https://api.usaspending.gov/api/v2/search/spending_by_award/';
const cratesSearch = 'https://crates.io/api/v1/crates';
const write = (path: string,data: unknown) => writeFile(path,JSON.stringify(data,null,2)+'\n');
let nextCrates = 0;
let gate = Promise.resolve();
export function paceCrates(): Promise<void> {
  const turn = gate.then(async()=>{await delay(Math.max(0,nextCrates-Date.now()));nextCrates=Date.now()+1_100;});
  gate=turn;
  return turn;
}

export async function captureFixtures(root: string, pair: (id: WorkflowId, term: string, dom: Record<string,Json>) => Promise<object>): Promise<void> {
  const playwright = process.env.PLAYWRIGHT_MODULE ?? join(homedir(),'.cache/page-pictures/packages/node_modules/playwright/index.mjs');
  const {chromium} = await import(pathToFileURL(playwright).href);
  const browser = await chromium.launch({headless:true});
  const temp = await mkdtemp(join(tmpdir(),'site2api-capture-'));
  const book: object[] = [];
  const names = Object.keys(sources) as WorkflowId[];
  const browserVersion = browser.version();
  try {
    await mkdir(join(root,'har'),{recursive:true});
    await mkdir(join(root,'benchmarks'),{recursive:true});
    for (const id of names) {
      const config = sources[id];
      const isUs = id === US;
      const selection: Selection = {
        id,toolName:config.toolName,targetEntry:1,pairedTargetEntry:1,reviewConstants:true,
        inputs:[{name:config.input,entry:0,position:isUs ? ['body','filters','keywords',0] : ['query',3]}],
        readonlyPostEntries:isUs ? [0] : [],minSpacingMs:isUs ? 0 : 1_100,
        outputs:isUs ? {awardId:{path:['generated_unique_award_id']},piid:{path:['piid']},potentialAwardAmount:{path:['base_and_all_options']}} : {crate:{path:['crate','id']},versionCount:{path:['crate','num_versions']}},
        identityChecks:[{entry:1,sourceEntry:0,sourcePath:isUs ? ['results',0,'generated_internal_id'] : ['crates',0,'id'],responsePath:isUs ? ['generated_unique_award_id'] : ['crate','id']}],
        selections:[{targetEntry:1,position:['path',3],sourceEntry:0,pairedSourceEntry:0,sourcePath:isUs ? ['results',0,'generated_internal_id'] : ['crates',0,'id'],selectIndex:0,sortRule:isUs ? 'First contract by Award Amount descending, as shown in search.' : 'First result in upstream relevance order.'}],
      };
      await write(join(root,'har',`${id}.selection.json`),selection);
      for (const [i,term] of config.terms.entries()) {
        const at = new Date().toISOString();
        const raw = join(temp,'record.har');
        const context = await browser.newContext({recordHar:{path:raw,content:'embed',mode:'full'},...(isUs ? {} : {userAgent:USER_AGENT,serviceWorkers:'block'})});
        let starts=0, failed=0;
        let counting=true;
        let observed: Record<string,Json>;
        let searchUrl: string;
        let detailUrl: string;
        let browserMs: number;
        const onRequest = (r: {url(): string})=>{if(counting && r.url().startsWith('https:')) starts++;};
        const onFailure = (r: {url(): string})=>{if(counting && r.url().startsWith('https:')) failed++;};
        context.on('request',onRequest); context.on('requestfailed',onFailure);
        if (!isUs) await context.route('https://crates.io/api/**',async (route: {continue():Promise<void>})=>{await paceCrates();await route.continue();});
        const page = await context.newPage();
        const start=performance.now();
        try {
          if (isUs) {
            await page.goto('https://www.usaspending.gov/search',{waitUntil:'domcontentloaded'});
            await page.getByPlaceholder('Search using keywords...').fill(term);
            await page.getByRole('button',{name:'Add',exact:true}).click();
            const searchResponse = context.waitForEvent('response',{predicate:(r: {url():string})=>r.url()===usSearch});
            await page.getByText('Submit',{exact:true}).first().click();
            searchUrl = (await searchResponse).url();
            const link=page.locator('a[href^="/award/"]').first();
            const piid=(await link.innerText()).trim();
            const href=await link.getAttribute('href');
            if (!href) throw new Error('Award row did not expose a detail link');
            const awardId=href.split('/').at(-1)!;
            detailUrl=`https://api.usaspending.gov/api/v2/awards/${awardId}/`;
            const [detail]=await Promise.all([context.waitForEvent('page'),link.click()]);
            const amount=detail.getByTestId('award-amounts__data-wrapper').locator('.award-amounts__data-content').filter({hasText:'Potential Award Amount'}).locator('span').last();
            const normalized=(await amount.innerText()).replace(/[$,]/g,'').trim();
            if (!/^\d+\.\d{2}$/.test(normalized)) throw new Error('Missing exact DOM amount');
            await detail.getByText(piid,{exact:true}).first().waitFor({state:'visible'});
            observed={awardId,piid,potentialAwardAmount:Number(normalized)};
          } else {
            const pending=context.waitForEvent('response',{predicate:(r:{url():string})=>r.url().startsWith(cratesSearch+'?')});
            await page.goto(`https://crates.io/search?q=${encodeURIComponent(term)}`,{waitUntil:'domcontentloaded'});
            searchUrl=(await pending).url();
            const link=page.locator('a[href^="/crates/"]').first();
            const href=await link.getAttribute('href');
            if (!href) throw new Error('Crate row did not expose a detail link');
            const crate=href.split('/').at(-1)!;
            const pendingDetail=context.waitForEvent('response',{predicate:(r:{url():string})=>r.url().startsWith(`${cratesSearch}/${crate}?`)});
            await link.click();
            const versions=(await page.locator(`a[href="/crates/${crate}/versions"]`).first().innerText()).match(/^[\d,]+/);
            if (!versions) throw new Error('Missing version count in browser');
            observed={crate,versionCount:Number(versions[0].replaceAll(',',''))};
            detailUrl=(await pendingDetail).url();
          }
          browserMs=Math.round(performance.now()-start);
        } finally { counting=false; await context.close(); }
        const har=JSON.parse(await readFile(raw,'utf8')) as HarArchive;
        const embed=(e:HarEntry)=>e.response.content.encoding === 'base64' ? Buffer.from(e.response.content.text ?? '','base64') : Buffer.from(e.response.content.text ?? '','utf8');
        const kept = [searchUrl,detailUrl].map((url,index)=>{
          const e=har.log.entries.find(e=>e.request.url===url && e.response.status===200 && e.request.method===(isUs && index===0 ? 'POST' : 'GET'));
          if (!e) throw new Error(`Browser did not embed the selected API response for ${id}/${term}`);
          const json=JSON.parse(embed(e).toString('utf8'));
          const subset = isUs ? index===0 ? {results:json.results.map((r:{generated_internal_id:string})=>({generated_internal_id:r.generated_internal_id}))} : {generated_unique_award_id:json.generated_unique_award_id,piid:json.piid,base_and_all_options:json.base_and_all_options}
            : index===0 ? {crates:json.crates.map((r:{id:string;name:string})=>({id:r.id,name:r.name}))} : {crate:{id:json.crate.id,num_versions:json.crate.num_versions}};
          const raw=e as HarEntry & {timings?:Record<string,number>;request:HarEntry['request'] & {httpVersion?:string};response:HarEntry['response'] & {httpVersion?:string;statusText?:string}};
          const text=JSON.stringify(subset);
          return {pageref:isUs && index===1 ? 'detail' : 'search',startedDateTime:e.startedDateTime,time:e.time,cache:{},timings:Object.fromEntries(['blocked','dns','connect','send','wait','receive','ssl'].filter(k=>Object.hasOwn(raw.timings??{},k)).map(k=>[k,raw.timings![k]])),request:{method:e.request.method,url:e.request.url,httpVersion:raw.request.httpVersion??'',headers:[],cookies:[],queryString:[...new URL(e.request.url).searchParams].map(([name,value])=>({name,value})),headersSize:-1,bodySize:-1,...(e.request.postData ? {postData:{mimeType:'application/json',text:e.request.postData.text}} : {})},response:{status:200,statusText:raw.response.statusText??'',httpVersion:raw.response.httpVersion??'',headers:[],cookies:[],headersSize:-1,bodySize:-1,redirectURL:'',content:{size:Buffer.byteLength(text),mimeType:'application/json',text}}};
        });
        if (i<2) await write(join(root,'har',`${id}-${term.toLowerCase()}.har`),{log:{version:'1.2',creator:{name:'Site2API/Playwright',version:browserVersion},pages:(isUs ? ['search','detail'] : ['search']).map(id=>({id,title:id,startedDateTime:kept.find(e=>e.pageref===id)?.startedDateTime??at,pageTimings:{}})),entries:kept}});
        const browserEntries=har.log.entries.filter(e=>e.request.url.startsWith('https:'));
        const browserMetrics={elapsedMs:browserMs,requestStarts:starts,requestFailuresBeforeDom:failed,embeddedDecodedBytesThroughClose:browserEntries.reduce((sum,e)=>sum+embed(e).length,0),entriesWithoutEmbeddedBody:browserEntries.filter(e=>!e.response.content.text).length};
        book.push({workflowId:id,input:{[config.input]:term},at,browserVersion,nodeVersion:process.version,observed,browser:browserMetrics});
        await write(join(root,'benchmarks','paired-runs.json'),ledger(book));
      }
      for (const row of book.filter((r):r is {workflowId:WorkflowId;input:Record<string,string>;observed:Record<string,Json>} => (r as {workflowId:WorkflowId}).workflowId===id)) Object.assign(row,{compiled:await pair(id,row.input[config.input],row.observed)});
      await write(join(root,'benchmarks','paired-runs.json'),ledger(book));
    }
  } finally { await browser.close(); await rm(temp,{recursive:true,force:true}); }
}
function ledger(rows: object[]) {
  return {measurement:'Local fresh browser context per row; already-running headless Chromium. Browser navigation to selected DOM result; compiled Node elapsed is end-to-end in process. No hosted or wire-byte claim.',byteDefinitions:'Browser sums only embedded decoded HTTPS response bytes through context close, including responses captured after the DOM timing boundary; omitted bodies counted separately. Compiled sums streamed decoded upstream body bytes. Different coverage; not a wire-byte saving.',region:Intl.DateTimeFormat().resolvedOptions().timeZone,rows};
}
