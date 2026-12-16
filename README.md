# Site2API

Turn a recorded public website lookup into a typed function, a REST endpoint, and an MCP tool. Procurement engineers can find the top USAspending contract by obligations, then retrieve the **potential award amount** that appears on its detail page. The same compiler turns a crates.io search and detail visit into a package version-count tool.

**Live:** [site2api.markmorgan-dev.workers.dev](https://site2api.markmorgan-dev.workers.dev). The hosted API has its own dated verification log. The Studio’s `/results` page separates hosted runs from local browser comparisons.

## Try the Studio

1. Start with the dated NASA recording. Pick **SpaceX** and click **Run live** to run the two upstream calls.
2. Compare the returned value and source link. The green badge means the exact input and output matched an independent browser recording; a new keyword is only shape-checked.
3. Download **REST + MCP (.zip)**. The exported tool runs without a model, browser, or Site2API deployment.
4. Try **Use my HAR** to compile and export locally. No upload or automatic execution. Try the crates.io capture or resolve a duplicate-ID binding before bringing your own recording.

## Install the export

Requires Node.js 22+ and npm. Unzip the archive, enter its directory, then:

```sh
npm ci
npm run typecheck
npm test
npm run start:rest
curl --json '{"keyword":"NASA"}' http://127.0.0.1:8787/run
```

Run the `curl` command in another terminal. `GET /openapi.json` describes the contract. For Claude Desktop, use the JSON in the generated README or **Generated Code**, substituting your absolute paths. For Codex:

```sh
codex mcp add usaspending-top-contract -- node /absolute/path/to/project/node_modules/tsx/dist/cli.mjs /absolute/path/to/project/src/mcp.ts
```

This registers the `top_contract` stdio tool. The ZIP includes a lockfile, typed client, loopback REST server, MCP server, and generated contract tests.

## Build and verify locally

```sh
npm ci
npm run typecheck
npm run build
npm test
npm run cli -- compile fixtures/har/usaspending-top-contract-nasa.har \
  --second-har fixtures/har/usaspending-top-contract-spacex.har \
  --selection fixtures/har/usaspending-top-contract.selection.json \
  --out dist/top-contract --zip dist/top-contract.zip
npm run cli -- verify dist/top-contract --input '{"keyword":"Lockheed"}' --live
```

Run the local Worker (including the built Studio), then run the headless Studio proof in another shell:

```sh
WRANGLER_SEND_METRICS=false npx wrangler@4.175.0 dev --config packages/worker/wrangler.toml --local --ip 127.0.0.1 --port 8898
PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs npm run test:studio
```

`test:studio` needs a Playwright installation and its Chromium, and makes real USAspending calls. Set `STUDIO_SCREENSHOTS` to change the screenshot location. `npm run test:live` separately checks the held-out `Lockheed` and `clap` values; `npm run test:browser` checks deterministic compiler exports. `npm run cli -- capture-fixtures` records with headless Chromium. Only minimized HAR derivatives and measured summaries are checked in.

## Architecture and limits

- **Compiler:** HAR → classified calls and user-confirmed bindings → `WorkflowSpec` → shared validated executor and deterministic code/ZIP generation. `packages/web` and the CLI call the same compiler.
- **Worker:** Static Assets serve `/` and `/results`. The closed `/api/run` accepts only `{workflowId,input}` for reviewed definitions; `/api/workflows` exposes their digests. The Worker owns destinations, methods and projections; a Durable Object paces crates.io traffic.
- **Your HAR:** Use Chrome DevTools’ sanitized export, include the response content from all required tabs, One capture produces fixed inputs in Studio. Add a second capture with a different search term and a different selected item to infer editable parameters for a search-to-detail workflow. Select the target and scalar output paths, confirm ambiguous bindings, and review every retained constant. Review or rename inferred parameters before approval. Generated tests use synthetic stand-ins for the observed input positions, without exporting captured input samples. Studio applies crates.io pacing to any import that retains a crates.io request. The CLI’s committed selection examples show explicit input and array-row bindings.
- **Scope:** Read-only public JSON, no authenticated replay, challenge bypass, GraphQL or automatic pagination. Confirmed read-only POSTs are caller assertions. Credentials and raw response samples are not exported; unknown secrets embedded in retained constants cannot be detected reliably. Review them before sharing. Decoded bytes are not wire bytes, and historical runs do not establish uptime.

Built for the December 16–20, 2026 Fireworks Ultra-fast Buildathon build window using **Codex via Fireworks Nexus Auto (open and closed models)**. We used `nexus codex` to build the generic HAR compiler, closed Worker, and Studio, then used it for the seven-finding review fix pass, including enforcing record identity in the shared executor and its REST and MCP exports. Runtime execution is deterministic and uses no model.
