import { Suspense, useCallback, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { checkDrift, isJson } from '@site2api/compiler';
import type { WorkflowRunResult, WorkflowSpec } from '@site2api/compiler';
import {
  amount,
  digestText,
  download,
  evidence,
  exportLabel,
  number,
  observed,
  paired,
  reference,
  rowInput,
  sourceUrl,
} from './data.js';
import type { Workflow } from './data.js';
import { Calls, Code, Drift } from './inspectors.js';
import { LocalHar } from './local-har.js';

function Recorded({ workflow }: { workflow: Workflow }) {
  const row = reference(workflow);
  const isAward = workflow.field === 'keyword';
  return (
    <section className="origin panel" aria-label="Recorded browser workflow">
      <div className="panel-heading">
        <span className="eyebrow">
          <i>01</i> / Browser origin
        </span>
        <span className="badge warm">Recorded browser · 16 Dec 2026</span>
      </div>
      <p className="context">
        {isAward ? (
          <>
            Find the largest matching contract by obligations, then open its
            detail page for the actual potential award amount. The NASA search
            alone misses $221M in potential value.
          </>
        ) : (
          <>
            A package search finds the top result. Its detail page gives
            engineers the total number of releases.
          </>
        )}
      </p>
      <div className="recording">
        <div className="record-tab">
          <span className="tab-index">1</span>
          <div>
            <code>
              {isAward ? 'usaspending.gov/search' : 'crates.io/search?q=serde'}
            </code>
            <div className="record-copy">
              {isAward ? (
                <>
                  NASA → Boeing <b>NNM07AB03C</b>{' '}
                  <span>· $10.53B obligated</span>
                </>
              ) : (
                <>
                  Search <b>serde</b> <span>· first ranked package</span>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="record-tab">
          <span className="tab-index">2</span>
          <div>
            <code title={sourceUrl(workflow, observed(row))}>
              {isAward
                ? 'usaspending.gov/award/CONT_AWD_NNM07AB03C…'
                : 'crates.io/crates/serde'}
            </code>
            <div className="record-highlight">
              <strong>{amount(workflow, observed(row))}</strong>
              <span>{workflow.label}</span>
            </div>
          </div>
        </div>
      </div>
      <p className="cost">
        <span>{row.browser.requestStarts} browser requests</span>
        <b>·</b>
        <span>{number.format(row.browser.elapsedMs)} ms</span>
        <b>·</b>
        <span>
          {(row.browser.embeddedDecodedBytesThroughClose / 1e6).toFixed(1)} MB
          decoded
        </span>
      </p>
      <div className="collapse">
        <span className="eyebrow">↓ Compiled to 2 calls</span>
        <div className="chain">
          <code>
            <i>1</i> {workflow.chain[0]}
          </code>
          <code className="edge">└─▶ {workflow.edge}</code>
          <code>
            <i>2</i> {workflow.chain[1]}
          </code>
        </div>
      </div>
    </section>
  );
}

type Run = WorkflowRunResult & {
  workflowDigest?: string;
  workflowId?: string;
  elapsedMs?: number;
  checkedAt?: string;
  sourceUrl?: string;
  message?: string;
};
type LiveState =
  | { phase: 'initial' }
  | { phase: 'pending'; input: string }
  | {
      phase: 'error';
      input: string;
      code: string;
      message: string;
      status?: number;
    }
  | {
      phase: 'done';
      input: string;
      result: Run & { ok: true };
      status: string;
    };
const errors: Record<string, string> = {
  RATE_LIMITED: 'The workflow is busy. Try again shortly.',
  INVALID_INPUT: 'Enter 1–80 printable ASCII characters.',
  UPSTREAM_HTTP_429:
    'The upstream service is rate limiting requests. Try again shortly.',
  TIMEOUT: 'The live workflow exceeded its time budget.',
  EMPTY_MATCH: 'The search produced no matching record.',
  DRIFT: 'Upstream data failed the output contract.',
  RECORD_MISMATCH: 'The detail response identified a different record than the one selected by search.',
  PACING_UNAVAILABLE: 'The upstream pacing service is unavailable.',
  UPSTREAM_FAILURE: 'The Worker could not reach the upstream service.',
};

function Tool({
  workflow,
  openHar,
  active,
}: {
  workflow: Workflow;
  openHar: () => void;
  active?: WorkflowSpec;
}) {
  const [input, setInput] = useState(workflow.presets[0]);
  const [state, setState] = useState<LiveState>({ phase: 'initial' });
  const request = useRef<AbortController | null>(null);
  const mountTool = useCallback(() => () => request.current?.abort(), []);
  const update = (value: string) => {
    request.current?.abort();
    request.current = null;
    setInput(value);
    setState({ phase: 'initial' });
  };
  async function run(event: FormEvent) {
    event.preventDefault();
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setState({ phase: 'pending', input });
    try {
      const response = await fetch('/api/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          workflowId: workflow.spec.id,
          input: { [workflow.field]: input },
        }),
        signal: controller.signal,
      });
      const status =
        `${response.status} ${response.statusText || (response.ok ? 'OK' : '')}`.trim();
      let result: Run;
      try {
        result = await response.json();
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        if (!controller.signal.aborted)
          setState({
            phase: 'error',
            input,
            status: response.status,
            code: 'INVALID_RESPONSE',
            message: 'The server did not return a structured JSON result.',
          });
        return;
      }
      if (controller.signal.aborted) return;
      if (!response.ok || !result?.ok) {
        const code =
          result?.ok === false && typeof result.error === 'string'
            ? result.error
            : 'INVALID_RESPONSE';
        const upstream = result?.steps?.find(
          (step) => step.status !== undefined && step.status !== 200,
        )?.status;
        const message =
          result?.message ||
          (Object.hasOwn(errors, code)
            ? errors[code]
            : 'The live workflow did not complete successfully.');
        setState({
          phase: 'error',
          input,
          status: response.status,
          code,
          message: `${message}${upstream ? ` Upstream HTTP ${upstream}.` : ''}`,
        });
      } else if (
        result.workflowDigest !== workflow.spec.workflowDigest ||
        result.workflowId !== workflow.spec.id
      ) {
        setState({
          phase: 'error',
          input,
          status: response.status,
          code: 'WORKFLOW_MISMATCH',
          message:
            'The Worker returned a different workflow definition from this Studio.',
        });
      } else if (
        !isJson(result.output) ||
        !checkDrift(result.output, workflow.spec.outputSchema).ok ||
        !Array.isArray(result.steps) ||
        !Number.isFinite(result.elapsedMs) ||
        !result.checkedAt
      ) {
        setState({
          phase: 'error',
          input,
          status: response.status,
          code: 'INVALID_RESPONSE',
          message:
            'The returned result or execution metrics did not satisfy the Studio contract.',
        });
      } else setState({ phase: 'done', input, result, status });
    } catch (error) {
      if (!controller.signal.aborted)
        setState({
          phase: 'error',
          input,
          code: 'NETWORK_ERROR',
          message:
            error instanceof Error
              ? error.message
              : 'The live request could not reach the Worker.',
        });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  const row = reference(workflow);
  const live = state.phase === 'done' ? state : null;
  const output = live?.result.output ?? observed(row);
  const parity = live ? evidence(workflow, live.input, output) : 'not_checked';
  const baseline =
    live &&
    paired.rows.find(
      (item) =>
        item.workflowId === workflow.spec.id && rowInput(item) === live.input,
    );
  return (
    <section ref={mountTool} className="tool panel" aria-label="Callable tool">
      <div className="panel-heading">
        <span className="eyebrow">
          <i>02</i> / Callable tool
        </span>
        <code className="badge digest" title={workflow.spec.workflowDigest}>
          {digestText(workflow.spec.workflowDigest)}
        </code>
      </div>
      <h2 className="signature">
        {workflow.signature}
        <span>({workflow.field})</span>
      </h2>
      <form onSubmit={run}>
        <div className="input-row">
          <label className="tool-input">
            <span>{workflow.field}</span>
            <input
              aria-label={workflow.field}
              value={input}
              onChange={(event) => update(event.target.value)}
              required
              maxLength={80}
            />
          </label>
          <button
            className="button primary run"
            disabled={state.phase === 'pending'}
            type="submit"
          >
            <span aria-hidden>▷</span>{' '}
            {state.phase === 'pending' ? 'Running…' : 'Run live'}
          </button>
        </div>
        <div className="preset-row">
          <div className="chips" aria-label="Example inputs">
            {workflow.presets.map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={input === value}
                onClick={() => update(value)}
              >
                {value}
              </button>
            ))}
          </div>
          <button type="button" className="text-button" onClick={openHar}>
            Use my HAR <span aria-hidden>↘</span>
          </button>
        </div>
        <div
          className="result"
          aria-live="polite"
          aria-busy={state.phase === 'pending'}
        >
          {state.phase === 'error' ? (
            <div className="failure" role="alert">
              <span className="eyebrow">
                Live request failed
                {state.status ? ` · HTTP ${state.status}` : ''}
              </span>
              <strong>{state.code}</strong>
              <p>{state.message}</p>
              <button className="button secondary" type="submit">
                Retry
              </button>
            </div>
          ) : (
            <>
              <div className="result-status">
                <span
                  className={`badge ${parity === 'matched' ? 'verified' : parity === 'mismatch' ? 'warm' : live ? 'blue' : 'neutral'}`}
                >
                  <span aria-hidden>{parity === 'matched' ? '✓' : '●'}</span>{' '}
                  {live
                    ? parity === 'matched'
                      ? 'Verified against browser'
                      : parity === 'mismatch'
                        ? 'Live result · Browser mismatch'
                        : 'Live result · Shape checked'
                    : 'Recorded browser reference'}
                </span>
                {!live && (
                  <span className="result-hint">
                    {state.phase === 'pending'
                      ? `Running ${state.input}…`
                      : `Click Run live or pick ${workflow.presets[1]}`}
                  </span>
                )}
              </div>
              <div className="value" key={live?.result.checkedAt ?? 'recorded'}>
                {amount(workflow, output)}
              </div>
              <div className="value-label">{workflow.label}</div>
              {'piid' in output ? (
                <dl className="fields">
                  <div>
                    <dt>PIID</dt>
                    <dd>{String(output.piid)}</dd>
                  </div>
                  <div>
                    <dt>Award ID</dt>
                    <dd>{String(output.awardId)}</dd>
                  </div>
                </dl>
              ) : (
                <dl className="fields">
                  <div>
                    <dt>Package</dt>
                    <dd>{String(output.crate)}</dd>
                  </div>
                </dl>
              )}
              <a
                className="verify"
                href={sourceUrl(workflow, output)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Verify on {workflow.source} ↗
              </a>
            </>
          )}
        </div>
      </form>
      {live && (
        <div className="metrics" data-testid="live-metrics">
          <span>Live: {number.format(live.result.elapsedMs!)} ms</span>
          <span>
            {live.result.steps.length} requests
            {baseline
              ? ` (vs ${baseline.browser.requestStarts} in browser)`
              : ''}
          </span>
          <span>{live.status}</span>
          <time dateTime={live.result.checkedAt}>{live.result.checkedAt}</time>
        </div>
      )}
      <div className="tool-footer">
        <button
          className="button primary"
          onClick={() => download(active ?? workflow.spec)}
        >
          <span aria-hidden>↓</span> {active ? `Download ${active.id} (.zip)` : exportLabel}
        </button>
        <small>Typed client · OpenAPI · MCP stdio</small>
      </div>
    </section>
  );
}

const tabs = ['Calls & Graph', 'Generated Code', 'Use my HAR', 'Drift Guard'];
export function Studio({ workflow, active, onActive }: { workflow: Workflow; active?: WorkflowSpec; onActive: (spec?: WorkflowSpec) => void }) {
  const [selected, setSelected] = useState(0);
  const inspector = useRef<HTMLElement>(null);
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const jump = () => {
    setSelected(2);
    inspector.current?.scrollIntoView({ block: 'start' });
    tabButtons.current[2]?.focus({ preventScroll: true });
  };
  function key(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? 3
          : (index + (event.key === 'ArrowRight' ? 1 : 3)) % 4;
    setSelected(next);
    tabButtons.current[next]?.focus();
  }
  return (
    <>
      <div className="stage">
        <Recorded workflow={workflow} />
        <Tool key={workflow.spec.id} workflow={workflow} openHar={jump} active={active} />
      </div>
      <section
        className="inspector"
        ref={inspector}
        aria-label="Workflow inspector"
      >
        <div className="inspect-heading">
          <span className="eyebrow">03 / Workflow inspector</span>
          <span className="instrument-id">DEFINITION &amp; CONTRACT</span>
        </div>
        <div className="tabs" role="tablist" aria-label="Inspect workflow">
          {tabs.map((label, i) => (
            <button
              type="button"
              role="tab"
              aria-selected={selected === i}
              aria-controls={`inspector-panel-${i}`}
              tabIndex={selected === i ? 0 : -1}
              id={`inspector-tab-${i}`}
              ref={(node) => {
                tabButtons.current[i] = node;
              }}
              key={label}
              onKeyDown={(event) => key(event, i)}
              onClick={() => setSelected(i)}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          className="inspect-content panel"
          role="tabpanel"
          id={`inspector-panel-${selected}`}
          aria-labelledby={`inspector-tab-${selected}`}
        >
          {active && (selected === 0 || selected === 3) && (
            <p className="privacy">Preset inspector: {workflow.title}. Your custom workflow is active for Generated Code and downloads; Run live uses only the public preset.</p>
          )}
          <div hidden={selected !== 2}><LocalHar active={active} onActive={onActive} /></div>
          {selected === 0 ? (
            <Suspense
              fallback={<p role="status">Inspecting recorded calls…</p>}
            >
              <Calls workflow={workflow} />
            </Suspense>
          ) : selected === 1 ? (
            <Code workflow={workflow} active={active} />
          ) : selected === 2 ? (
            null
          ) : (
            <Drift workflow={workflow} />
          )}
        </div>
      </section>
    </>
  );
}
