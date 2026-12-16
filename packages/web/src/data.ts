import {
  checkDrift,
  decodeWorkflowSpec,
  generateZip,
} from '@site2api/compiler';
import type {
  HarArchive,
  Json,
  Path,
  Position,
  Selection,
  WorkflowSpec,
} from '@site2api/compiler';
import usaSpec from '../../worker/src/workflows/usaspending-top-contract.json' with { type: 'json' };
import cratesSpec from '../../worker/src/workflows/crates-package-detail.json' with { type: 'json' };
import nasa from '../../../fixtures/har/usaspending-top-contract-nasa.har?raw';
import spaceX from '../../../fixtures/har/usaspending-top-contract-spacex.har?raw';
import serde from '../../../fixtures/har/crates-package-detail-serde.har?raw';
import tokio from '../../../fixtures/har/crates-package-detail-tokio.har?raw';
import usaSelection from '../../../fixtures/har/usaspending-top-contract.selection.json' with { type: 'json' };
import crateSelection from '../../../fixtures/har/crates-package-detail.selection.json' with { type: 'json' };
import paired from '../../../fixtures/benchmarks/paired-runs.json' with { type: 'json' };

export { paired };
export const parse = (text: string): HarArchive => JSON.parse(text);
export const number = new Intl.NumberFormat('en-US');
const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
export const pathText = (path: Path) =>
  path.reduce<string>(
    (out, part) =>
      typeof part === 'number'
        ? `${out}[${part}]`
        : out
          ? `${out}.${part}`
          : part,
    '',
  ) || '$';
export const digestText = (digest: string) => `sha256:${digest.slice(0, 8)}…`;
export const json = (value: unknown) => JSON.stringify(value, null, 2);
export const exportLabel = 'Download REST + MCP (.zip)';
export const rowInput = (row: { input: object }) =>
  String(Object.values(row.input)[0]);

function decodePosition(raw: Path): Position {
  const [kind, ...tail] = raw;
  if (kind === 'body') return [kind, ...tail];
  if (
    (kind === 'path' || kind === 'query') &&
    tail.length === 1 &&
    typeof tail[0] === 'number'
  )
    return [kind, tail[0]];
  throw new Error('Invalid bundled selection position.');
}

function decodeSelection(
  raw: typeof usaSelection | typeof crateSelection,
): Selection {
  return {
    ...raw,
    inputs: raw.inputs.map((binding) => ({
      ...binding,
      position: decodePosition(binding.position),
    })),
    selections: raw.selections.map((binding) => ({
      ...binding,
      position: decodePosition(binding.position),
    })),
  };
}

const usa = {
  title: 'USAspending · Top Contract',
  signature: 'topContract',
  field: 'keyword',
  presets: ['NASA', 'SpaceX', 'Lockheed'],
  label: 'Potential Award Amount',
  rawField: 'base_and_all_options',
  outputField: 'potentialAwardAmount',
  source: 'USAspending.gov',
  spec: decodeWorkflowSpec(usaSpec),
  first: nasa,
  second: spaceX,
  selection: decodeSelection(usaSelection),
  chain: ['POST /api/v2/search/spending_by_award/', 'GET /api/v2/awards/{id}/'],
  edge: 'results[0].generated_internal_id',
  rule: 'First row in upstream rank',
};
const crates = {
  title: 'crates.io · Package Detail',
  signature: 'packageDetail',
  field: 'query',
  presets: ['serde', 'tokio', 'clap'],
  label: 'Published releases',
  rawField: 'crate.num_versions',
  outputField: 'versionCount',
  source: 'crates.io',
  spec: decodeWorkflowSpec(cratesSpec),
  first: serde,
  second: tokio,
  selection: decodeSelection(crateSelection),
  chain: ['GET /api/v1/crates?q={query}', 'GET /api/v1/crates/{id}'],
  edge: 'crates[0].id',
  rule: 'First result in upstream relevance order',
};
export const workflows = [usa, crates];
export type Workflow = typeof usa;
export const observed = (
  row: (typeof paired.rows)[number],
): Record<string, Json> =>
  Object.fromEntries(
    Object.entries(row.observed).filter(([, value]) => value !== undefined),
  );
export const reference = (workflow: Workflow) =>
  paired.rows.find((row) => row.workflowId === workflow.spec.id)!;
export const amount = (workflow: Workflow, output: Record<string, Json>) =>
  workflow.field === 'keyword'
    ? dollars.format(Number(output.potentialAwardAmount))
    : `${number.format(Number(output.versionCount))} versions`;
export function evidence(
  workflow: Workflow,
  input: string,
  output: Record<string, Json>,
) {
  const row = paired.rows.find(
    (row) => row.workflowId === workflow.spec.id && rowInput(row) === input,
  );
  return row
    ? checkDrift(output, workflow.spec.outputSchema, observed(row)).parity
    : 'not_checked';
}
export const sourceUrl = (workflow: Workflow, output: Record<string, Json>) =>
  workflow.field === 'keyword'
    ? `https://www.usaspending.gov/award/${encodeURIComponent(String(output.awardId))}`
    : `https://crates.io/crates/${encodeURIComponent(String(output.crate))}`;

export function download(spec: WorkflowSpec) {
  const url = URL.createObjectURL(
    new Blob([generateZip(spec)], { type: 'application/zip' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `${spec.id}.zip`;
  link.click();
  requestAnimationFrame(() => URL.revokeObjectURL(url));
}
