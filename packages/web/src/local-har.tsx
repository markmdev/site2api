import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { parseHar } from '@site2api/compiler';
import type {
  CandidateBinding,
  CompileResult,
  HarArchive,
  HarEntry,
  Json,
  Path,
  Selection,
  WorkflowSpec,
} from '@site2api/compiler';
import { identifier, privateField, safePath } from '../../compiler/src/redactor.js';
import {
  digestText,
  download,
  exportLabel,
  json,
  parse,
  pathText,
  workflows,
} from './data.js';

import { compileWithServicePolicy, cratesPolicyNote, isCrates } from './service-policy.js';

type InputPair = { name: string; first: HarArchive; second?: HarArchive };
const crate = workflows[1];
const demoEntry = (route: string, response: Json): HarEntry => ({
  request: { method: 'GET', url: `https://example.invalid${route}` },
  response: {
    status: 200,
    content: { mimeType: 'application/json', text: JSON.stringify(response) },
  },
});
const archive = (...entries: HarEntry[]): HarArchive => ({
  log: { version: '1.2', entries },
});
function example(kind: number): InputPair & { selection: Selection } {
  if (kind === 0)
    return {
      name: 'crates.io · serde + tokio',
      first: parse(crate.first),
      second: parse(crate.second),
      selection: crate.selection,
    };
  const selection: Selection = {
    id: 'panel-detail',
    toolName: 'panel_detail',
    outputs: { reading: { path: ['reading'] } },
    reviewConstants: true,
  };
  if (kind === 1) {
    const pair = (input: string, id: string) =>
      archive(
        demoEntry(`/panels?query=${input}`, {
          panels: [{ serial: id, alias: id }, { serial: id }],
        }),
        demoEntry(`/panel/${id}`, { reading: 42 }),
      );
    return {
      name: 'Synthetic capture · repeated identifier',
      first: pair('north', 'panel-red'),
      second: pair('south', 'panel-blue'),
      selection: { ...selection, targetEntry: 1, pairedTargetEntry: 1 },
    };
  }
  const entry = demoEntry('/report', { reading: 42 });
  if (kind === 2)
    entry.request.headers = [
      { name: 'Cookie', value: 'session=FICTIONAL_SESSION_MARKER' },
      { name: 'Authorization', value: 'Bearer FICTIONAL_AUTH_MARKER' },
    ];
  else delete entry.response.content.text;
  return {
    name:
      kind === 2
        ? 'Synthetic capture · authenticated request'
        : 'Synthetic capture · omitted content',
    first: archive(entry),
    selection: { ...selection, targetEntry: 0 },
  };
}
function localError(error: unknown) {
  const reason =
    error instanceof DOMException && error.name === 'OperationError'
      ? 'Workflow hashing failed.'
      : 'The local compiler could not process this capture.';
  return reason;
}

const scenarios = [
  ['Compile crates.io captures locally', 'serde + tokio → portable ZIP'],
  ['Resolve Ambiguous Binding', 'Pick the source of a repeated ID'],
  ['Refusal: Session / Auth Required', 'Protected requests are not replayed'],
  ['Refusal: Omitted HAR Bodies', 'Get instructions to re-record'],
];

