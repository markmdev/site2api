import { exportSources } from './export-sources.js';
import { zipFiles } from './zip.js';
import { identifier } from './redactor.js';
import type { Schema, WorkflowSpec } from './types.js';

const json = (value: unknown) => JSON.stringify(value,null,2)+'\n';
function tsType(s: Schema): string {
  if (s.anyOf) return s.anyOf.map(tsType).join(' | ');
  switch(s.type) {
    case 'array': return `Array<${tsType(s.items ?? {})}>`;
    case 'object': return `{ ${Object.entries(s.properties ?? {}).map(([k,v])=>`${JSON.stringify(k)}${s.required?.includes(k) ? '' : '?'}: ${tsType(v)}`).join('; ')} }`;
    default: return s.type ?? 'unknown';
  }
}
export function generateOpenApi(spec: WorkflowSpec) {
  const input={type:'object',additionalProperties:false,required:spec.inputs,properties:Object.fromEntries(spec.inputs.map(name=>[name,{type:'string',minLength:1,maxLength:80,pattern:'^[\\x20-\\x7e]{1,80}$(?![\\s\\S])'}]))};
  const reply=(description:string,schema:object)=>({description,content:{'application/json':{schema}}});
  const fault={type:'object',required:['ok','error'],properties:{ok:{const:false},error:{type:'string'},contract:{type:'object'}}};
  return {openapi:'3.1.0',info:{title:spec.id,version:'1.0.0'},servers:[{url:'http://127.0.0.1:8787'}],paths:{
    '/run':{post:{operationId:spec.toolName,requestBody:{required:true,content:{'application/json':{schema:input}}},responses:{'200':reply('Selected output fields',spec.outputSchema),'400':reply('Invalid input',fault),'415':reply('Expected JSON',fault),'502':reply('Upstream or contract failure',fault)}}},
    '/health':{get:{operationId:'get_health',responses:{'200':reply('Workflow ready',{type:'object',required:['ok','workflowDigest'],properties:{ok:{const:true},workflowDigest:{type:'string',pattern:'^[a-f0-9]{64}$'}}})}}},
    '/openapi.json':{get:{operationId:'get_openapi',responses:{'200':reply('OpenAPI document',{type:'object'})}}},
  }};
}
export function generateFiles(spec: WorkflowSpec): Record<string,string> {
  if (!identifier(spec.id) || !identifier(spec.toolName) || !/^[a-f0-9]{64}$/.test(spec.workflowDigest)) throw new Error('Expected a compiled WorkflowSpec');
  const example=JSON.stringify(Object.fromEntries(spec.inputs.map(name=>[name,'example'])));
  const config=json({mcpServers:{[spec.id]:{command:'node',args:['/absolute/path/to/project/node_modules/tsx/dist/cli.mjs','/absolute/path/to/project/src/mcp.ts']}}});
  return {...exportSources,
    'workflow.spec.json':json(spec),
    'openapi.json':json(generateOpenApi(spec)),
    'src/client.ts':`import raw from '../workflow.spec.json' with { type: 'json' };\nimport { executeWorkflow } from './executor.js';\nimport { checkDrift } from './drift.js';\nimport { decodeWorkflowSpec, isJson } from './workflow-spec.js';\n\nexport const spec = decodeWorkflowSpec(raw);\nexport interface WorkflowInput { ${spec.inputs.map(k=>`${JSON.stringify(k)}: string`).join('; ')} }\nexport interface WorkflowOutput ${tsType(spec.outputSchema)}\nfunction isOutput(value: unknown): value is WorkflowOutput {\n  return isJson(value) && checkDrift(value,spec.outputSchema).ok;\n}\nexport async function runWorkflow(input: WorkflowInput): Promise<WorkflowOutput> {\n  const result = await executeWorkflow(spec,input);\n  if (!result.ok) throw new Error(result.error);\n  if (!isOutput(result.output)) throw new Error('DRIFT');\n  return result.output;\n}\n`,
    'README.md':`# ${spec.id}\n\nA read-only compiled workflow. Digest: \`${spec.workflowDigest}\`. Review the exact destinations and constants in \`workflow.spec.json\` before running. The tests use a local mock, not the public upstream. No captured response samples or credentials are included.\n\n## Setup\n\nRequires Node.js 22 or later.\n\n\`\`\`sh\nnpm ci\nnpm run typecheck\nnpm test\nnpm run start:rest\ncurl --json '${example}' http://127.0.0.1:8787/run\n\`\`\`\n\nGET \`/openapi.json\` for the contract, or call \`runWorkflow(input)\` from \`src/client.ts\`.\n\n## MCP\n\nRun \`npm run --silent start:mcp\` for stdio. For Claude Desktop add this to its configuration, replacing both absolute paths:\n\n\`\`\`json\n${config}\`\`\`\n\nFor Codex use \`codex mcp add ${spec.id} -- node /absolute/path/to/project/node_modules/tsx/dist/cli.mjs /absolute/path/to/project/src/mcp.ts\`. The tool is \`${spec.toolName}\`.\n`,
  };
}
export const generateZip = (spec: WorkflowSpec) => zipFiles(generateFiles(spec));
