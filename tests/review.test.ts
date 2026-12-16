import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { compileHar, executeWorkflow } from '../packages/compiler/src/index.js';
import type { HarArchive, Selection } from '../packages/compiler/src/types.js';
import { compileRecorded } from '../packages/cli/src/fixtures.js';
import { createWorker } from '../packages/worker/src/router.js';

const read = async (path: string): Promise<HarArchive> => JSON.parse(await readFile(path, 'utf8'));
const fixture = (name: string) => read(`fixtures/har/review/${name}.har`);
const stock = { outputs: { stock: { path: ['stock'] } }, reviewConstants: true };

await test('freight retains both ordered station values and returns 471', async () => {
  const first = await fixture('freightA'), second = await fixture('freightB');
  const selection = { outputs: { miles: { path: ['miles'] } }, reviewConstants: true };
  const result = await compileHar(first, selection, second);
  assert(result.ok, JSON.stringify(result));
  assert.deepEqual(result.spec.inputs, ['station_1', 'station_2']);
  const run = await executeWorkflow(result.spec, { station_1: 'Lyon', station_2: 'Paris' }, { fetchFn: async url => {
    assert.deepEqual([...new URL(url).searchParams], [['station', 'Lyon'], ['station', 'Paris']]);
    return Response.json({ miles: 471 });
  } });
  assert(run.ok, JSON.stringify(run));
  assert.deepEqual(run.output, { miles: 471 });
  const collapsed = await compileHar(first, { ...selection, inputs: [0, 1].map(i => ({ entry: 0, name: 'station', position: ['query', i] })) }, second);
  assert(!collapsed.ok);
  const equal = [first, second].map(archive => {
    const copy = structuredClone(archive);
    const request = copy.log.entries[0].request;
    const url = new URL(request.url);
    const value = url.searchParams.get('station')!;
    url.searchParams.set('station', value);
    url.searchParams.append('station', value);
    request.url = url.href;
    return copy;
  });
  const shared = await compileHar(equal[0], selection, equal[1]);
  assert(shared.ok);
  assert.deepEqual(shared.spec.inputs, ['station']);
  const renamed = await compileHar(first, { ...selection, inputNames: { station_1: 'from', station_2: 'to' } }, second);
  assert(renamed.ok);
  assert.deepEqual(renamed.spec.inputs, ['from', 'to']);
  const freightPost = (capture: HarArchive) => {
    const copy = structuredClone(capture);
    const entry = copy.log.entries[0];
    const url = new URL(entry.request.url);
    const [from, to] = url.searchParams.getAll('station');
    entry.request = { url: url.origin + url.pathname, method: 'POST', postData: { mimeType: 'application/json', text: JSON.stringify({ from: { station: from }, to: { station: to } }) } };
    return copy;
  };
  const post = await compileHar(freightPost(first), { ...selection, readonlyPostEntries: [0] }, freightPost(second));
  assert(post.ok, JSON.stringify(post));
  const body = await executeWorkflow(post.spec, {station_1:'Lyon',station_2:'Paris'}, {fetchFn:async (_,init)=>{
    assert.deepEqual(JSON.parse(String(init.body)),{from:{station:'Lyon'},to:{station:'Paris'}});
    return Response.json({miles:471});
  }});
  assert(body.ok, JSON.stringify(body));
});

await test('repeated paired searches yield one choice that resolves', async () => {
  const first = await fixture('dupa'), second = await fixture('dupb');
  const result = await compileHar(first, stock, second);
  assert(!result.ok);
  assert.equal(result.refusal.candidates?.length, 1);
  const selected = await compileHar(first, { ...stock, selections: [{ ...result.refusal.candidates![0], sortRule: 'First ranked row' }] }, second);
  assert(selected.ok, JSON.stringify(selected));
  assert.equal(selected.spec.steps.length, 2);
  const distinct = structuredClone(second);
  distinct.log.entries[1].request.url += '-alternative';
  const tie = await compileHar(first, stock, distinct);
  assert(!tie.ok);
  assert.equal(tie.refusal.candidates?.length, 2);
  for (const candidate of tie.refusal.candidates!) {
    const choice = await compileHar(first, { ...stock, selections: [{ ...candidate, sortRule: 'First ranked row' }] }, distinct);
    assert(choice.ok, JSON.stringify(choice));
  }
});

