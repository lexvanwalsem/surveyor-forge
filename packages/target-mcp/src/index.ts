import {
  renderAuthMarkdown,
  renderBlueprintMarkdown,
  toScreamingSnake,
  toWords,
  type Blueprint,
  type EndpointSpec,
  type FlowSpec,
  type GeneratedFile,
  type GeneratorTarget,
  type SchemaNode,
  type TargetOptions,
} from '@surveyor-forge/core';
import { buildStandaloneRuntime } from './standalone-runtime.js';

function toSnake(input: string): string {
  return toWords(input).join('_') || 'tool';
}

function schemaNodeToJsonSchema(node: SchemaNode | undefined): Record<string, unknown> {
  if (!node) return {};
  const types = [...node.types];
  if (node.nullable && !types.includes('null')) types.push('null');

  const out: Record<string, unknown> = {};
  if (types.length === 1) out.type = types[0];
  else if (types.length > 1) out.type = types;

  if (node.examples.length > 0 && !types.includes('object') && !types.includes('array')) {
    out.description = `Example: ${node.examples[0]}`;
  }

  if (types.includes('object') && node.properties) {
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [k, child] of Object.entries(node.properties)) {
      properties[k] = schemaNodeToJsonSchema(child);
      if (child.required) required.push(k);
    }
    out.properties = properties;
    if (required.length > 0) out.required = required;
  }
  if (types.includes('array') && node.items) {
    out.items = schemaNodeToJsonSchema(node.items);
  }
  return out;
}

function buildEndpointInputSchema(ep: EndpointSpec): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  if (ep.pathParams.length > 0) {
    const ppProps: Record<string, unknown> = {};
    const ppReq: string[] = [];
    for (const p of ep.pathParams) {
      ppProps[p.name] = { type: p.type, description: p.trace.reason };
      ppReq.push(p.name);
    }
    properties.pathParams = { type: 'object', properties: ppProps, required: ppReq };
    required.push('pathParams');
  }
  if (ep.queryParams.length > 0) {
    const qProps: Record<string, unknown> = {};
    const qReq: string[] = [];
    for (const q of ep.queryParams) {
      qProps[q.name] = { type: q.type, description: q.trace.reason };
      if (q.required) qReq.push(q.name);
    }
    properties.query = { type: 'object', properties: qProps, ...(qReq.length ? { required: qReq } : {}) };
  }
  if (ep.requestSchema) {
    properties.body = schemaNodeToJsonSchema(ep.requestSchema);
  }

  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

function buildFlowInputSchema(flow: FlowSpec): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const inp of flow.inputs) {
    properties[inp.name] = { type: inp.type, description: inp.description };
    required.push(inp.name);
  }
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

function isMutatingMethod(method: string, ep?: EndpointSpec): boolean {
  if (ep?.protocol === 'graphql') {
    return /^\s*mutation\b/i.test(ep.graphqlQuery ?? '');
  }
  if (ep?.protocol === 'odoo-rpc') {
    return !/^(search|read|search_read|search_count|fields_get|name_get|name_search)$/i.test(ep.odooMethod ?? '');
  }
  return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}

