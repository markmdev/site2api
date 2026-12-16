export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Path = (string | number)[];
export type Header = { name: string; value: string };
export type HarEntry = {
  pageref?: string; startedDateTime?: string; time?: number;
  request: { url: string; method: string; headers?: Header[]; cookies?: unknown[]; postData?: { mimeType?: string; text?: string } };
  response: { status: number; headers?: Header[]; cookies?: unknown[]; content: { mimeType?: string; encoding?: string; text?: string; size?: number } };
};
export type HarArchive = { log: { version: '1.2'; pages?: { id: string }[]; entries: HarEntry[] } };
export type RequestClass = 'candidate_json_api' | 'static_asset' | 'telemetry_or_third_party' | 'unsupported_non_json';
export type ClassifiedRequest = { index: number; page: number | null; method: string; classification: RequestClass; reason: string; included: boolean };
export type Position = ['path', number] | ['query', number] | ['body', ...Path];
export type CandidateBinding = { targetEntry: number; position: Position; sourceEntry: number; sourcePath: Path; selectIndex?: number };
export type Schema = { type?: 'null' | 'boolean' | 'number' | 'string' | 'array' | 'object'; anyOf?: Schema[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; additionalProperties?: false; $schema?: string };
export type OutputSelection = { path: Path; transform?: 'length' };
export type Selection = {
  id?: string; toolName?: string; targetEntry?: number; pairedTargetEntry?: number; outputs: Record<string, OutputSelection>;
  inputs?: { name: string; entry: number; position: Position }[];
  selections?: (CandidateBinding & { sortRule?: string })[];
  readonlyPostEntries?: number[]; reviewConstants?: boolean; minSpacingMs?: number;
};
export type Binding = { kind: 'input'; name: string } | { kind: 'step'; step: number; path: Path; selectIndex?: number; sortRule?: string };
export type Template = ['value', Json] | ['bind', Binding] | ['array', Template[]] | ['object', [string, Template][]];
export type Step = { origin: string; method: 'GET' | 'POST'; path: Template[]; query: [string, Template][]; body?: Template };
export type WorkflowSpec = {
  version: 1; id: string; toolName: string; steps: Step[]; inputs: string[];
  outputs: Record<string, OutputSelection>; outputSchema: Schema; minSpacingMs: number; workflowDigest: string;
};
export type CompileRefusal = { code: 'AUTH_REQUIRED' | 'MISSING_BODIES' | 'NO_MATCHING_OUTPUT' | 'AMBIGUOUS_BINDING' | 'UNSUPPORTED_MUTATION' | 'REVIEW_REQUIRED' | 'INVALID_CAPTURE'; message: string; candidates?: CandidateBinding[] };
export type CompileDiagnostics = { requests: ClassifiedRequest[]; pairedRequests?: ClassifiedRequest[] };
export type CompileResult = { ok: true; spec: WorkflowSpec; diagnostics: CompileDiagnostics } | { ok: false; refusal: CompileRefusal; diagnostics: CompileDiagnostics };
export type DriftCode = 'MISSING_REQUIRED_FIELD' | 'TYPE_MISMATCH' | 'NULL_NOT_ALLOWED' | 'EMPTY_MATCH' | 'VALUE_MISMATCH' | 'ADDED_OPTIONAL_FIELD';
export type DriftReport = { ok: boolean; breaking: { code: DriftCode; path: Path }[]; additive: { code: 'ADDED_OPTIONAL_FIELD'; path: Path }[]; parity: 'not_checked' | 'matched' | 'mismatch' };
export type StepResult = { step: number; elapsedMs: number; decodedBytes: number; status?: number };
export type WorkflowRunResult = { ok: true; steps: StepResult[]; output: Record<string, Json>; contract: DriftReport } | { ok: false; steps: StepResult[]; error: string; contract?: DriftReport };
