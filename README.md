# Site2API

Turn one recorded public website lookup into a typed function, a REST endpoint, and an MCP tool. For procurement teams, the included USAspending workflow finds the first contract by obligations and retrieves its **potential** award amount from the detail page. The same compiler also turns a crates.io search and detail visit into a crate version-count tool.

## Run it

Requires Node.js 22+ and npm. The compiler is also importable from browser/Worker TypeScript without Node built-ins.

```sh
npm ci
npm run typecheck
npm test
npm run test:live
npm run cli -- compile fixtures/har/usaspending-top-contract-nasa.har \
  --second-har fixtures/har/usaspending-top-contract-spacex.har \
  --selection fixtures/har/usaspending-top-contract.selection.json \
  --out dist/top-contract --zip dist/top-contract.zip
npm run cli -- verify dist/top-contract --input '{"keyword":"Lockheed"}' --live
```

The ZIP contains installation instructions and its own lockfile, typed client, loopback REST server, OpenAPI document, MCP stdio tool, and contract tests. `npm test` runs local tests plus fresh ZIP installations outside the repo. `npm run test:live` separately checks the held-out `Lockheed` and `clap` outputs against previously captured browser DOM values. A successful run without a DOM reference is shape-checked, not browser-verified.

## Bring a HAR

Record the full browser context, including any detail tabs, with response bodies embedded. Save a selection JSON containing `outputs` (output names mapped to `{ "path": ["field", 0, "nested"] }`), the zero-based `targetEntry` if needed, and the corresponding `pairedTargetEntry` for a second capture. Use a second recording with a changed search term or explicitly bind an `inputs` position. Review the retained request constants directly in the recording before setting `reviewConstants: true`. The committed selection files show how to confirm source fields, array row ordering, and read-only POSTs. Without confirmation the CLI refuses ambiguous source fields and result rankings.

The compiler replays only public JSON flows. It does not recover credentials, deduce arbitrary POST semantics, follow pagination, retry blocked traffic, handle GraphQL, or execute captured scripts. A confirmed read-only POST is a caller assertion. Unknown secrets embedded in arbitrary reviewed constants cannot be detected reliably: do not import or distribute a workflow that contains personal data or secrets. Raw sample responses and headers aren't exported. Loopback HTTP is supported for local verification; public origins use HTTPS on the default port.

## Capture and Worker

`npm run cli -- capture-fixtures` opens headless Chromium with full context HAR recording. Set `PLAYWRIGHT_MODULE` to an installed Playwright `index.mjs` if the default local cache is unavailable. `npm run test:browser` uses the same Playwright installation to prove the browser and Node exports are byte-identical with no import/export network calls. Full HARs stay in temporary storage; only minimized samples and paired measurements go into `fixtures/`. The browser and compiled measurements have different decoded-byte coverage and are not claims about wire traffic, hosted latency, or uptime.

`packages/worker/wrangler.toml` runs the closed operation table. `/api/workflows` lists only the two approved definitions and timed observations. `/api/run` accepts only `{workflowId,input}`; its digest identifies the same definition as `workflow.spec.json` inside the export. A Durable Object coordinates crates.io traffic across Worker instances. No endpoint accepts an uploaded capture or arbitrary upstream destination.
