import { existsSync, readFileSync } from 'node:fs';
import type { Blueprint, EndpointSpec, SchemaNode } from '@surveyor-forge/core';
import {
  FetchTransport,
  ServiceClient,
  apiKeyAuth,
  bearerAuth,
  browserSessionAuth,
  cookieSessionAuth,
  loginFlowAuth,
  noAuth,
  type AuthAdapter,
} from '@surveyor-forge/runtime';

export interface VerifyOptions {
  baseUrl?: string;
  env?: Record<string, string | undefined>;
  envFile?: string;
  useLocalSession?: boolean;
  allowMutations?: boolean;
  endpointFilter?: string;
  fetchImpl?: typeof fetch;
}

export interface EndpointVerifyResult {
  id: string;
  key: string;
  method: string;
  path: string;
  status: 'pass' | 'fail' | 'skipped';
  httpStatus?: number;
  durationMs?: number;
  reason?: string;
  schemaIssues: string[];
}

export interface VerifyReport {
  serviceName: string;
  baseUrl: string;
  passed: number;
  failed: number;
  skipped: number;
  results: EndpointVerifyResult[];
}

export function loadEnvFile(filePath?: string): Record<string, string> {
  if (!filePath || !existsSync(filePath)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function isReadOnly(ep: EndpointSpec): boolean {
  if (ep.protocol === 'graphql') return !/^\s*mutation\b/i.test(ep.graphqlQuery ?? '');
  if (ep.protocol === 'odoo-rpc') return /^(search|read|search_read|search_count|fields_get|name_get|name_search)$/i.test(ep.odooMethod ?? '');
  return ['GET', 'HEAD', 'OPTIONS'].includes(ep.method.toUpperCase());
}

function validateAgainstSchema(value: unknown, schema: SchemaNode | undefined, path = '$', issues: string[] = []): string[] {
  if (!schema) return issues;
  const actualType = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  const allowed = new Set([...schema.types, ...(schema.nullable ? ['null'] : [])]);
  if (allowed.size > 0 && !allowed.has('unknown') && !allowed.has(actualType)) {
    issues.push(`${path}: expected ${[...allowed].join('|')}, got ${actualType}`);
    return issues;
  }
  if (actualType === 'object' && value && schema.properties) {
    const obj = value as Record<string, unknown>;
    for (const [key, prop] of Object.entries(schema.properties)) {
      if (!(key in obj)) {
        if (prop.required) issues.push(`${path}.${key}: missing required field`);
      } else {
        validateAgainstSchema(obj[key], prop, `${path}.${key}`, issues);
      }
    }
  } else if (actualType === 'array' && Array.isArray(value) && schema.items && value.length > 0) {
    validateAgainstSchema(value[0], schema.items, `${path}[0]`, issues);
  }
  return issues;
}

function hasExecutableLoginFlow(auth: Blueprint['auth']['hosts'][number] | undefined): boolean {
  if (!auth) return false;
  return (
    auth.steps.some((s) => s.role === 'login' || s.role === 'otp') &&
    auth.steps.some((s) => s.extractors.length > 0)
  );
}

function buildAuthForHost(
  blueprint: Blueprint,
  host: string,
  transport: FetchTransport,
  env: Record<string, string | undefined>,
  useLocalSession: boolean,
): AuthAdapter {
  const hostAuth = blueprint.auth.hosts.find((h) => h.host === host);
  if (!hostAuth) return noAuth();

  if (useLocalSession && blueprint.localSession?.[hostAuth.host]) {
    const s = blueprint.localSession[hostAuth.host];
    return browserSessionAuth({
      csrfCookie: hostAuth.csrfCookie,
      csrfHeader: hostAuth.csrfHeader,
      refreshOn401: false,
      provider: {
        async capture() {
          const authHeader = s.authorization;
          const bearerToken = authHeader && /^bearer\s+/i.test(authHeader) ? authHeader.replace(/^bearer\s+/i, '') : undefined;
          return {
            cookies: { ...(s.setCookies ?? {}), ...(s.cookies ?? {}) },
            headers: { ...(s.tokenHeaders ?? {}), ...(authHeader && !bearerToken ? { authorization: authHeader } : {}) },
            bearerToken,
          };
        },
      },
    });
  }

  if (hasExecutableLoginFlow(hostAuth)) {
    const credentials: Record<string, string | undefined> = {};
    for (const inp of hostAuth.requiredInputs) credentials[inp.name] = env[inp.envVar];
    const totpEnvVar = hostAuth.requiredInputs.find((i) => i.name === 'totpSecret')?.envVar;
    const totpSecret = totpEnvVar ? env[totpEnvVar] : undefined;
    const hasAll = hostAuth.requiredInputs.every((i) => {
      if (!i.required) return true;
      if (i.name === 'otpCode' && totpSecret) return true;
      return Boolean(credentials[i.name]);
    });
    if (hasAll) {
      return loginFlowAuth({
        recipe: {
          strategy: hostAuth.strategy,
          csrfCookie: hostAuth.csrfCookie,
          csrfHeader: hostAuth.csrfHeader,
          steps: hostAuth.steps,
        },
        credentials,
        totpSecret,
        transport,
      });
    }
  }

  if (hostAuth.strategy === 'bearer-static' || hostAuth.strategy === 'mixed') {
    const tokenInput = hostAuth.requiredInputs.find((i) => i.name === 'bearerToken') ?? hostAuth.requiredInputs[0];
    const token = env[tokenInput?.envVar ?? ''];
    if (token) return bearerAuth({ token });
  }
  if (hostAuth.strategy === 'api-key-header') {
    const inp = hostAuth.requiredInputs[0];
    const val = env[inp?.envVar ?? ''];
    if (inp && val) return apiKeyAuth({ name: inp.location, value: val, in: 'header' });
  }
  if (hostAuth.strategy === 'cookie-session' || hostAuth.strategy === 'cookie-csrf') {
    const cookieVal = env[hostAuth.requiredInputs[0]?.envVar ?? ''];
    if (cookieVal) {
      return cookieSessionAuth({ cookies: cookieVal, csrfCookie: hostAuth.csrfCookie, csrfHeader: hostAuth.csrfHeader });
    }
  }
  return noAuth();
}

export async function verifyBlueprint(blueprint: Blueprint, options: VerifyOptions = {}): Promise<VerifyReport> {
  const fileEnv = loadEnvFile(options.envFile);
  const env: Record<string, string | undefined> = { ...fileEnv, ...(options.env ?? process.env) };
  const primaryHost = blueprint.hosts.find((h) => h.host === blueprint.auth.primaryHost) ?? blueprint.hosts[0];
  const baseUrl = options.baseUrl ?? primaryHost?.baseUrl ?? 'https://localhost';
  const isCustomOverrideUrl = Boolean(
    options.baseUrl &&
    primaryHost &&
    options.baseUrl.replace(/\/+$/, '') !== primaryHost.baseUrl.replace(/\/+$/, ''),
  );

  const clientCache = new Map<string, ServiceClient>();
  const getClientForHost = (host: string): ServiceClient => {
    const cacheKey = isCustomOverrideUrl || !host ? (primaryHost?.host ?? '__primary__') : host;
    const existing = clientCache.get(cacheKey);
    if (existing) return existing;

    const hostProfile = blueprint.hosts.find((h) => h.host === cacheKey);
    const resolvedBaseUrl = isCustomOverrideUrl ? baseUrl : (hostProfile?.baseUrl ?? `https://${cacheKey}`);
    const transport = new FetchTransport({
      baseUrl: resolvedBaseUrl,
      defaultHeaders: hostProfile?.constantHeaders ?? {},
      fetchImpl: options.fetchImpl,
      maxRetries: 1,
      retryDelayMs: 100,
    });
    const auth = buildAuthForHost(blueprint, cacheKey, transport, env, Boolean(options.useLocalSession));
    const created = new ServiceClient({ transport, auth });
    clientCache.set(cacheKey, created);
    return created;
  };

  const filter = options.endpointFilter?.toLowerCase();
  const results: EndpointVerifyResult[] = [];

  for (const ep of blueprint.endpoints) {
    if (filter && !ep.id.toLowerCase().includes(filter) && !ep.path.toLowerCase().includes(filter) && !ep.key.toLowerCase().includes(filter)) {
      continue;
    }
    if (ep.isAuthEndpoint) {
      results.push({ id: ep.id, key: ep.key, method: ep.method, path: ep.path, status: 'skipped', reason: 'Auth endpoint (handled by auth adapter)', schemaIssues: [] });
      continue;
    }
    if (!isReadOnly(ep) && !options.allowMutations) {
      results.push({ id: ep.id, key: ep.key, method: ep.method, path: ep.path, status: 'skipped', reason: 'Mutating endpoint (pass --allow-mutations to run)', schemaIssues: [] });
      continue;
    }

    const pathParams: Record<string, string | number> = {};
    let missingParam: string | undefined;
    for (const p of ep.pathParams) {
      if (p.examples.length > 0) pathParams[p.name] = p.type === 'number' ? Number(p.examples[0]) : p.examples[0];
      else missingParam = p.name;
    }
    if (missingParam) {
      results.push({ id: ep.id, key: ep.key, method: ep.method, path: ep.path, status: 'skipped', reason: `No recorded example value for path param "${missingParam}"`, schemaIssues: [] });
      continue;
    }

    const query: Record<string, string | number | boolean> = {};
    for (const q of ep.queryParams) {
      if (q.required && q.examples.length > 0) {
        query[q.name] = q.type === 'number' ? Number(q.examples[0]) : q.type === 'boolean' ? q.examples[0] === 'true' : q.examples[0];
      }
    }

    const started = performance.now();
    try {
      const epClient = getClientForHost(ep.host);
      const { response, adapter } = await epClient.requestRaw({
        protocol: ep.protocol,
        method: ep.method,
        path: ep.path,
        pathParams,
        query,
        body: ep.sampleRequest,
        rpcMethod: ep.rpc,
        odooModel: ep.odooModel,
        odooMethod: ep.odooMethod,
        graphqlQuery: ep.graphqlQuery,
        graphqlOperation: ep.graphqlOperation,
      });
      const durationMs = Math.round(performance.now() - started);
      if (response.status < 200 || response.status >= 300) {
        results.push({
          id: ep.id,
          key: ep.key,
          method: ep.method,
          path: ep.path,
          status: 'fail',
          httpStatus: response.status,
          durationMs,
          reason: `HTTP ${response.status}`,
          schemaIssues: [],
        });
        continue;
      }

      let decoded: unknown;
      try {
        decoded = adapter.decode(response, { method: ep.method, url: response.url, headers: {} });
      } catch (err) {
        results.push({
          id: ep.id,
          key: ep.key,
          method: ep.method,
          path: ep.path,
          status: 'fail',
          httpStatus: response.status,
          durationMs,
          reason: err instanceof Error ? err.message : String(err),
          schemaIssues: [],
        });
        continue;
      }

      const schemaIssues = validateAgainstSchema(decoded, ep.responseSchema);
      results.push({
        id: ep.id,
        key: ep.key,
        method: ep.method,
        path: ep.path,
        status: 'pass',
        httpStatus: response.status,
        durationMs,
        schemaIssues,
      });
    } catch (err) {
      results.push({
        id: ep.id,
        key: ep.key,
        method: ep.method,
        path: ep.path,
        status: 'fail',
        durationMs: Math.round(performance.now() - started),
        reason: err instanceof Error ? err.message : String(err),
        schemaIssues: [],
      });
    }
  }

  return {
    serviceName: blueprint.serviceName,
    baseUrl,
    passed: results.filter((r) => r.status === 'pass').length,
    failed: results.filter((r) => r.status === 'fail').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    results,
  };
}

export function formatVerifyReport(report: VerifyReport): string {
  const lines = [
    `Verification report: ${report.serviceName} (${report.baseUrl})`,
    `Passed: ${report.passed} | Failed: ${report.failed} | Skipped: ${report.skipped}`,
    '',
  ];
  for (const r of report.results) {
    const tag = r.status.toUpperCase().padEnd(7);
    const meta = r.httpStatus ? `HTTP ${r.httpStatus} (${r.durationMs ?? 0} ms)` : (r.reason ?? '');
    lines.push(`[${tag}] ${r.method.padEnd(6)} ${r.path}  ${meta}`);
    for (const issue of r.schemaIssues.slice(0, 5)) {
      lines.push(`          schema: ${issue}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
