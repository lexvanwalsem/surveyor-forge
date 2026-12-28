// Transparent Blueprint IR produced by @surveyor-forge/core.
// Every inferred decision carries a Trace explaining confidence, reasoning, and evidence.

export type ConfidenceLevel = 'high' | 'medium' | 'heuristic';

export interface Trace {
  confidence: number;
  level: ConfidenceLevel;
  reason: string;
  evidence: string[];
}

export type ProtocolKind = 'rest' | 'jsonrpc' | 'odoo-rpc' | 'graphql' | 'form';

export interface SchemaNode {
  types: string[];
  nullable: boolean;
  required: boolean;
  presence: number;
  count: number;
  examples: string[];
  truncated?: boolean;
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  trace: Trace;
}

export interface PathParamSpec {
  name: string;
  originalSegment: string;
  segmentIndex: number;
  type: 'string' | 'number';
  examples: string[];
  trace: Trace;
}

export interface QueryParamSpec {
  name: string;
  type: 'string' | 'number' | 'boolean';
  required: boolean;
  count: number;
  examples: string[];
  trace: Trace;
}

export interface HeaderSpec {
  name: string;
  direction: 'request' | 'response';
  required: boolean;
  isConstant: boolean;
  isAuthRelated: boolean;
  exampleValues: string[];
  trace: Trace;
}

export interface PaginationSpec {
  strategy: 'page' | 'offset' | 'cursor' | 'link';
  pageParam?: string;
  pageSizeParam?: string;
  offsetParam?: string;
  limitParam?: string;
  cursorParam?: string;
  nextCursorPath?: string;
  totalHeader?: string;
  totalPath?: string;
  itemsPath: string;
  trace: Trace;
}

export interface RateLimitSpec {
  limitHeader?: string;
  remainingHeader?: string;
  resetHeader?: string;
  retryAfterHeader?: string;
  observedLimit?: number;
  trace: Trace;
}

export interface EndpointSpec {
  id: string;
  key: string;
  method: string;
  host: string;
  protocol: ProtocolKind;
  originalPath: string;
  path: string;
  resource: string;
  action: string;
  rpc?: string;
  odooModel?: string;
  odooMethod?: string;
  graphqlOperation?: string;
  graphqlQuery?: string;
  graphqlSubOperations?: string[];
  description: string;
  count: number;
  statuses: Record<string, number>;
  avgTimeMs: number;
  maxTimeMs: number;
  pathParams: PathParamSpec[];
  queryParams: QueryParamSpec[];
  headers: HeaderSpec[];
  requestMime?: string;
  responseMime?: string;
  requestSchema?: SchemaNode;
  responseSchema?: SchemaNode;
  pagination?: PaginationSpec;
  rateLimit?: RateLimitSpec;
  isAuthEndpoint: boolean;
  authRole?: 'login' | 'otp' | 'refresh' | 'logout';
  sampleRequest?: unknown;
  sampleResponse?: unknown;
  trace: Trace;
}

export type AuthStrategy =
  | 'none'
  | 'bearer-static'
  | 'api-key-header'
  | 'cookie-session'
  | 'cookie-csrf'
  | 'login-token-exchange'
  | 'login-cookie-session'
  | 'otp-2step'
  | 'oauth2-token'
  | 'mixed';

export interface AuthInputSpec {
  name: string;
  envVar: string;
  secret: boolean;
  required: boolean;
  description: string;
  target: 'body' | 'header' | 'query';
  location: string;
  stepIndex?: number;
}

export interface AuthExtractor {
  source: 'json-path' | 'set-cookie' | 'header' | 'html-input' | 'html-meta';
  from: string;
  target: 'bearer-token' | 'refresh-token' | 'cookie-jar' | 'csrf-header' | 'header' | 'form-field';
  targetName?: string;
}