function Completion({ spec }: { spec: WorkflowSpec }) {
  return (
    <div className="har-result" role="status">
      <div>
        <span className="badge verified">Compiled locally</span>
        <p>
          <code title={spec.workflowDigest}>
            {digestText(spec.workflowDigest)}
          </code>{' '}
          · {spec.steps.length} retained calls ·{' '}
          {spec.inputs.length
            ? `Inputs: ${spec.inputs.join(', ')}`
            : 'Fixed inputs'}
        </p>
      </div>
      <button className="button primary" onClick={() => download(spec)}>
        ↓ {exportLabel}
      </button>
    </div>
  );
}
function Refusal({
  refusal,
  resolve,
  confirmPagination,
}: {
  refusal: Extract<CompileResult, { ok: false }>['refusal'];
  resolve: (candidate: CandidateBinding) => void;
  confirmPagination?: () => void;
}) {
  return (
    <div
      className="har-result refusal"
      role="region"
      aria-label="Compiler refusal"
    >
      <div>
        <span className="badge warm">{refusal.code}</span>
        <p>{refusal.message}</p>
        {refusal.code === 'MISSING_BODIES' && (
          <p>
            In Chrome DevTools → Network, turn on Preserve log, re-record both
            steps, then choose <strong>Export HAR (sanitized)</strong>. Confirm
            the file contains <code>response.content.text</code> for the JSON
            calls before retrying.
          </p>
        )}
        {refusal.code === 'UNCONFIRMED_PAGINATION' && confirmPagination && (
          <button className="button secondary" onClick={confirmPagination}>Confirm fixed captured pages</button>
        )}
        {!!refusal.candidates?.length && (
          <div className="chips tie" aria-label="Candidate binding paths">
            {refusal.candidates.map((candidate, index) => (
              <button key={index} onClick={() => resolve(candidate)}>
                <code>{pathText(candidate.sourcePath)}</code>
                <small>
                  Entry {candidate.sourceEntry + 1}{candidate.pairedSourceEntry !== undefined && ` / paired entry ${candidate.pairedSourceEntry + 1}`} →{' '}
                  {pathText(candidate.position)}
                </small>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function leafPaths(
  value: Json | undefined,
  path: Path = [],
  out: Path[] = [],
): Path[] {
  if (out.length >= 500 || !safePath(path)) return out;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length && out.length < 500; i++)
      leafPaths(value[i], [...path, i], out);
  } else if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      if (out.length >= 500) break;
      leafPaths(value[key], [...path, key], out);
    }
  } else if (value !== undefined) out.push(path);
  return out;
}
function review(action: Selection, candidate: CandidateBinding): Selection {
  return {
    ...action,
    selections: [
      ...(action.selections ?? []).filter(previous => previous.targetEntry !== candidate.targetEntry || json(previous.position) !== json(candidate.position)),
      {
        ...candidate,
        ...(candidate.selectIndex === undefined
          ? {}
          : {
              sortRule: `User confirmed upstream row ${candidate.selectIndex + 1} in the recorded order.`,
            }),
      },
    ],
  };
}
type ActiveImport = { active?: WorkflowSpec; onActive: (spec?: WorkflowSpec) => void };

function ImportEditor({ data, active, onActive }: { data: InputPair } & ActiveImport) {
  const first = parseHar(data.first).filter(
    (row) => row.diagnostic.classification === 'candidate_json_api',
  );
  const second = data.second
    ? parseHar(data.second).filter(
        (row) => row.diagnostic.classification === 'candidate_json_api',
      )
    : [];
  const [target, setTarget] = useState(first.at(-1)?.index ?? -1);
  const [pairedTarget, setPairedTarget] = useState(second.at(-1)?.index ?? -1);
  const [paths, setPaths] = useState<Path[]>([]);
  const [posts, setPosts] = useState<number[]>([]);
  const [reviewed, setReviewed] = useState(false);
  const [action, setAction] = useState<Selection>();
  const [result, setResult] = useState<CompileResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const operation = useRef(0);
  const selected = first.find((row) => row.index === target);
  const leaves = selected?.auth ? [] : leafPaths(selected?.response);
  const reset = () => {
    operation.current++;
    onActive();
    setResult(undefined);
    setReviewed(false);
    setError('');
    setBusy(false);
  };
  async function prepare(selection: Selection) {
    const run = ++operation.current;
    onActive();
    setNames({});
    setAction(selection);
    setBusy(true);
    setError('');
    setReviewed(false);
    setResult(undefined);
    try {
      const compiled = await compileWithServicePolicy(data.first, selection, data.second);
      if (operation.current === run) setResult(compiled);
    } catch (error) {
      if (operation.current === run) setError(localError(error));
    } finally {
      if (operation.current === run) setBusy(false);
    }
  }
  const toggle = (path: Path) => {
    reset();
    setPaths((current) =>
      current.some((p) => json(p) === json(path))
        ? current.filter((p) => json(p) !== json(path))
        : [...current, path],
    );
  };
  function outputName(path: Path, index: number) {
    const leaf = String(path.at(-1) ?? 'value');
    return `${/^[A-Za-z_][A-Za-z0-9_-]{0,48}$/.test(leaf) ? leaf : 'value'}_${index + 1}`;
  }
  return (
    <div className="import-editor">
      <div className="section-heading tight">
        <div>
          <h3>Inspect imported HAR</h3>
          <p>
            Choose the response to project. Request paths and raw response
            values are hidden here.
          </p>
        </div>
        <span className="badge neutral">{first.length} JSON candidates</span>
      </div>
      {first.length === 0 ? (
        <p role="alert">No candidate JSON calls were found.</p>
      ) : (
        <>
          <fieldset>
            <legend>Primary HAR · target response</legend>
            <div className="candidate-list">
              {first.map((row) => (
                <label key={row.index}>
                  <input
                    type="radio"
                    name="target"
                    checked={target === row.index}
                    onChange={() => {
                      reset();
                      setPaths([]);
                      setTarget(row.index);
                    }}
                  />
                  <span>
                    Entry {row.index + 1} · {row.diagnostic.method} ·{' '}
                    {row.entry.response.status} ·{' '}
                    {row.auth
                      ? 'Auth or session'
                      : row.missing
                        ? 'Content missing'
                        : row.url.origin}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {data.second && (
            <label className="paired-target">
              Paired HAR · target response{' '}
              <select
                value={pairedTarget}
                onChange={(event) => {
                  reset();
                  setPairedTarget(Number(event.target.value));
                }}
              >
                <option value={-1}>Find from output paths</option>
                {second.map((row) => (
                  <option key={row.index} value={row.index}>
                    Entry {row.index + 1} · {row.diagnostic.method} ·{' '}
                    {row.entry.response.status}
                  </option>
                ))}
              </select>
            </label>
          )}
          {leaves.length > 0 && (
            <fieldset>
              <legend>Project JSON leaf fields (up to 500 shown)</legend>
              <div className="candidate-list leaves">
                {leaves.map((path) => (
                  <label key={json(path)}>
                    <input
                      type="checkbox"
                      checked={paths.some((p) => json(p) === json(path))}
                      onChange={() => toggle(path)}
                    />
                    <code>{pathText(path)}</code>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {first.some((row) => row.diagnostic.method === 'POST') && (
            <fieldset>
              <legend>Confirm which POST calls are read-only</legend>
              <div className="candidate-list">
                {first
                  .filter((row) => row.diagnostic.method === 'POST')
                  .map((row) => (
                    <label key={row.index}>
                      <input
                        type="checkbox"
                        checked={posts.includes(row.index)}
                        onChange={(event) => {
                          reset();
                          setPosts((value) =>
                            event.target.checked
                              ? [...value, row.index]
                              : value.filter((i) => i !== row.index),
                          );
                        }}
                      />
                      Entry {row.index + 1} · POST is a read, not a write
                    </label>
                  ))}
              </div>
            </fieldset>
          )}
          <button
            className="button secondary"
            disabled={
              busy || (!paths.length && !selected?.auth && !selected?.missing)
            }
            onClick={() =>
              void prepare({
                targetEntry: target,
                pairedTargetEntry: pairedTarget >= 0 ? pairedTarget : undefined,
                outputs: paths.length
                  ? Object.fromEntries(
                      paths.map((path, index) => [
                        outputName(path, index),
                        { path },
                      ]),
                    )
                  : { value: { path: [] } },
                readonlyPostEntries: posts,
                reviewConstants: true,
              })
            }
          >
            {busy ? 'Inspecting…' : 'Preview retained constants'}
          </button>
        </>
      )}
      {error && (
        <div className="har-result refusal" role="alert">
          {error}
        </div>
      )}
      {result?.ok === false && (
        <Refusal
          refusal={result.refusal}
          confirmPagination={() => action && void prepare({ ...action, confirmPagination: true })}
          resolve={(candidate) =>
            action && void prepare(review(action, candidate))
          }
        />
      )}
      {result?.ok && (
        <div className="constant-review">
          <h3>Review retained constants and destinations</h3>
          <p>
            Response samples and headers are not exported. Check that every
            retained request value is public and intended.
          </p>
          {result.spec.steps.some(step => isCrates(step.origin)) && <p>{cratesPolicyNote}</p>}
          {action?.confirmPagination && <p>Fixed captured step chain; this workflow does not auto-paginate.</p>}
          <p>{result.spec.inputs.length ? `Detected parameters: ${result.spec.inputs.join(', ')}` : 'Fixed inputs · no editable parameters'}</p>
          {result.spec.inputs.length > 0 && (
            <form className="parameter-review" onSubmit={event => {
              event.preventDefault();
              if (!action) return;
              const next = result.spec.inputs.map(name => Object.hasOwn(names, name) ? names[name] : name);
              if (next.some(name => !identifier(name) || privateField(name)) || new Set(next).size !== next.length) {
                setError('Use distinct, non-sensitive input names (letters, numbers, underscores or hyphens, starting with a letter or underscore).');
                return;
              }
              const originals = Object.entries(action.inputNames ?? {});
              void prepare({ ...action, inputNames: Object.fromEntries(result.spec.inputs.map((name, i) => [originals.find(([, current]) => current === name)?.[0] ?? name, next[i]])) });
            }}>
              {result.spec.inputs.map(name => (
                <label key={name}>Rename {name} <input type="text" value={Object.hasOwn(names, name) ? names[name] : name} onChange={event => {
                  const value = event.target.value;
                  setNames(current => ({ ...current, [name]: value }));
                  if (reviewed) { setReviewed(false); onActive(); }
                }} /></label>
              ))}
              <button type="submit" className="button secondary" disabled={!Object.keys(names).length}>Apply parameter names</button>
            </form>
          )}
          <pre tabIndex={0}>{json({ steps: result.spec.steps, identityChecks: result.spec.identityChecks ?? [] })}</pre>
          <label>
            <input
              type="checkbox"
              checked={reviewed}
              disabled={Object.keys(names).length > 0}
              onChange={(event) => {
                setReviewed(event.target.checked);
                onActive(event.target.checked ? result.spec : undefined);
              }}
            />{' '}
            I reviewed and approve the retained request constants.
          </label>
          {reviewed && <Completion spec={result.spec} />}
          {reviewed && active?.workflowDigest !== result.spec.workflowDigest && (
            <button className="button secondary" onClick={() => onActive(result.spec)}>Activate this workflow</button>
          )}
        </div>
      )}
    </div>
  );
}

export function LocalHar({ active, onActive }: ActiveImport) {
  const [attempt, setAttempt] = useState<{
    data: InputPair;
    selection: Selection;
    result: CompileResult;
  }>();
  const [upload, setUpload] = useState<{ key: number; data: InputPair }>();
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const task = useRef(0);
  const filePicker = useRef<HTMLInputElement>(null);
  async function run(data: InputPair, selection: Selection) {
    const id = ++task.current;
    onActive();
    setBusy(true);
    setError('');
    setAttempt(undefined);
    setUpload(undefined);
    try {
      const result = await compileWithServicePolicy(data.first, selection, data.second);
      if (task.current === id) setAttempt({ data, selection, result });
    } catch (error) {
      if (task.current === id) setError(localError(error));
    } finally {
      if (task.current === id) setBusy(false);
    }
  }
  async function load(chosen: File[]) {
    if (!chosen.length) return;
    const id = ++task.current;
    onActive();
    setBusy(true);
    setAttempt(undefined);
    setUpload(undefined);
    setFiles(chosen);
    setError('');
    try {
      if (
        chosen.length > 2 ||
        chosen.some(
          (file) => file.size > 20_000_000 || !/\.har$/i.test(file.name),
        )
      )
        throw new Error('LIMIT');
      const [first, second] = await Promise.all(
        chosen.map(async (file) => {
          const capture = parse(await file.text());
          parseHar(capture);
          return capture;
        }),
      );
      if (task.current === id)
        setUpload({ key: id, data: { name: 'Imported HAR', first, second } });
    } catch (error) {
      if (task.current === id)
        setError(
          error instanceof Error && error.message === 'LIMIT'
            ? 'Choose one or two .har files (up to 20 MB each).'
            : 'INVALID_CAPTURE · Choose a valid Chrome DevTools HAR 1.2 file.',
        );
    } finally {
      if (task.current === id) setBusy(false);
    }
  }
  function drop(event: DragEvent) {
    event.preventDefault();
    void load(Array.from(event.dataTransfer.files));
  }
  return (
    <>
      <div className="section-heading">
        <div>
          <span className="eyebrow">Local compiler</span>
          <h2>Use my HAR</h2>
        </div>
        <span className="badge verified">No server round trip</span>
      </div>
      <p className="privacy">
        <strong>Runs 100% in your browser. Zero uploads.</strong> Cookies, auth
        headers, and raw samples are stripped before export. Session-dependent
        calls are refused.
      </p>
      <div className="local-grid">
        <div>
          <div
            className="drop"
            onDragOver={(event) => event.preventDefault()}
            onDrop={drop}
          >
            <span className="drop-icon" aria-hidden>
              ⇧
            </span>
            <strong>Drop a Chrome DevTools HAR</strong>
            <p>
              1 capture produces fixed inputs; add a 2nd capture with a
              different search term to auto-detect editable parameters.
            </p>
            <input
              ref={filePicker}
              type="file"
              accept=".har"
              multiple
              hidden
              onChange={(event) => {
                void load(Array.from(event.target.files ?? []));
                event.target.value = '';
              }}
            />
            <button
              className="button secondary"
              onClick={() => filePicker.current?.click()}
            >
              Choose HAR files
            </button>
            {!!files.length && (
              <small>
                {files.length} file{files.length > 1 ? 's' : ''} selected
              </small>
            )}
          </div>
          {files.length === 1 && (
            <label className="add-pair">
              Add paired HAR{' '}
              <input
                type="file"
                accept=".har"
                aria-label="Add paired HAR"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void load([files[0], file]);
                  event.target.value = '';
                }}
              />
            </label>
          )}
        </div>
        <div className="scenario-list" aria-label="Local compiler scenarios">
          {scenarios.map(([title, detail], i) => (
            <button
              key={title}
              onClick={() => {
                const demo = example(i);
                setFiles([]);
                void run(demo, demo.selection);
              }}
            >
              <span>0{i + 1}</span>
              <div>
                <strong>{title}</strong>
                <small>{detail}</small>
              </div>
            </button>
          ))}
        </div>
      </div>
      {busy && <p role="status">Inspecting locally…</p>}
      {error && (
        <div className="har-result refusal" role="alert">
          {error}
        </div>
      )}
      {attempt && (
        <div className="local-attempt">
          <div className="eyebrow">{attempt.data.name}</div>
          {attempt.result.ok ? (
            <Completion spec={attempt.result.spec} />
          ) : (
            <Refusal
              refusal={attempt.result.refusal}
              resolve={(candidate) =>
                void run(attempt.data, review(attempt.selection, candidate))
              }
            />
          )}
        </div>
      )}
      {upload && <ImportEditor key={upload.key} data={upload.data} active={active} onActive={onActive} />}
    </>
  );
}
