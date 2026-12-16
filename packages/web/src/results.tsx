import hosted from '../../../fixtures/benchmarks/hosted-runs.json' with { type: 'json' };
import { number, paired, rowInput } from './data.js';

const n = (value: number) => number.format(value);
function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
const parity = paired.rows.filter(
  (row) => row.compiled.ok && row.compiled.contract.parity === 'matched',
).length;
const suites = [
  [
    'Unseen three-step workflow',
    'Path, query and JSON body bindings with changed IDs and reordered rows.',
  ],
  [
    'Compiler refusals',
    'MISSING_BODIES · AUTH_REQUIRED · AMBIGUOUS_BINDING · UNSUPPORTED_MUTATION · REVIEW_REQUIRED',
  ],
  ['Runtime refusals', 'INVALID_BINDING · BYTE_LIMIT'],
  [
    'Redaction check',
    '0 synthetic credential/sample marker leaks across compiler JSON, generated files and ZIP. Not a guarantee about all private data.',
  ],
  [
    'Clean-room Node 22',
    'USAspending: npm ci. Unseen workflow: npm install, POST /run on loopback and an independent MCP SDK stdio call. Both: tsc --noEmit and 2/2 generated tests.',
  ],
];
const zips = [
  [
    'USAspending',
    'd33c6f51bfee536465d8e7aeab7e6dc93085cb796b433c547e05fedd27fb205e',
  ],
  [
    'crates.io',
    'a58a7e11e7d4370af6aeff6c4f8fe3cfd9a294bc2ac2a919fd74e41d3a5a419c',
  ],
];