await test('missing predecessor and unchanged linked IDs refuse rather than freezing detail', async () => {
  for (const [first, second, code] of [['missing', undefined, 'MISSING_BODIES'], ['sameA', 'sameB', 'UNCHANGED_LINK_VALUE']] as const) {
    const result = await compileHar(await fixture(first), stock, second ? await fixture(second) : undefined);
    assert(!result.ok);
    assert.equal(result.refusal.code, code);
  }
  const complete = await fixture('one');
  const offer = await compileHar(complete, stock);
  assert(!offer.ok);
  const fixed = await compileHar(complete, { ...stock, selections: [{ ...offer.refusal.candidates![0], sortRule: 'First ranked row' }] });
  assert(fixed.ok, JSON.stringify(fixed));
  assert.equal(fixed.spec.steps.length, 2);
  assert.deepEqual(fixed.spec.inputs, []);
  const missing = await fixture('missing');
  missing.log.entries[0].request.url = 'https://catalog.example/style.css';
  const unrelated = await compileHar(missing, stock);
  assert(unrelated.ok, JSON.stringify(unrelated));
});

await test('captured cursor continuation requires fixed-chain confirmation', async () => {
  const first = await fixture('p1'), second = await fixture('p2');
  const selection: Selection = { targetEntry: 1, pairedTargetEntry: 1, outputs: { stock: { path: ['items', 0, 'stock'] } }, reviewConstants: true };
  const result = await compileHar(first, selection, second);
  assert(!result.ok);
  assert.equal(result.refusal.code, 'UNCONFIRMED_PAGINATION');
  const confirmed = await compileHar(first, { ...selection, confirmPagination: true }, second);
  assert(confirmed.ok, JSON.stringify(confirmed));
  assert.equal(confirmed.spec.steps.length, 2);
});

await test('manual crates.io selection applies public service pacing', async () => {
  const path = 'fixtures/har/crates-package-detail';
  const first = await read(`${path}-serde.har`), second = await read(`${path}-tokio.har`);
  const { compileWithServicePolicy } = await import('../packages/web/src/service-policy.js');
  const selection = { targetEntry: 1, pairedTargetEntry: 1, outputs: { crate: { path: ['crate', 'id'] } }, reviewConstants: true };
  const preview = await compileWithServicePolicy(first, selection, second);
  assert(!preview.ok);
  const result = await compileWithServicePolicy(first, { ...selection, selections: [{ ...preview.refusal.candidates![0], sortRule: 'First ranked row' }] }, second);
  assert(result.ok, JSON.stringify(result));
  assert.equal(result.spec.minSpacingMs, 1100);
  const times: number[] = [];
  const run = await executeWorkflow(result.spec, { q: 'sample' }, { fetchFn: async () => {
    times.push(performance.now());
    return Response.json(times.length === 1 ? { crates: [{ id: 'sample' }] } : { crate: { id: 'sample' } });
  } });
  assert(run.ok, JSON.stringify(run));
  assert(times[1] - times[0] >= 1100);
});

const awardCase = { id: 'usaspending-top-contract', input: { keyword: 'rocket' }, search: { results: [{ generated_internal_id: 'contract-123' }] }, detail: { generated_unique_award_id: 'contract-456', piid: 'X456', base_and_all_options: 375 } } as const;
const crateCase = { id: 'crates-package-detail', input: { query: 'amber' }, search: { crates: [{ id: 'pkg-amber' }] }, detail: { crate: { id: 'pkg-indigo', num_versions: 780 } } } as const;

await test('executor and Worker reject same-type wrong award and crate and non-200 JSON', async () => {
  for (const [sample, status, failedStep, error] of [
    [awardCase, 200, 1, 'RECORD_MISMATCH'], [crateCase, 200, 1, 'RECORD_MISMATCH'],
    [awardCase, 201, 0, 'UPSTREAM_HTTP_201'], [awardCase, 206, 0, 'UPSTREAM_HTTP_206'],
    [awardCase, 201, 1, 'UPSTREAM_HTTP_201'], [awardCase, 206, 1, 'UPSTREAM_HTTP_206'],
  ] as const) {
    const spec = await compileRecorded(sample.id);
    const readSpec = JSON.parse(await readFile(`packages/worker/src/workflows/${sample.id}.json`, 'utf8'));
    assert.deepEqual(readSpec, spec);
    const makeFetch = () => {
      let calls = 0;
      return async () => {
        const index = calls++;
        return Response.json(index ? sample.detail : sample.search, { status: index === failedStep ? status : 200 });
      };
    };
    const ran = await executeWorkflow(spec, sample.input, { fetchFn: makeFetch() });
    assert(!ran.ok);
    assert.equal(ran.error, error);
    const worker = createWorker({ [sample.id]: { spec: readSpec, sourceUrl: () => '', benchmarks: [] } }, { fetchFn: makeFetch() });
    const response = await worker.fetch(new Request('https://studio.example/api/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workflowId: sample.id, input: sample.input }) }));
    assert.equal(response.status, 502);
    assert.equal((await response.json() as { error: string }).error, error);
  }
});
