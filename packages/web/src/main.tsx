import { createRoot } from 'react-dom/client';
import { useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { download, exportLabel, workflows } from './data.js';
import type { WorkflowSpec } from '@site2api/compiler';
import { Studio } from './studio.js';
import { Results } from './results.js';
import './style.css';
import './panels.css';
import './responsive.css';

function App() {
  const [index, setIndex] = useState(0);
  const [active, setActive] = useState<WorkflowSpec>();
  const label = active ? `Download ${active.id} (.zip)` : exportLabel;
  const selectPreset = (next: number) => { setIndex(next); setActive(undefined); };
  const switches = useRef<(HTMLButtonElement | null)[]>([]);
  const workflow = workflows[index];
  const results = location.pathname.replace(/\/$/, '') === '/results';
  function switchWorkflow(event: KeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
    selectPreset(next);
    switches.current[next]?.focus();
  }
  return (
    <>
      <header className="masthead">
        <div className="frame mast-inner">
          <a className="brand" href="/" aria-label="Site2API Studio">
            <img src="/mark.svg" alt="" width="38" height="38" />
            <span>
              <strong>Site2API</strong>
              <small>Browser workflow → deterministic REST &amp; MCP</small>
            </span>
          </a>
          <nav aria-label="Main navigation">
            <a href="/" aria-current={!results ? 'page' : undefined}>
              Studio
            </a>
            <a href="/results" aria-current={results ? 'page' : undefined}>
              Benchmarks
            </a>
          </nav>
          {!results && (
            <button
              className={`button primary mast-download${active ? ' mast-download-custom' : ''}`}
              aria-label={label}
              title={label}
              onClick={() => download(active ?? workflow.spec)}
            >
              <span aria-hidden>↓</span>
              <span className="mast-download-label">{label}</span>
            </button>
          )}
        </div>
      </header>
      {results ? (
        <Results />
      ) : (
        <main className="frame">
          <div className="instrument-bar">
            <h1 className="eyebrow">Workflow Studio</h1>
            <div
              className="switcher"
              role="group"
              aria-label="Example workflows"
            >
              {workflows.map((item, i) => (
                <button
                  key={item.spec.id}
                  ref={(node) => {
                    switches.current[i] = node;
                  }}
                  aria-pressed={!active && index === i}
                  onKeyDown={switchWorkflow}
                  onClick={() => selectPreset(i)}
                >
                  {item.title}
                </button>
              ))}
            </div>
            {active ? (
              <div className="chips"><button type="button" onClick={() => setActive(undefined)}>Back to preset</button></div>
            ) : <span className="instrument-id">SPEC / 0{index + 1}</span>}
          </div>
          <Studio workflow={workflow} active={active} onActive={setActive} />
        </main>
      )}
      <footer className="frame footer">
        <span>Site2API / Workflow compiler</span>
        <span>
          Public JSON only <b>·</b> No browser or model in the runtime
        </span>
      </footer>
    </>
  );
}

const mount = document.body.firstElementChild;
if (!(mount instanceof HTMLElement))
  throw new Error('Studio mount is missing.');
createRoot(mount).render(<App />);