export function Results() {
  const summary = hosted.summary;
  return (
    <main className="frame ledger">
      <div className="instrument-bar">
        <span className="eyebrow">Verification ledger</span>
        <span className="instrument-id">CAPTURE DATE / 16 DEC 2026</span>
      </div>
      <header className="ledger-title">
        <h1>Benchmark ledger</h1>
        <p>
          Recorded browser observations, local compiled comparisons, and a
          separate signed-out Cloudflare run log.
        </p>
      </header>
      <div className="ledger-summary">
        <article className="panel">
          <span className="eyebrow">Paired DOM parity</span>
          <strong>
            {parity}/{paired.rows.length}
          </strong>
          <p>Recorded and compiled outputs matched</p>
        </article>
        <article className="panel">
          <span className="eyebrow">Hosted · USAspending</span>
          <strong>
            {summary.usaspendingPassed}/{summary.usaspendingTotal}
          </strong>
          <p>
            {summary.usaspendingMedianWallMs} ms median wall ·{' '}
            {summary.usaspendingMedianWorkerMs} ms median Worker
          </p>
        </article>
        <article className="panel">
          <span className="eyebrow">Hosted · crates.io</span>
          <strong>
            {summary.cratesPassed}/{summary.cratesTotal}
          </strong>
          <p>Both paced, both HTTP 200</p>
        </article>
      </div>
      <section className="panel ledger-section">
        <div className="section-heading">
          <div>
            <span className="eyebrow">01 / Local pairs</span>
            <h2>Paired browser vs compiled runs</h2>
          </div>
          <span className="badge verified">
            {parity}/{paired.rows.length} paired matches
          </span>
        </div>
        <div
          className="table-scroll"
          tabIndex={0}
          role="region"
          aria-label="Local benchmark rows"
        >
          <table className="paired-table">
            <thead>
              <tr>
                <th>Input</th>
                <th>Browser / compiled start (UTC)</th>
                <th>
                  Elapsed ms
                  <br />
                  Browser → compiled
                </th>
                <th>
                  Starts
                  <br />
                  Browser → compiled
                </th>
                <th>
                  Decoded bytes
                  <br />
                  Browser → compiled
                </th>
                <th>DOM parity</th>
              </tr>
            </thead>
            <tbody>
              {paired.rows.map((row) => (
                <tr key={row.at}>
                  <th scope="row">{rowInput(row)}</th>
                  <td>
                    <time dateTime={row.at}>{row.at}</time>
                    <br />
                    <time dateTime={row.compiled.at}>{row.compiled.at}</time>
                  </td>
                  <td>
                    {n(row.browser.elapsedMs)} → {n(row.compiled.elapsedMs)}
                  </td>
                  <td>
                    {row.browser.requestStarts} → {row.compiled.requestStarts}
                  </td>
                  <td>
                    {n(row.browser.embeddedDecodedBytesThroughClose)} →{' '}
                    {n(row.compiled.decodedBytes)}
                  </td>
                  <td>
                    <span className="badge verified">
                      {row.compiled.contract.parity}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="ledger-note">
          <strong>
            {median(
              paired.rows
                .slice(0, 3)
                .map((row) => row.browser.elapsedMs / row.compiled.elapsedMs),
            ).toFixed(2)}
            × USAspending median paired speedup.
          </strong>{' '}
          crates.io was paced at 1.1 s spacing; serde was slower compiled than
          in the browser ({n(paired.rows[3].compiled.elapsedMs)} ms vs{' '}
          {n(paired.rows[3].browser.elapsedMs)} ms).
        </div>
      </section>
      <section className="panel ledger-section">
        <div className="section-heading">
          <div>
            <span className="eyebrow">02 / Deployed API</span>
            <h2>Hosted Cloudflare Workers verification</h2>
            <p>
              {hosted.source}. Log date:{' '}
              <time dateTime={hosted.generatedAt}>{hosted.generatedAt}</time>{' '}
              (per-run timestamps not in this log).
            </p>
          </div>
          <span className="badge verified">
            {hosted.runs.filter((run) => run.httpStatus === 200).length}/
            {hosted.runs.length} HTTP 200
          </span>
        </div>
        <div
          className="table-scroll"
          tabIndex={0}
          role="region"
          aria-label="Hosted benchmark rows"
        >
          <table>
            <thead>
              <tr>
                <th>Run</th>
                <th>Input</th>
                <th>HTTP</th>
                <th>Wall ms</th>
                <th>Worker ms</th>
                <th>Returned fields</th>
                <th>DOM parity</th>
              </tr>
            </thead>
            <tbody>
              {hosted.runs.map((run) => (
                <tr key={run.run}>
                  <td>{run.run}</td>
                  <th scope="row">{rowInput(run)}</th>
                  <td>{run.httpStatus}</td>
                  <td>{n(run.wallMs)}</td>
                  <td>{n(run.workerMs)}</td>
                  <td>
                    {'piid' in run.output ? (
                      <>
                        {run.output.piid} · $
                        {n(run.output.potentialAwardAmount!)}
                      </>
                    ) : (
                      <>
                        {run.output.crate} · {run.output.versionCount} versions
                      </>
                    )}
                  </td>
                  <td>{run.matchedBrowser ? 'Matched' : 'Not matched'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="ledger-note">
          This is the Phase 1 API deployment, not a measurement of Studio load
          time. Small samples do not establish an availability guarantee.
        </p>
      </section>
      <section className="panel ledger-section">
        <div className="section-heading">
          <div>
            <span className="eyebrow">03 / Install and refuse</span>
            <h2>Portability, refusals &amp; clean-room ZIPs</h2>
          </div>
        </div>
        <dl className="matrix">
          {suites.map(([name, body]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{body}</dd>
            </div>
          ))}
          {zips.map(([name, hash]) => (
            <div key={name}>
              <dt>{name} · Browser = CLI ZIP SHA-256</dt>
              <dd>
                <code>{hash}</code>
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="panel ledger-section">
        <div className="section-heading">
          <div>
            <span className="eyebrow">04 / Method and limits</span>
            <h2>What the numbers measure</h2>
          </div>
        </div>
        <div className="method-grid">
          <div>
            <h3>Timing &amp; requests</h3>
            <p>{paired.measurement}</p>
            <p>
              Chromium {paired.rows[0].browserVersion} · Node{' '}
              {paired.rows[0].nodeVersion} · {paired.region}. Browser starts
              include failures before the DOM read (
              {paired.rows
                .map((row) => row.browser.requestFailuresBeforeDom)
                .join(', ')}{' '}
              in row order).
            </p>
          </div>
          <div>
            <h3>Bytes &amp; boundaries</h3>
            <p>{paired.byteDefinitions}</p>
            <p>
              Embedded bodies omitted per row:{' '}
              {paired.rows
                .map((row) => row.browser.entriesWithoutEmbeddedBody)
                .join(', ')}
              . v1 supports read-only public JSON only. No auth replay,
              challenge bypass, open proxy, or automatic pagination.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
