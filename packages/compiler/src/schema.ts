import type { Json, Path, Schema } from './types.js';
export const jsonType = (x: Json): NonNullable<Schema['type']> => x === null ? 'null' : Array.isArray(x) ? 'array' : typeof x as NonNullable<Schema['type']>;
export const at = (value: Json | undefined, path: Path): Json | undefined => {
  let current = value;
  for (const key of path) {
    if (current === undefined || current === null || typeof current !== 'object' || !Object.hasOwn(current, key)) return undefined;
    current = (current as Record<string, Json>)[key];
  }
  return current;
};
export function inferSchema(values: Json[]): Schema {
  if (!values.length) return {};
  const types = [...new Set(values.map(jsonType))].sort();
  const variants = types.map(type => {
    const ofType = values.filter(v => jsonType(v) === type);
    if (type === 'array') return { type, items: inferSchema((ofType as Json[][]).flat()) };
    if (type !== 'object') return { type };
    const rows = ofType as Record<string, Json>[];
    const keys = [...new Set(rows.flatMap(Object.keys))].sort();
    return { type, properties: Object.fromEntries(keys.map(k => [k, inferSchema(rows.filter(r => Object.hasOwn(r, k)).map(r => r[k]))])), required: keys.filter(k => rows.every(r => Object.hasOwn(r, k))) };
  });
  return variants.length === 1 ? variants[0] : { anyOf: variants };
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.entries(value).filter(([,v]) => v !== undefined).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value);
}
export async function workflowDigest(spec: object): Promise<string> {
  const { workflowDigest: _, ...definition } = spec as { workflowDigest?: string };
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(definition)));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}