function generateToolsFile(blueprint: Blueprint, options: TargetOptions): string {
  const runtimeImport = options.standalone ? './runtime.js' : (options.runtimeImport ?? '@surveyor-forge/runtime');
  const serviceSnake = toSnake(blueprint.serviceName);
  const epByKey = new Map(blueprint.endpoints.map((ep) => [ep.key, ep]));

  const tools = [
    ...blueprint.endpoints
      .filter((ep) => !ep.isAuthEndpoint)
      .map((ep) => ({
        name: `${serviceSnake}_${toSnake(ep.resource)}_${toSnake(ep.action)}`,
        description: `${ep.description} (${ep.method} ${ep.path}) [${ep.trace.level} ${Math.round(ep.trace.confidence * 100)}%]`,
        inputSchema: buildEndpointInputSchema(ep),
        mutating: isMutatingMethod(ep.method, ep),
        kind: 'endpoint' as const,
        spec: {
          protocol: ep.protocol,
          method: ep.method,
          path: ep.path,
          rpcMethod: ep.rpc,
          odooModel: ep.odooModel,
          odooMethod: ep.odooMethod,
          graphqlQuery: ep.graphqlQuery,
          graphqlOperation: ep.graphqlOperation,
        },
      })),
    ...blueprint.flows.map((flow) => ({
      name: `${serviceSnake}_flow_${toSnake(flow.name)}`,
      description: `Flow: ${flow.label} (${flow.calls.map((c) => `${c.method} ${c.path}`).join(' -> ')}) [${flow.trace.level} ${Math.round(flow.trace.confidence * 100)}%]`,
      inputSchema: buildFlowInputSchema(flow),
      mutating: flow.calls.some((c) => isMutatingMethod(c.method, epByKey.get(c.endpointKey))),
      kind: 'flow' as const,
      flowCalls: flow.calls.map((c) => {
        const ep = epByKey.get(c.endpointKey)!;
        return {
          index: c.index,
          protocol: ep.protocol,
          method: ep.method,
          path: ep.path,
          pathParams: ep.pathParams.map((p) => p.name),
          rpcMethod: ep.rpc,
          odooModel: ep.odooModel,
          odooMethod: ep.odooMethod,
          graphqlQuery: ep.graphqlQuery,
          graphqlOperation: ep.graphqlOperation,
          bindings: c.bindings.map((b) => ({
            fromCallIndex: b.fromCallIndex,
            fromPath: b.fromPath.replace(/\[\]/g, '[0]'),
            toTarget: b.toTarget,
            toLocation: b.toLocation,
          })),
        };
      }),
    })),
  ];

  return [
    `// Generated MCP tool definitions and dispatcher for "${blueprint.serviceName}".`,
    '// Do not edit manually.',
    '',
    `import { readJsonPath, type ServiceClient } from '${runtimeImport}';`,
    '',
    'export interface McpToolDefinition {',
    '  name: string;',
    '  description: string;',
    '  inputSchema: Record<string, unknown>;',
    '  mutating: boolean;',
    '}',
    '',
    'interface FlowCallPlan {',
    '  index: number;',
    '  protocol: "rest" | "jsonrpc" | "odoo-rpc" | "graphql" | "form";',
    '  method: string;',
    '  path: string;',
    '  pathParams: string[];',
    '  rpcMethod?: string;',
    '  odooModel?: string;',
    '  odooMethod?: string;',
    '  graphqlQuery?: string;',
    '  graphqlOperation?: string;',
    '  bindings: Array<{ fromCallIndex: number; fromPath: string; toTarget: "path" | "query" | "body" | "header"; toLocation: string }>;',
    '}',
    '',
    'interface InternalTool {',
    '  name: string;',
    '  description: string;',
    '  inputSchema: Record<string, unknown>;',
    '  mutating: boolean;',
    '  kind: "endpoint" | "flow";',
    '  spec?: {',
    '    protocol: "rest" | "jsonrpc" | "odoo-rpc" | "graphql" | "form";',
    '    method: string;',
    '    path: string;',
    '    rpcMethod?: string;',
    '    odooModel?: string;',
    '    odooMethod?: string;',
    '    graphqlQuery?: string;',
    '    graphqlOperation?: string;',
    '  };',
    '  flowCalls?: FlowCallPlan[];',
    '}',
    '',
    `const INTERNAL_TOOLS: InternalTool[] = ${JSON.stringify(tools, null, 2)};`,
    '',
    'export const MCP_TOOLS: McpToolDefinition[] = INTERNAL_TOOLS.map(({ name, description, inputSchema, mutating }) => ({',
    '  name,',
    '  description,',
    '  inputSchema,',
    '  mutating,',
    '}));',
    '',
    'export interface McpToolResult {',
    '  content: Array<{ type: "text"; text: string }>;',
    '  isError?: boolean;',
    '}',
    '',
    'export function createToolDispatcher(client: ServiceClient, options: { allowMutations?: boolean } = {}) {',
    '  const allowMutations = Boolean(options.allowMutations);',
    '',
    '  return async function callTool(name: string, args: Record<string, unknown> = {}): Promise<McpToolResult> {',
    '    const tool = INTERNAL_TOOLS.find((t) => t.name === name);',
    '    if (!tool) {',
    '      return { isError: true, content: [{ type: "text", text: `Unknown tool: ${name}` }] };',
    '    }',
    '    if (tool.mutating && !allowMutations) {',
    '      return {',
    '        isError: true,',
    '        content: [{ type: "text", text: `Tool "${name}" is mutating and disabled by default. Set allowMutations=true or SURVEYOR_FORGE_ALLOW_MUTATIONS=true to enable.` }],',
    '      };',
    '    }',
    '',
    '    try {',
    '      if (tool.kind === "endpoint" && tool.spec) {',
    '        const data = await client.request({',
    '          ...tool.spec,',
    '          pathParams: args.pathParams as Record<string, string | number | undefined> | undefined,',
    '          query: args.query as Record<string, string | number | boolean | undefined> | undefined,',
    '          body: args.body,',
    '        });',
    '        return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };',
    '      }',
    '',
    '      const results: unknown[] = [];',
    '      for (const step of tool.flowCalls ?? []) {',
    '        const pathParams: Record<string, string | number | undefined> = {};',
    '        const query: Record<string, string | number | boolean | undefined> = {};',
    '        for (const pName of step.pathParams) {',
    '          const binding = step.bindings.find((b) => b.toTarget === "path" && b.toLocation === pName);',
    '          if (binding) {',
    '            pathParams[pName] = readJsonPath(results[binding.fromCallIndex], binding.fromPath) as string | number;',
    '          } else if (args[pName] !== undefined) {',
    '            pathParams[pName] = args[pName] as string | number;',
    '          }',
    '        }',
    '        for (const b of step.bindings.filter((x) => x.toTarget === "query")) {',
    '          query[b.toLocation] = readJsonPath(results[b.fromCallIndex], b.fromPath) as string | number | boolean;',
    '        }',
    '        results[step.index] = await client.request({',
    '          protocol: step.protocol,',
    '          method: step.method,',
    '          path: step.path,',
    '          pathParams,',
    '          query,',
    '          rpcMethod: step.rpcMethod,',
    '          odooModel: step.odooModel,',
    '          odooMethod: step.odooMethod,',
    '          graphqlQuery: step.graphqlQuery,',
    '          graphqlOperation: step.graphqlOperation,',
    '        });',
    '      }',
    '      return { content: [{ type: "text", text: JSON.stringify(results[results.length - 1] ?? null, null, 2) }] };',
    '    } catch (err) {',
    '      const message = err instanceof Error ? err.message : String(err);',
    '      return { isError: true, content: [{ type: "text", text: message }] };',
    '    }',
    '  };',
    '}',
    '',
  ].join('\n');
}

