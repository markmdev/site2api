import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const target = process.env.STUDIO_URL ?? 'http://127.0.0.1:8898';
const screenshots = process.env.STUDIO_SCREENSHOTS ?? 'tmp/studio-screenshots';
const modulePath =
  process.env.PLAYWRIGHT_MODULE ??
  join(
    homedir(),
    '.cache/page-pictures/packages/node_modules/playwright/index.mjs',
  );
const { chromium } = await import(pathToFileURL(modulePath).href);
const expectedZip =
  '443f9b53b769aff76f1721bb50aa1cd86ec10ceef4dd92c56a586d14ae00df0b';
const expectedCratesZip =
  'b4ccf6ed4ee4a7668e2c76e77c5e30004a61fa05572456cac3134632ceb93bda';
const id = 'usaspending-top-contract';
const award = 'CONT_AWD_NNK17MA01T_8000_NNK14MA74C_8000';
const hash = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');
const proof = await mkdtemp(join(tmpdir(), 'site2api-studio-'));
const errors: string[] = [];
let browser;
try {
  await mkdir(screenshots, { recursive: true });
  const cliZip = join(proof, 'cli.zip');
  execFileSync('npm', [
    'run',
    'cli',
    '--',
    'compile',
    `fixtures/har/${id}-nasa.har`,
    '--second-har',
    `fixtures/har/${id}-spacex.har`,
    '--selection',
    `fixtures/har/${id}.selection.json`,
    '--out',
    join(proof, 'cli'),
    '--zip',
    cliZip,
  ]);
  assert.equal(hash(await readFile(cliZip)), expectedZip);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    serviceWorkers: 'block',
  });
  const desktop = await context.newPage();
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const mobile = await phone.newPage();
  for (const page of [desktop, mobile]) {
    page.on('console', (message: { type(): string; text(): string }) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', (error: Error) => errors.push(error.message));
  }
  async function shot(page: typeof desktop, file: string) {
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({
      path: join(screenshots, file),
      animations: 'disabled',
    });
  }
  async function fits(page: typeof desktop) {
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth === innerWidth,
      ),
      `Overflow at ${page.viewportSize()?.width}px on ${page.url()}`,
    );
  }
  async function initial(page: typeof desktop, file: string) {
    await page.goto(target, { waitUntil: 'load' });
    const tool = page.getByRole('region', { name: 'Callable tool' });
    await tool
      .getByText('Recorded browser reference', { exact: false })
      .waitFor();
    assert.equal(await tool.getByText('Verified against browser').count(), 0);
    assert.equal(
      await tool.getByText('Live result', { exact: false }).count(),
      0,
    );
    await shot(page, file);
    await fits(page);
    const box = await tool
      .getByRole('button', { name: 'Download REST + MCP (.zip)' })
      .boundingBox();
    assert(
      box && box.y + box.height <= page.viewportSize()!.height,
      'Recorded result and export must fit above fold',
    );
  }
  async function live(page: typeof desktop, file: string) {
    const tool = page.getByRole('region', { name: 'Callable tool' });
    await tool.getByRole('button', { name: 'SpaceX', exact: true }).click();
    const [response] = await Promise.all([
      page.waitForResponse(
        (response: { url(): string }) => response.url() === `${target}/api/run`,
      ),
      tool.getByRole('button', { name: 'Run live' }).click(),
    ]);
    const payload = await response.json();
    assert.equal(response.status(), 200, JSON.stringify(payload));
    assert.equal(payload.output.piid, 'NNK17MA01T');
    assert.equal(payload.output.potentialAwardAmount, 4085630071);
    assert.equal(payload.output.awardId, award);
    assert.deepEqual(
      payload.steps.map((step: { status: number }) => step.status),
      [200, 200],
    );
    await tool.getByText('Verified against browser').waitFor();
    await tool.getByText('$4,085,630,071', { exact: true }).waitFor();
    await tool.getByText('NNK17MA01T', { exact: true }).waitFor();
    assert.equal(
      await tool
        .getByRole('link', { name: 'Verify on USAspending.gov ↗' })
        .getAttribute('href'),
      `https://www.usaspending.gov/award/${award}`,
    );
    const box = await tool
      .getByRole('button', { name: 'Download REST + MCP (.zip)' })
      .boundingBox();
    assert(
      box && box.y + box.height <= page.viewportSize()!.height,
      'Live result and export must fit above fold',
    );
    await fits(page);
    await shot(page, file);
    process.stdout.write(
      `SpaceX ${page.viewportSize()!.width}px: ${payload.checkedAt}, ${payload.elapsedMs} ms, ${payload.steps.length} upstream 200s, ${award}\n`,
    );
  }
  async function grab(
    page: typeof desktop,
    button: ReturnType<typeof desktop.getByRole>,
    name: string,
  ) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      button.click(),
    ]);
    assert.equal(await download.failure(), null);
    const file = join(proof, name);
    await download.saveAs(file);
    return readFile(file);
  }
  async function tab(page: typeof desktop, name: string) {
    await page.getByRole('tab', { name, exact: true }).click();
    await page.evaluate(() =>
      document.querySelector('.inspector')?.scrollIntoView(),
    );
    return page.getByRole('tabpanel');
  }
  await initial(desktop, '01-desktop-initial-1440.png');
  await live(desktop, '02-desktop-live-spacex-1440.png');
  const tool = desktop.getByRole('region', { name: 'Callable tool' });
  assert.equal(
    hash(
      await grab(
        desktop,
        tool.getByRole('button', { name: 'Download REST + MCP (.zip)' }),
        'browser.zip',
      ),
    ),
    expectedZip,
  );
  const code = await tab(desktop, 'Generated Code');
  await code.getByRole('button', { name: 'src/mcp.ts', exact: true }).click();
  await code.getByText('McpServer', { exact: false }).first().waitFor();
  await shot(desktop, '03-desktop-generated-code-1440.png');

  const network: string[] = [];
  const block = async (route: {
    request(): { url(): string };
    abort(): Promise<void>;
  }) => {
    network.push(route.request().url());
    await route.abort();
  };
  await desktop.route('**/*', block);
  try {
    const local = await tab(desktop, 'Use my HAR');
    await local
      .getByRole('button', { name: /Resolve Ambiguous Binding/ })
      .click();
    await local.getByText('AMBIGUOUS_BINDING', { exact: true }).waitFor();
    for (const path of [
      'panels[0].serial',
      'panels[0].alias',
      'panels[1].serial',
    ])
      await local
        .getByRole('button', {
          name: new RegExp(path.replace(/[.[\]]/g, '\\$&')),
        })
        .waitFor();
    await desktop.evaluate(() =>
      window.scrollTo(0, document.documentElement.scrollHeight),
    );
    await shot(desktop, '04-desktop-byo-har-tie-1440.png');
    await local.getByRole('button', { name: /panels\[0\]\.alias/ }).click();
    await local.getByText('Compiled locally', { exact: true }).waitFor();
    assert(
      (
        await grab(
          desktop,
          local.getByRole('button', { name: 'Download REST + MCP (.zip)' }),
          'tie.zip',
        )
      ).includes('panels'),
    );
    await local
      .getByRole('button', { name: /Compile crates.io captures locally/ })
      .click();
    await local.getByText('sha256:777bd2f6…').waitFor();
    assert.equal(
      hash(
        await grab(
          desktop,
          local.getByRole('button', { name: 'Download REST + MCP (.zip)' }),
          'crates.zip',
        ),
      ),
      expectedCratesZip,
    );
    await local.getByRole('button', { name: /Refusal: Session/ }).click();
    await local.getByText('AUTH_REQUIRED', { exact: true }).waitFor();
    assert.doesNotMatch(
      await local.innerText(),
      /FICTIONAL_(SESSION|AUTH)_MARKER/,
    );
    await local.getByRole('button', { name: /Refusal: Omitted/ }).click();
    await local.getByText('MISSING_BODIES', { exact: true }).waitFor();
    const upload = JSON.stringify({
      log: {
        version: '1.2',
        entries: [
          {
            request: {
              url: 'https://example.invalid/report?q=north',
              method: 'GET',
            },
            response: {
              status: 200,
              content: { mimeType: 'application/json', text: '{"reading":42}' },
            },
          },
        ],
      },
    });
    const pair = upload.replace('q=north', 'q=south');
    await local
      .locator('input[type=file]')
      .first()
      .setInputFiles([
        {
          name: 'primary.har',
          mimeType: 'application/json',
          buffer: Buffer.from(upload),
        },
        {
          name: 'paired.har',
          mimeType: 'application/json',
          buffer: Buffer.from(pair),
        },
      ]);
    await local.getByRole('checkbox', { name: 'reading', exact: true }).check();
    await local
      .getByRole('button', { name: 'Preview retained constants' })
      .click();
    const approval = local.getByRole('checkbox', { name: /I reviewed/ });
    await approval.waitFor();
    assert.equal(
      await local
        .getByRole('button', { name: 'Download REST + MCP (.zip)' })
        .count(),
      0,
    );
    await approval.check();
    await local.getByText('Inputs: q', { exact: false }).waitFor();
    await grab(
      desktop,
      local.getByRole('button', { name: 'Download REST + MCP (.zip)' }),
      'imported.zip',
    );
    const header = desktop.locator('header').getByRole('button', { name: 'Download compiled-workflow (.zip)' });
    assert.deepEqual(await grab(desktop, header, 'header-import.zip'), await readFile(join(proof, 'imported.zip')));
    for (const name of ['Calls & Graph', 'Drift Guard', 'Generated Code']) await tab(desktop, name);
    const generated = desktop.getByRole('tabpanel');
    await generated.getByRole('button', { name: 'workflow.spec.json' }).click();
    const exportedSpec = execFileSync('unzip', ['-p', join(proof, 'header-import.zip'), 'workflow.spec.json'], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(await generated.locator('.snippet pre code').first().textContent()), JSON.parse(exportedSpec));
    await tab(desktop, 'Use my HAR');
    assert(await approval.isChecked());
    await desktop.getByRole('button', { name: 'Back to preset' }).click();
    assert.equal(await header.count(), 0);
    const picker = local.locator('input[type=file]').first();
    const preview = local.getByRole('button', { name: 'Preview retained constants' });
    const choose = (name: string) => local.getByRole('checkbox', { name, exact: true }).check();
    await picker.setInputFiles(['fixtures/har/review/freightA.har', 'fixtures/har/review/freightB.har']);
    await choose('miles');
    await preview.click();
    await local.getByText('Detected parameters: station_1, station_2').waitFor();
    await local.getByRole('textbox', { name: 'Rename station_1' }).fill('from');
    await local.getByRole('textbox', { name: 'Rename station_2' }).fill('to');
    await local.getByRole('button', { name: 'Apply parameter names' }).click();
    await local.getByText('Detected parameters: from, to').waitFor();
    await picker.setInputFiles(['fixtures/har/review/dupa.har', 'fixtures/har/review/dupb.har']);
    await choose('stock');
    await preview.click();
    const offer = local.getByRole('button', { name: /hits\[0\]\.sku/ });
    await offer.waitFor();
    assert.equal(await offer.count(), 1);
    await offer.click();
    await approval.check();
    await local.getByText('2 retained calls', { exact: false }).waitFor();
    await picker.setInputFiles(['fixtures/har/crates-package-detail-serde.har', 'fixtures/har/crates-package-detail-tokio.har']);
    await choose('crate.id');
    await choose('crate.num_versions');
    await preview.click();
    await local.getByRole('button', { name: /crates\[0\]\.id/ }).click();
    await local.getByText('crates.io: requests are paced at least 1,100 ms apart', { exact: false }).waitFor();
    await approval.check();
    await grab(desktop, header, 'manual-crates.zip');
    const paced = JSON.parse(execFileSync('unzip', ['-p', join(proof, 'manual-crates.zip'), 'workflow.spec.json'], {encoding:'utf8'}));
    assert.equal(paced.minSpacingMs, 1100);
    assert.deepEqual(paced.identityChecks.map((check: {responsePath:string[]}) => check.responsePath), [['crate', 'id']]);
    await desktop.getByRole('button', { name: 'Back to preset' }).click();
    await fits(desktop);
  } finally {
    await desktop.unroute('**/*', block);
  }
  assert.deepEqual(network, []);
  process.stdout.write('Custom import: draft persisted across inspector tabs, generated spec matched header ZIP, freight names renamed, duplicate search resolved, manual crates ZIP paced at 1100 ms\n');
  const drift = await tab(desktop, 'Drift Guard');
  for (const [label, expected] of [
    ['Type changed (string instead of number)', 'TYPE_MISMATCH'],
    ['Unexpected null value', 'NULL_NOT_ALLOWED'],
    ['Benign addition · projected-output contract check', 'ADDED_OPTIONAL_FIELD'],
    ['Valid live shape', 'Contract satisfied'],
    ['Missing base_and_all_options', 'MISSING_REQUIRED_FIELD'],
  ]) {
    await drift
      .getByRole('button', { name: new RegExp(label.replace(/[()]/g, '\\$&')) })
      .click();
    await drift.getByRole('heading', { name: expected, exact: true }).waitFor();
  }
  await desktop.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  await shot(desktop, '05-desktop-drift-guard-1440.png');
  await desktop.goto(`${target}/results`);
  await desktop.getByRole('heading', { name: 'Benchmark ledger' }).waitFor();
  assert.equal(
    await desktop
      .getByRole('region', { name: 'Local benchmark rows' })
      .locator('tbody tr')
      .count(),
    6,
  );
  assert.equal(
    await desktop
      .getByRole('region', { name: 'Hosted benchmark rows' })
      .locator('tbody tr')
      .count(),
    12,
  );
  await fits(desktop);
  await shot(desktop, '06-desktop-results-1440.png');
  await initial(mobile, '07-mobile-initial-390.png');
  await live(mobile, '08-mobile-live-spacex-390.png');
  const phoneTool = mobile.getByRole('region', { name: 'Callable tool' });
  for (const [query, amount] of [['Boeing', '$33,124,974,951.39'], ['Lockheed', '$48,204,417,151.89']]) {
    await phoneTool.getByRole('textbox', { name: 'keyword' }).fill(query);
    await phoneTool.getByRole('button', { name: 'Run live' }).click();
    const dollars = phoneTool.getByText(amount, { exact: true });
    await dollars.waitFor();
    await mobile.evaluate(() => document.fonts.ready.then(() => undefined));
    assert.equal(await dollars.evaluate((element: HTMLElement) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length;
    }), 1);
    await fits(mobile);
    if (query === 'Boeing') await shot(mobile, '09-mobile-boeing-390.png');
    process.stdout.write(`${query} 390px: ${amount}, one text line, no horizontal overflow\n`);
  }
  await mobile.goto(`${target}/results`);
  await fits(mobile);
  assert.deepEqual(errors, []);
  const controls = await context.newPage();
  await controls.goto(target);
  const controlTool = controls.getByRole('region', { name: 'Callable tool' });
  let simulated: { status?: number; body?: unknown } = {};
  await controls.route(
    '**/api/run',
    async (route: {
      abort(): Promise<void>;
      fulfill(settings: { status: number; json: unknown }): Promise<void>;
    }) => {
      if (simulated.status === undefined) await route.abort();
      else
        await route.fulfill({ status: simulated.status, json: simulated.body });
    },
  );
  const compiled = JSON.parse(
    await readFile(join(proof, 'cli', 'workflow.spec.json'), 'utf8'),
  );
  const out = {
    awardId: award,
    piid: 'NNK17MA01T',
    potentialAwardAmount: 4085630071,
  };
  const replay = {
    ok: true,
    workflowId: id,
    workflowDigest: compiled.workflowDigest,
    elapsedMs: 1,
    checkedAt: '2026-12-16T20:00:00.000Z',
    output: out,
    steps: [{ status: 200 }, { status: 200 }],
  };
  simulated = { status: 200, body: replay };
  await controlTool.getByRole('textbox', { name: 'keyword' }).fill('Boeing');
  await controlTool.getByRole('button', { name: 'Run live' }).click();
  await controlTool.getByText('Live result · Shape checked').waitFor();
  assert.equal(
    await controlTool.getByText('Verified against browser').count(),
    0,
  );
  simulated = {
    status: 200,
    body: { ...replay, output: { ...out, potentialAwardAmount: 1 } },
  };
  await controlTool
    .getByRole('button', { name: 'SpaceX', exact: true })
    .click();
  await controlTool.getByRole('button', { name: 'Run live' }).click();
  await controlTool.getByText('Live result · Browser mismatch').waitFor();
  simulated = {
    status: 429,
    body: { ok: false, error: 'RATE_LIMITED', message: 'Test throttle' },
  };
  await controlTool.getByRole('button', { name: 'Run live' }).click();
  await controlTool.getByText('RATE_LIMITED', { exact: true }).waitFor();
  await controlTool.getByText('Test throttle', { exact: true }).waitFor();
  simulated = {
    status: 502,
    body: { ok: false, error: 'UPSTREAM_HTTP_429', steps: [{ status: 429 }] },
  };
  await controlTool.getByRole('button', { name: 'Retry' }).click();
  await controlTool.getByText('UPSTREAM_HTTP_429', { exact: true }).waitFor();
  simulated = {};
  await controlTool.getByRole('button', { name: 'Retry' }).click();
  await controlTool.getByText('NETWORK_ERROR', { exact: true }).waitFor();
  assert.equal(
    await controlTool.getByText('Recorded browser reference').count(),
    0,
  );
  await controls
    .getByRole('region', { name: 'Recorded browser workflow' })
    .getByText('$10,747,265,866', { exact: true })
    .waitFor();
  assert.equal(
    hash(
      await grab(
        controls,
        controlTool.getByRole('button', { name: 'Download REST + MCP (.zip)' }),
        'failure.zip',
      ),
    ),
    expectedZip,
  );
  process.stdout.write(
    'Separate simulated controls: unknown input, browser mismatch, 429, 502, offline retry and error-state export passed\n',
  );
  process.stdout.write(
    `Chromium ${browser.version()}: 0 console/page errors, 0 horizontal overflow, 0 HAR network requests, browser downloads checked; USAspending browser = CLI SHA-256 ${expectedZip}\n`,
  );
} finally {
  await browser?.close();
  await rm(proof, { recursive: true, force: true });
}
