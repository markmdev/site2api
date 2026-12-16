import { use, useMemo, useState } from 'react';
import {
  checkDrift,
  compileHar,
  generateFiles,
  parseHar,
} from '@site2api/compiler';
import type { CompileResult, WorkflowSpec } from '@site2api/compiler';
import {
  json,
  observed,
  parse,
  pathText,
  reference,
  workflows,
} from './data.js';
import type { Workflow } from './data.js';

const captureReports = new Map(
  workflows.map((workflow) => {
    const archive = parse(workflow.first);
    const rows = parseHar(archive);
    const report: Promise<{ result?: CompileResult; error?: string }> =
      compileHar(archive, workflow.selection, parse(workflow.second))
        .then((result) => ({ result }))
        .catch((error) => ({
          error:
            error instanceof Error
              ? error.message
              : 'Could not inspect the capture.',
        }));
    return [workflow.spec.id, { rows, report }] as const;
  }),
);

export function Calls({ workflow }: { workflow: Workflow }) {
  const capture = captureReports.get(workflow.spec.id);
  if (!capture) throw new Error('Bundled capture not found.');
  const { rows, report } = capture;
  const { result, error } = use(report);
  const binding = workflow.selection.inputs?.[0];
  return (
    <>
      <div className="section-heading">
        <div>
          <span className="eyebrow">Retained execution path</span>
          <h2>Two calls. One dependency.</h2>
        </div>
        <span className="badge verified">Confirmed ranking</span>
      </div>
      <div className="graph">
        <div>
          <span className="eyebrow">01 / Search</span>
          <code>{workflow.chain[0]}</code>
          <small>
            Input <code>{binding?.name}</code> →{' '}
            <code>{binding && pathText(binding.position)}</code>
          </small>
        </div>
        <div className="graph-edge">
          <span aria-hidden>──▶</span>
          <code>{workflow.edge}</code>
        </div>
        <div>
          <span className="eyebrow">02 / Detail</span>
          <code>{workflow.chain[1]}</code>
          <small>{workflow.rule}</small>
        </div>
      </div>
      <div className="section-heading tight">
        <div>
          <h3>Sanitized capture entries</h3>
          <p>
            Minimized HAR derivative, not the full browser waterfall. Paths omit
            query strings.
          </p>
        </div>
        <span className="instrument-id">{rows.length} ENTRIES</span>
      </div>
      {error && <p role="alert">{error}</p>}
      {result?.ok === false && (
        <p role="alert">
          {result.refusal.code} · {result.refusal.message}
        </p>
      )}
      <div
        className="table-scroll"
        tabIndex={0}
        role="region"
        aria-label="Captured calls"
      >
        <table>
          <thead>
            <tr>
              <th>Status</th>
              <th>Method</th>
              <th>Path</th>
              <th>Classification</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ index, url, entry, diagnostic }) => {
              const detail = result?.diagnostics.requests[index] ?? diagnostic;
              return (
                <tr key={index}>
                  <td>{entry.response.status || '—'}</td>
                  <td>{detail.method}</td>
                  <td>
                    <code>{url.pathname}</code>
                  </td>
                  <td>
                    <span
                      className={`badge ${detail.included ? 'verified' : 'neutral'}`}
                    >
                      {detail.classification}
                    </span>
                  </td>
                  <td>
                    {detail.included ? (
                      <strong>Included · </strong>
                    ) : result?.ok ? (
                      <strong>Excluded · </strong>
                    ) : null}
                    {detail.reason}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

const paths = [
  'src/client.ts',
  'src/mcp.ts',
  'src/server.ts',
  'openapi.json',
  'src/contract.test.ts',
  'workflow.spec.json',
];
const syntax =
  /('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\b(?:import|from|export|type|const|new|await|async|return|if|function|interface|true|false|null)\b)/g;
function Snippet({ title, text }: { title: string; text: string }) {
  const [status, setStatus] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Copied');
    } catch (error) {
      const reason = error instanceof Error ? ` (${error.name})` : '';
      setStatus(`Clipboard unavailable${reason}. Select and copy the text.`);
    }
  }
  return (
    <div className="snippet">
      <div className="snippet-bar">
        <code>{title}</code>
        <button type="button" className="button secondary" onClick={copy}>
          Copy
        </button>
        <span role="status">{status}</span>
      </div>
      <pre tabIndex={0}>
        <code>
          {/\.(?:ts|json)$/.test(title)
            ? text.split(syntax).map((piece, i) =>
                i % 2 ? (
                  <span
                    key={i}
                    className={
                      /^['"]/.test(piece) ? 'token-string' : 'token-keyword'
                    }
                  >
                    {piece}
                  </span>
                ) : (
                  piece
                ),
              )
            : text}
        </code>
      </pre>
    </div>
  );
}
export function Code({ workflow, active }: { workflow: Workflow; active?: WorkflowSpec }) {
  const [file, setFile] = useState(paths[0]);
  const [client, setClient] = useState<'claude' | 'codex'>('claude');
  const spec = active ?? workflow.spec;
  const files = useMemo(() => generateFiles(spec), [spec]);
  const args = [
    '/absolute/path/to/project/node_modules/tsx/dist/cli.mjs',
    '/absolute/path/to/project/src/mcp.ts',
  ];
  const config = json({
    [client === 'claude' ? 'mcpServers' : 'mcp_servers']: {
      [spec.id]: { command: 'node', args },
    },
  });
  return (
    <>
      <div className="section-heading">
        <div>
          <span className="eyebrow">Export preview</span>
          <h2>{spec.id} · Export preview</h2>
        </div>
        <span className="badge neutral">Generated from WorkflowSpec</span>
      </div>
      <div
        className="file-tabs chips"
        role="group"
        aria-label="Generated files"
      >
        {paths.map((path) => (
          <button
            key={path}
            aria-pressed={file === path}
            onClick={() => setFile(path)}
          >
            {path}
          </button>
        ))}
      </div>
      <Snippet key={file} title={file} text={files[file]} />
      <div className="snippet-grid">
        <div>
          <h3>Call REST</h3>
          <p>
            After unpacking the ZIP: <code>npm ci</code>, then{' '}
            <code>npm run start:rest</code>.
          </p>
          <Snippet
            title="Terminal"
            text={`curl --json '${JSON.stringify(active ? Object.fromEntries(spec.inputs.map(name => [name, 'example'])) : { [workflow.field]: workflow.presets[0] })}' http://127.0.0.1:8787/run`}
          />
        </div>
        <div>
          <h3>Connect an MCP client</h3>
          <p>
            Replace both placeholder paths with absolute paths to the extracted
            package.
          </p>
          <div className="chips config-switch">
            <button
              aria-pressed={client === 'claude'}
              onClick={() => setClient('claude')}
            >
              Claude Desktop
            </button>
            <button
              aria-pressed={client === 'codex'}
              onClick={() => setClient('codex')}
            >
              Codex
            </button>
          </div>
          <Snippet
            key={client}
            title={
              client === 'claude'
                ? 'Claude Desktop JSON'
                : 'MCP definition · JSON'
            }
            text={config}
          />
          {client === 'codex' && (
            <Snippet
              title="Install in Codex"
              text={`codex mcp add ${spec.id} -- node ${args.join(' ')}`}
            />
          )}
        </div>
      </div>
    </>
  );
}

export function Drift({ workflow }: { workflow: Workflow }) {
  const [current, select] = useState(0);
  const original = observed(reference(workflow));
  const field = workflow.outputField;
  const test = { ...original };
  const choices = [
    'Valid live shape',
    `Missing ${workflow.rawField}`,
    'Type changed (string instead of number)',
    'Unexpected null value',
    'Benign addition · projected-output contract check',
  ];
  if (current === 1) delete test[field];
  if (current === 2) test[field] = String(original[field]);
  if (current === 3) test[field] = null;
  if (current === 4) test.newUpstreamField = true;
  const report = checkDrift(test, workflow.spec.outputSchema);
  const changes = [...report.breaking, ...report.additive].map(
    ({ code, path }) => ({
      code,
      path,
      ...(code === 'ADDED_OPTIONAL_FIELD' ? {} : { before: original[field] }),
      ...(code === 'MISSING_REQUIRED_FIELD'
        ? {}
        : { after: test[String(path[0])] }),
    }),
  );
  return (
    <>
      <div className="section-heading">
        <div>
          <span className="eyebrow">Drift guard</span>
          <h2>Interactive Contract Check (Projected Output)</h2>
          <p>
            These generated samples exercise the output schema, not the live
            service. The executor projects only declared fields and discards extra
            raw upstream fields; the additive example adds a field to the
            projected output. <code>{workflow.rawField}</code> projects to{' '}
            <code>{field}</code>.
          </p>
        </div>
      </div>
      <div className="drift-grid">
        <div
          className="scenario-list"
          role="group"
          aria-label="Generated scenarios"
        >
          {choices.map((label, i) => (
            <button
              type="button"
              key={label}
              aria-pressed={current === i}
              onClick={() => select(i)}
            >
              <span>0{i + 1}</span>
              {label}
            </button>
          ))}
        </div>
        <div
          className={`drift-output ${report.ok ? '' : 'blocked'}`}
          aria-live="polite"
        >
          <span className={`badge ${report.ok ? 'verified' : 'warm'}`}>
            {report.ok ? 'PASS' : 'BLOCKED'} ·{' '}
            {report.breaking.length
              ? 'Breaking'
              : report.additive.length
                ? 'Non-breaking'
                : 'Valid'}
          </span>
          <h3>
            {report.breaking[0]?.code ??
              report.additive[0]?.code ??
              'Contract satisfied'}
          </h3>
          <p>
            {report.ok
              ? report.additive.length
                ? 'Existing fields stay valid. REST and MCP still receive the projected data.'
                : 'REST and MCP callers receive the projected data.'
              : 'REST and MCP callers receive a hard contract refusal, not data.'}
          </p>
          <div className="snippet">
            <div className="snippet-bar">
              <code>JSON diff · projected output</code>
            </div>
            <pre tabIndex={0}>{json(changes)}</pre>
          </div>
        </div>
      </div>
    </>
  );
}