function hasExecutableLoginFlow(auth: Blueprint['auth']['hosts'][number] | undefined): boolean {
  if (!auth) return false;
  return (
    auth.steps.some((s) => s.role === 'login' || s.role === 'otp') &&
    auth.steps.some((s) => s.extractors.length > 0)
  );
}

function generateServerFile(blueprint: Blueprint, options: TargetOptions): string {
  const runtimeImport = options.standalone ? './runtime.js' : (options.runtimeImport ?? '@surveyor-forge/runtime');
  const envPrefix = toScreamingSnake(blueprint.serviceName);
  const primaryHost = blueprint.hosts.find((h) => h.host === blueprint.auth.primaryHost) ?? blueprint.hosts[0];
  const primaryBaseUrl = primaryHost?.baseUrl ?? 'https://localhost';
  const primaryAuth = blueprint.auth.hosts.find((h) => h.host === blueprint.auth.primaryHost) ?? blueprint.auth.hosts[0];
  const constantHeaders = primaryHost?.constantHeaders ?? {};
  const executableLogin = hasExecutableLoginFlow(primaryAuth);

  const runtimeRecipe = primaryAuth
    ? {
        strategy: primaryAuth.strategy,
        csrfCookie: primaryAuth.csrfCookie,
        csrfHeader: primaryAuth.csrfHeader,
        steps: primaryAuth.steps.map((s) => ({
          name: s.name,
          role: s.role,
          method: s.method,
          host: s.host,
          path: s.path,
          contentType: s.contentType,
          ...(s.redirect ? { redirect: s.redirect } : {}),
          inputBindings: s.inputBindings,
          staticBody: s.staticBody,
          extractors: s.extractors,
        })),
      }
    : { strategy: 'none', steps: [] };

  const credEntries = primaryAuth?.requiredInputs
    .map((i) => `      ${JSON.stringify(i.name)}: env[${JSON.stringify(i.envVar)}],`)
    .join('\n') ?? '';

  let authInitBlock: string;
  if (executableLogin && primaryAuth) {
    const hasOtpStep = primaryAuth.steps.some((s) => s.role === 'otp');
    const totpEnvVar = primaryAuth.requiredInputs.find((i) => i.name === 'totpSecret')?.envVar ?? `${envPrefix}_TOTP_SECRET`;
    authInitBlock = [
      '  return loginFlowAuth({',
      '    recipe: AUTH_RECIPE,',
      '    transport,',
      ...(hasOtpStep ? [`    totpSecret: env[${JSON.stringify(totpEnvVar)}],`] : []),
      '    credentials: {',
      credEntries,
      '    },',
      '  });',
    ].join('\n');
  } else if (blueprint.auth.strategy === 'bearer-static' || blueprint.auth.strategy === 'mixed') {
    const tokenEnv = blueprint.auth.requiredInputs.find((i) => i.name === 'bearerToken')?.envVar ?? blueprint.auth.requiredInputs[0]?.envVar ?? `${envPrefix}_BEARER_TOKEN`;
    authInitBlock = `  return bearerAuth({ token: env[${JSON.stringify(tokenEnv)}] ?? '' });`;
  } else if (blueprint.auth.strategy === 'api-key-header') {
    const inp = blueprint.auth.requiredInputs[0];
    authInitBlock = `  return apiKeyAuth({ name: ${JSON.stringify(inp?.location ?? 'x-api-key')}, value: env[${JSON.stringify(inp?.envVar ?? `${envPrefix}_API_KEY`)}] ?? '', in: 'header' });`;
  } else if (blueprint.auth.strategy === 'cookie-session' || blueprint.auth.strategy === 'cookie-csrf') {
    const cookieEnv = blueprint.auth.requiredInputs[0]?.envVar ?? `${envPrefix}_COOKIE`;
    authInitBlock = `  return cookieSessionAuth({ cookies: env[${JSON.stringify(cookieEnv)}] ?? '', csrfCookie: AUTH_RECIPE.csrfCookie, csrfHeader: AUTH_RECIPE.csrfHeader });`;
  } else {
    authInitBlock = '  return noAuth();';
  }

  return [
    `// Generated stdio MCP server for "${blueprint.serviceName}".`,
    '// Implements JSON-RPC 2.0 MCP protocol (2024-11-05) with zero external dependencies.',
    '',
    `import { createInterface } from 'node:readline';`,
    `import {`,
    `  FetchTransport,`,
    `  ServiceClient,`,
    `  apiKeyAuth,`,
    `  bearerAuth,`,
    `  cookieSessionAuth,`,
    `  loginFlowAuth,`,
    `  noAuth,`,
    `  type AuthAdapter,`,
    `  type RuntimeAuthRecipe,`,
    `  type TransportAdapter,`,
    `} from '${runtimeImport}';`,
    `import { MCP_TOOLS, createToolDispatcher } from './tools.js';`,
    '',
    `export const DEFAULT_BASE_URL = ${JSON.stringify(primaryBaseUrl)};`,
    `export const DEFAULT_HEADERS: Record<string, string> = ${JSON.stringify(constantHeaders, null, 2)};`,
    `export const AUTH_RECIPE: RuntimeAuthRecipe = ${JSON.stringify(runtimeRecipe, null, 2)};`,
    '',
    'export interface McpServerOptions {',
    '  baseUrl?: string;',
    '  headers?: Record<string, string>;',
    '  env?: Record<string, string | undefined>;',
    '  auth?: AuthAdapter;',
    '  transport?: TransportAdapter;',
    '  allowMutations?: boolean;',
    '  fetchImpl?: typeof fetch;',
    '}',
    '',
    'export interface JsonRpcRequest {',
    '  jsonrpc: "2.0";',
    '  id?: string | number | null;',
    '  method: string;',
    '  params?: Record<string, unknown>;',
    '}',
    '',
    'export interface JsonRpcResponse {',
    '  jsonrpc: "2.0";',
    '  id: string | number | null;',
    '  result?: unknown;',
    '  error?: { code: number; message: string; data?: unknown };',
    '}',
    '',
    'export function createAuthFromEnv(',
    '  env: Record<string, string | undefined>,',
    '  transport: TransportAdapter,',
    '): AuthAdapter {',
    authInitBlock,
    '}',
    '',
    'export function createMcpHandler(options: McpServerOptions = {}) {',
    '  const env = options.env ?? (typeof process !== "undefined" ? process.env : {});',
    `  const baseUrl = options.baseUrl ?? env[${JSON.stringify(`${envPrefix}_BASE_URL`)}] ?? DEFAULT_BASE_URL;`,
    '  const allowMutations = options.allowMutations ?? env.SURVEYOR_FORGE_ALLOW_MUTATIONS === "true";',
    '  const transport = options.transport ?? new FetchTransport({',
    '    baseUrl,',
    '    defaultHeaders: { ...DEFAULT_HEADERS, ...(options.headers ?? {}) },',
    '    fetchImpl: options.fetchImpl,',
    '  });',
    '  const auth = options.auth ?? createAuthFromEnv(env, transport);',
    '  const client = new ServiceClient({ transport, auth });',
    '  const callTool = createToolDispatcher(client, { allowMutations });',
    '',
    '  return async function handleMessage(msg: JsonRpcRequest): Promise<JsonRpcResponse | null> {',
    '    const id = msg.id ?? null;',
    '    if (msg.method === "notifications/initialized" || msg.id === undefined) {',
    '      return null;',
    '    }',
    '    if (msg.method === "initialize") {',
    '      return {',
    '        jsonrpc: "2.0",',
    '        id,',
    '        result: {',
    '          protocolVersion: "2024-11-05",',
    '          capabilities: { tools: {} },',
    `          serverInfo: { name: ${JSON.stringify(`surveyor-forge-${toSnake(blueprint.serviceName)}`)}, version: "0.1.0" },`,
    '        },',
    '      };',
    '    }',
    '    if (msg.method === "ping") {',
    '      return { jsonrpc: "2.0", id, result: {} };',
    '    }',
    '    if (msg.method === "tools/list") {',
    '      return {',
    '        jsonrpc: "2.0",',
    '        id,',
    '        result: {',
    '          tools: MCP_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),',
    '        },',
    '      };',
    '    }',
    '    if (msg.method === "tools/call") {',
    '      const params = msg.params ?? {};',
    '      const name = typeof params.name === "string" ? params.name : "";',
    '      const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<string, unknown>;',
    '      const result = await callTool(name, args);',
    '      return { jsonrpc: "2.0", id, result };',
    '    }',
    '    return {',
    '      jsonrpc: "2.0",',
    '      id,',
    '      error: { code: -32601, message: `Method not found: ${msg.method}` },',
    '    };',
    '  };',
    '}',
    '',
    'export function startStdioServer(options: McpServerOptions = {}): void {',
    '  const handle = createMcpHandler(options);',
    '  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });',
    '  rl.on("line", (line) => {',
    '    const trimmed = line.trim();',
    '    if (!trimmed) return;',
    '    void (async () => {',
    '      try {',
    '        const msg = JSON.parse(trimmed) as JsonRpcRequest;',
    '        const res = await handle(msg);',
    '        if (res) process.stdout.write(`${JSON.stringify(res)}\\n`);',
    '      } catch (err) {',
    '        const errorRes: JsonRpcResponse = {',
    '          jsonrpc: "2.0",',
    '          id: null,',
    '          error: { code: -32700, message: err instanceof Error ? err.message : "Parse error" },',
    '        };',
    '        process.stdout.write(`${JSON.stringify(errorRes)}\\n`);',
    '      }',
    '    })();',
    '  });',
    '}',
    '',
  ].join('\n');
}