export interface AuthStepSpec {
  name: string;
  role: 'csrf' | 'login' | 'otp' | 'token-page' | 'refresh';
  endpointKey: string;
  method: string;
  host: string;
  path: string;
  contentType: string;
  redirect?: 'follow' | 'manual';
  inputBindings: Array<{
    inputName: string;
    target: 'body' | 'header' | 'query';
    location: string;
  }>;
  staticBody?: Record<string, unknown>;
  extractors: AuthExtractor[];
  trace: Trace;
}

export interface AuthRefreshSpec {
  strategy: 're-run-login' | 'refresh-endpoint' | 'manual' | 'none';
  endpointKey?: string;
  description: string;
}

export interface HostAuthRecipe {
  host: string;
  strategy: AuthStrategy;
  schemes: string[];
  cookiesSent: string[];
  cookiesSet: string[];
  tokenHeaders: string[];
  csrfCookie?: string;
  csrfHeader?: string;
  requiredInputs: AuthInputSpec[];
  steps: AuthStepSpec[];
  refresh: AuthRefreshSpec;
  gaps: string[];
  hasLocalSession: boolean;
  trace: Trace;
}

export interface AuthRecipe {
  primaryHost: string;
  strategy: AuthStrategy;
  requiredInputs: AuthInputSpec[];
  hosts: HostAuthRecipe[];
  gaps: string[];
  trace: Trace;
}

export interface HostProfile {
  host: string;
  baseUrl: string;
  endpointCount: number;
  protocols: ProtocolKind[];
  stack: string[];
  constantHeaders: Record<string, string>;
}

export interface DataBinding {
  fromCallIndex: number;
  fromEndpointKey: string;
  fromPath: string;
  toTarget: 'path' | 'query' | 'body' | 'header';
  toLocation: string;
  example: string;
  count: number;
  trace: Trace;
}

export interface FlowCallSpec {
  index: number;
  endpointKey: string;
  endpointId: string;
  resource: string;
  action: string;
  method: string;
  path: string;
  bindings: DataBinding[];
}

export interface FlowInputSpec {
  name: string;
  type: 'string' | 'number';
  description: string;
  callIndex: number;
  target: 'path' | 'query' | 'body';
  location: string;
}

export interface FlowSpec {
  id: string;
  name: string;
  label: string;
  source: 'manual' | 'detected';
  calls: FlowCallSpec[];
  inputs: FlowInputSpec[];
  outputs: Array<{ name: string; callIndex: number; path: string }>;
  trace: Trace;
}

export interface BackgroundCallSpec {
  endpointKey: string;
  intervalMs: number;
  count: number;
}

export interface BlueprintWarning {
  severity: 'info' | 'warn';
  code: string;
  message: string;
  endpointKey?: string;
}

export interface BlueprintOverrides {
  serviceName?: string;
  baseUrls?: Record<string, string>;
  ignoreEndpoints?: string[];
  endpoints?: Record<string, {
    resource?: string;
    action?: string;
    description?: string;
    pathParams?: Record<string, { name?: string; type?: 'string' | 'number' }>;
  }>;
  auth?: {
    strategy?: AuthStrategy;
    csrfCookie?: string;
    csrfHeader?: string;
    requiredInputs?: AuthInputSpec[];
    steps?: AuthStepSpec[];
  };
}

export interface Blueprint {
  blueprintVersion: 1;
  serviceName: string;
  generatedAt: string;
  source: {
    adapter: string;
    schemaVersion: number;
    surveyorVersion?: string;
    started?: string;
    totalCalls: number;
    totalEndpoints: number;
    filteredStaticEndpoints?: number;
  };
  hosts: HostProfile[];
  auth: AuthRecipe;
  endpoints: EndpointSpec[];
  flows: FlowSpec[];
  backgroundCalls: BackgroundCallSpec[];
  warnings: BlueprintWarning[];
  localSession?: Record<string, {
    authorization?: string;
    cookies?: Record<string, string>;
    tokenHeaders?: Record<string, string>;
    setCookies?: Record<string, string>;
    updatedAt?: string;
  }>;
}
