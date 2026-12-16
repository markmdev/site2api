import { readFile, writeFile } from 'node:fs/promises';
const read = (path) => readFile(new URL(path,import.meta.url),'utf8');
const source=['types','schema','drift','executor','redactor','workflow-spec'];
const templates=['package.json','package-lock.json','tsconfig.json','server.txt','mcp.txt','contract.test.txt'];
const pairs=await Promise.all([
  ...source.map(async name=>[`src/${name}.ts`,await read(`../src/${name}.ts`)]),
  ...templates.map(async name=>[name.endsWith('.txt') ? `src/${name.replace('.txt','.ts')}` : name,await read(`../templates/${name}`)]),
]);
const out=new URL('../src/export-sources.ts',import.meta.url);
const code=`export const exportSources: Readonly<Record<string,string>> = ${JSON.stringify(Object.fromEntries(pairs),null,2)};\n`;
if(process.argv.includes('--check')) {
  if(await readFile(out,'utf8')!==code) throw new Error('Generated sources are stale. Run npm run sync:export.');
} else await writeFile(out,code);