function generateMcpConfigExample(blueprint: Blueprint): string {
  const serverKey = toSnake(blueprint.serviceName);
  const envPrefix = toScreamingSnake(blueprint.serviceName);
  const env: Record<string, string> = {
    [`${envPrefix}_BASE_URL`]: blueprint.hosts[0]?.baseUrl ?? 'https://localhost',
    SURVEYOR_FORGE_ALLOW_MUTATIONS: 'false',
  };
  for (const inp of blueprint.auth.requiredInputs) {
    env[inp.envVar] = '';
  }
  return `${JSON.stringify({
    mcpServers: {
      [serverKey]: {
        command: 'node',
        args: ['./dist/index.js'],
        env,
      },
    },
  }, null, 2)}\n`;
}

export class McpTarget implements GeneratorTarget {
  readonly name = 'mcp';
  readonly description = 'Generate a zero-dependency stdio MCP (Model Context Protocol) server for AI agents.';

  generate(blueprint: Blueprint, options: TargetOptions = {}): GeneratedFile[] {
    const files: GeneratedFile[] = [];
    if (options.standalone) {
      files.push({
        path: 'generated/runtime.ts',
        content: buildStandaloneRuntime(),
        overwrite: true,
      });
    }
    const envPrefix = toScreamingSnake(blueprint.serviceName);
    const envLines = [
      `# Environment variables for "${blueprint.serviceName}" MCP server`,
      `${envPrefix}_BASE_URL=${blueprint.hosts[0]?.baseUrl ?? ''}`,
      'SURVEYOR_FORGE_ALLOW_MUTATIONS=false',
      ...blueprint.auth.requiredInputs.map((i) => `${i.envVar}=`),
      '',
    ];

    files.push(
      { path: 'generated/tools.ts', content: generateToolsFile(blueprint, options), overwrite: true },
      { path: 'generated/server.ts', content: generateServerFile(blueprint, options), overwrite: true },
      {
        path: 'index.ts',
        content: [
          `// Entry point for "${blueprint.serviceName}" MCP server.`,
          `export * from './generated/tools.js';`,
          `export * from './generated/server.js';`,
          `import { startStdioServer } from './generated/server.js';`,
          `import { fileURLToPath } from 'node:url';`,
          `if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {`,
          `  startStdioServer();`,
          `}`,
          '',
        ].join('\n'),
        overwrite: false,
      },
      {
        path: 'package.json',
        content: `${JSON.stringify({ name: `${toSnake(blueprint.serviceName)}-mcp`, version: '0.1.0', type: 'module', scripts: { build: 'tsc' } }, null, 2)}\n`,
        overwrite: false,
      },
      {
        path: 'tsconfig.json',
        content: `${JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            outDir: 'dist',
            rootDir: '.',
            strict: true,
            skipLibCheck: true,
          },
          include: ['index.ts', 'generated/**/*.ts'],
        }, null, 2)}\n`,
        overwrite: false,
      },
      { path: 'mcp-config.example.json', content: generateMcpConfigExample(blueprint), overwrite: false },
      { path: 'AUTH.md', content: renderAuthMarkdown(blueprint), overwrite: true },
      { path: 'BLUEPRINT.md', content: renderBlueprintMarkdown(blueprint), overwrite: true },
      { path: '.env.example', content: envLines.join('\n'), overwrite: false },
    );
    return files;
  }
}
