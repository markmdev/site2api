import { compileHar } from '@site2api/compiler';
import type { HarArchive, Selection } from '@site2api/compiler';

const cratesInterval = 1100;
export const cratesPolicyNote = 'crates.io: requests are paced at least 1,100 ms apart in the exported workflow.';
export const isCrates = (url: string) => new URL(url).hostname === 'crates.io';

export async function compileWithServicePolicy(first: HarArchive, selection: Selection, second?: HarArchive) {
  const result = await compileHar(first, selection, second);
  if (!result.ok || result.spec.minSpacingMs >= cratesInterval || !result.spec.steps.some(step => isCrates(step.origin))) return result;
  return compileHar(first, { ...selection, minSpacingMs: cratesInterval }, second);
}
