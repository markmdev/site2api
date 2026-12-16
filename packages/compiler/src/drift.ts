import { canonical, jsonType } from './schema.js';
import type { DriftReport, Json, Path, Schema } from './types.js';
export function checkDrift(value: Json, schema: Schema, expected?: Json): DriftReport {
  const report: DriftReport = { ok: true, breaking: [], additive: [], parity: 'not_checked' };
  function visit(v: Json, s: Schema, path: Path) {
    if (s.anyOf) {
      const branch = s.anyOf.find(b => b.type === jsonType(v));
      if (branch) visit(v, branch, path);
      else report.breaking.push({ code: v === null ? 'NULL_NOT_ALLOWED' : 'TYPE_MISMATCH', path });
      return;
    }
    if (!s.type) return;
    if (jsonType(v) !== s.type || (s.type === 'number' && !Number.isFinite(v))) {
      report.breaking.push({ code: v === null ? 'NULL_NOT_ALLOWED' : 'TYPE_MISMATCH', path }); return;
    }
    if (Array.isArray(v) && s.items) v.forEach((item, i) => visit(item, s.items!, [...path, i]));
    if (v !== null && typeof v === 'object' && !Array.isArray(v) && s.properties) {
      for (const key of s.required ?? []) if (!Object.hasOwn(v, key)) report.breaking.push({ code: 'MISSING_REQUIRED_FIELD', path: [...path, key] });
      for (const [key, child] of Object.entries(v)) {
        if (Object.hasOwn(s.properties, key)) visit(child, s.properties[key], [...path, key]);
        else report.additive.push({ code: 'ADDED_OPTIONAL_FIELD', path: [...path, key] });
      }
    }
  }
  visit(value, schema, []);
  if (expected !== undefined) {
    report.parity = canonical(value) === canonical(expected) && !report.breaking.length ? 'matched' : 'mismatch';
    if (report.parity === 'mismatch') report.breaking.push({ code: 'VALUE_MISMATCH', path: [] });
  }
  report.ok = !report.breaking.length;
  return report;
}
