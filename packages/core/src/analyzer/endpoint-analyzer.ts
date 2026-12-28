import type {
  EndpointSpec,
  HeaderSpec,
  PaginationSpec,
  ProtocolKind,
  QueryParamSpec,
  RateLimitSpec,
} from '../types/blueprint.js';
import type { SurveyorEndpoint } from '../types/surveyor.js';
import { confidenceLevel, singularize, toCamelCase, toPascalCase } from '../util.js';
import { resolvePath } from './path-analyzer.js';
import { analyzeSchemaNode, findArrayPath } from './schema-analyzer.js';

const TOKENISH_RE = /(token|key|auth|csrf|xsrf|session|secret|signature|jwt|bearer)/i;
const AUTH_PATH_RE = /\/(login|signin|sign-in|log-in|auth|authenticate|token|oauth|session|otp|mfa|2fa|verify|totp|refresh|logout|signout)(\/|$)/i;
const SKIP_PATH_SEGMENTS = new Set(['api', 'v1', 'v2', 'v3', 'v4', 'rest', 'web', 'json', 'public', 'private', 'dataset', 'call_kw']);

function firstSampleMime(counts?: Record<string, number>): string | undefined {
  if (!counts) return undefined;
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return entries[0]?.[0];
}

function detectProtocol(ep: SurveyorEndpoint): ProtocolKind {
  const reqMime = firstSampleMime(ep.reqTypes) ?? '';
  const sampleReq = ep.samples?.find((s) => s.req !== undefined)?.req;
  const reqObj = sampleReq && typeof sampleReq === 'object' && !Array.isArray(sampleReq)
    ? (sampleReq as Record<string, unknown>)
    : undefined;

  if (
    reqObj &&
    reqObj.method === 'call' &&
    reqObj.params &&
    typeof reqObj.params === 'object' &&
    typeof (reqObj.params as Record<string, unknown>).model === 'string' &&
    typeof (reqObj.params as Record<string, unknown>).method === 'string'
  ) {
    return 'odoo-rpc';
  }
  if (ep.rpc && /^[a-z0-9_]+\.[a-z0-9_]+\.[a-z0-9_]+$/i.test(ep.rpc)) {
    return 'odoo-rpc';
  }
  if (reqObj && (reqObj.jsonrpc === '2.0' || reqObj.jsonrpc === '1.0')) {
    return 'jsonrpc';
  }
  if (reqObj && typeof reqObj.query === 'string' && (/graphql/i.test(ep.path) || /\{\s*[a-zA-Z_]/.test(reqObj.query))) {
    return 'graphql';
  }
  if (reqMime.includes('application/x-www-form-urlencoded')) {
    return 'form';
  }
  return 'rest';
}

function inferAuthRole(ep: SurveyorEndpoint): 'login' | 'otp' | 'refresh' | 'logout' | undefined {
  const p = ep.path.toLowerCase();
  if (/\/(logout|signout|sign-out)(\/|$)/.test(p)) return 'logout';
  if (/\/(loginwith2fa|twofactor|2fa|mfa|otp|totp|verify)(\/|$)/.test(p)) return 'otp';
  if (/\/(refresh|renew|reauth)(\/|$)/.test(p)) return 'refresh';
  if (/\/account\/login(\/|$)/.test(p) || (AUTH_PATH_RE.test(p) && (ep.method === 'POST' || ep.method === 'PUT' || ep.method === 'GET'))) {
    return 'login';
  }
  return undefined;
}

const ACTION_SUFFIXES = new Set([
  // Imperative actions
  'close', 'open', 'approve', 'reject', 'cancel', 'submit', 'archive', 'restore', 'send',
  'login', 'logout', 'refresh', 'verify', 'search', 'export', 'assign', 'reply', 'comment',
  // Common REST view / sub-action suffixes
  'lookup', 'types', 'last', 'latest', 'all', 'summary', 'count', 'stats', 'status', 'overview',
  'configuration', 'config', 'defaults', 'default', 'options', 'metadata', 'permissions',
  'preview', 'validate', 'check', 'for-current-page', 'for-child', 'batch', 'bulk',
]);
const GENERIC_QUALIFIERS = new Set(['management-api', 'club-user-api', 'foys-api', 'public-api', 'admin-api', 'lookups']);

function extractQualifierSegments(resolvedPath: string, resource: string): string[] {
  const resLower = resource.toLowerCase();
  const segments = resolvedPath
    .split('/')
    .filter((s) => s.length > 0 && !s.startsWith('{') && !SKIP_PATH_SEGMENTS.has(s.toLowerCase()));
  const out: string[] = [];
  const seen = new Set<string>();
  // Walk from nearest parent segment back toward domain root so the most specific qualifier wins.
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i];
    const lower = seg.toLowerCase();
    if (GENERIC_QUALIFIERS.has(lower) || ACTION_SUFFIXES.has(lower) || /^v\d+$/i.test(lower)) continue;
    const camel = toCamelCase(seg);
    if (camel.toLowerCase() === resLower || seen.has(camel.toLowerCase())) continue;
    seen.add(camel.toLowerCase());
    out.push(seg);
  }
  return out;
}

function deriveResourceAndAction(ep: SurveyorEndpoint, resolvedPath: string, protocol: ProtocolKind): { resource: string; action: string } {
  if (protocol === 'odoo-rpc' && ep.rpc) {
    const parts = ep.rpc.split('.');
    if (parts.length >= 2) {
      const method = parts.pop()!;
      return {
        resource: toCamelCase(parts.join('_')),
        action: toCamelCase(method),
      };
    }
  }

  if (protocol === 'graphql') {
    const op = ep.rpc || (ep.subs && Object.keys(ep.subs)[0]) || 'query';
    return {
      resource: 'graphql',
      action: toCamelCase(op),
    };
  }

  const parts = resolvedPath
    .split('/')
    .filter((s) => s.length > 0 && !SKIP_PATH_SEGMENTS.has(s.toLowerCase()));
  const staticParts = parts.filter((s) => !s.startsWith('{'));
  const endsWithParam = parts.length > 0 && parts[parts.length - 1].startsWith('{');

  if (staticParts.length === 0) {
    return { resource: 'root', action: toCamelCase(ep.method.toLowerCase()) };
  }

  const lastSeg = staticParts[staticParts.length - 1].toLowerCase();
  const prevSeg = staticParts.length >= 2 ? staticParts[staticParts.length - 2].toLowerCase() : '';

  // e.g. /tenants/{tenantId}/tickets/{ticketId}/close -> resource: tickets, action: close
  // e.g. /competition/management-api/v1/disciplines/lookup -> resource: disciplines, action: lookup
  // e.g. /foys/api/v1/management/lookups/seasons -> resource: seasons, action: lookup
  let resource = toCamelCase(staticParts[staticParts.length - 1]);
  let action = '';

  if (ep.method === 'GET' && !endsWithParam && staticParts.length >= 2 && prevSeg === 'lookups') {
    resource = toCamelCase(staticParts[staticParts.length - 1]);
    action = 'lookup';
  } else if (
    staticParts.length >= 2 &&
    ((ACTION_SUFFIXES.has(lastSeg) && prevSeg !== 'lookups') ||
      (!endsWithParam && ep.method === 'POST' && parts.length >= 2 && parts[parts.length - 2].startsWith('{')))
  ) {
    action = toCamelCase(staticParts[staticParts.length - 1]);
    resource = toCamelCase(staticParts[staticParts.length - 2]);
  } else if (staticParts.length >= 2 && /^(auth|oauth|session)$/i.test(staticParts[0])) {
    resource = toCamelCase(staticParts[0]);
    action = toCamelCase(staticParts.slice(1).join('_'));
  } else if (ep.method === 'GET') {
    action = endsWithParam ? 'get' : 'list';
  } else if (ep.method === 'POST') {
    action = 'create';
  } else if (ep.method === 'PUT') {
    action = 'replace';
  } else if (ep.method === 'PATCH') {
    action = 'update';
  } else if (ep.method === 'DELETE') {
    action = 'delete';
  } else {
    action = toCamelCase(ep.method.toLowerCase());
  }

  if (protocol === 'jsonrpc' && ep.rpc) {
    action = toCamelCase(ep.rpc);
  }

  return { resource, action };
}

function inferQueryParams(ep: SurveyorEndpoint): QueryParamSpec[] {
  const examplesFromSamples = new Map<string, string[]>();
  for (const s of ep.samples ?? []) {
    try {
      const u = new URL(s.url);
      for (const [k, v] of u.searchParams) {
        const list = examplesFromSamples.get(k) ?? [];
        if (list.length < 3 && !list.includes(v)) list.push(v);
        examplesFromSamples.set(k, list);
      }
    } catch {
      // ignore invalid URLs
    }
  }

  const out: QueryParamSpec[] = [];
  for (const [name, count] of Object.entries(ep.query ?? {})) {
    const examples = ep.queryExamples?.[name] ?? examplesFromSamples.get(name) ?? [];
    let type: 'string' | 'number' | 'boolean' = 'string';
    if (examples.length > 0 && examples.every((v) => /^-?\d+(\.\d+)?$/.test(v))) {
      type = 'number';
    } else if (examples.length > 0 && examples.every((v) => v === 'true' || v === 'false')) {
      type = 'boolean';
    }
    const required = ep.count >= 2 && count >= ep.count;
    const confidence = ep.count >= 2 ? 0.85 : 0.6;
    out.push({
      name,
      type,
      required,
      count,
      examples: examples.slice(0, 3),
      trace: {
        confidence,
        level: confidenceLevel(confidence),
        reason: `Observed on ${count}/${ep.count} calls${examples.length ? ` with values ${examples.slice(0, 3).join(', ')}` : ''}.`,
        evidence: [`Query count: ${count}/${ep.count}`],
      },
    });
  }
  return out;
}

function inferHeaders(ep: SurveyorEndpoint): HeaderSpec[] {
  const out: HeaderSpec[] = [];
  const total = Math.max(1, ep.count);

  for (const [name, count] of Object.entries(ep.reqHeaders ?? {})) {
    const lower = name.toLowerCase();
    const safeValues = Object.keys(ep.safeHeaders?.[`request ${lower}`] ?? {});
    const customValues = Object.keys(ep.customHeaders?.[lower] ?? {});
    const exampleValues = [...new Set([...safeValues, ...customValues])].slice(0, 3);
    const isConstant = customValues.length === 1 || (safeValues.length === 1 && !['content-type', 'accept'].includes(lower));
    const isAuthRelated = lower === 'authorization' || TOKENISH_RE.test(lower);
    const required = count >= total && total >= 2;
    const confidence = customValues.length > 0 ? 0.9 : 0.72;
    out.push({
      name: lower,
      direction: 'request',
      required,
      isConstant,
      isAuthRelated,
      exampleValues,
      trace: {
        confidence,
        level: confidenceLevel(confidence),
        reason: `Request header observed on ${count}/${total} calls${isAuthRelated ? ' (auth-related)' : ''}.`,
        evidence: [
          `Header count: ${count}/${total}`,
          ...(exampleValues.length ? [`Values: ${exampleValues.join(', ')}`] : ['Value not captured (privacy-safe default)']),
        ],
      },
    });
  }

  return out;
}

function inferPagination(ep: SurveyorEndpoint, queryParams: QueryParamSpec[]): PaginationSpec | undefined {
  const names = new Set(queryParams.map((q) => q.name.toLowerCase()));
  const findParam = (re: RegExp) => queryParams.find((q) => re.test(q.name))?.name;
  const itemsPath = findArrayPath(ep.res) ?? '$';
  const rels = Object.keys(ep.rels ?? {}).map((r) => r.toLowerCase());
  const totalHeader = Object.keys(ep.safeHeaders ?? {}).find((k) => k === 'response x-total-count')
    ? 'x-total-count'
    : undefined;
  const totalPath = ep.res?.children && ('total' in ep.res.children ? '$.total' : 'totalCount' in ep.res.children ? '$.totalCount' : undefined);

  const cursorParam = findParam(/^(cursor|after|before|next_?token|page_?token)$/i);
  const offsetParam = findParam(/^(offset|skip|skip_?count|start)$/i);
  const pageParam = findParam(/^(page|page_?number|page_?index)$/i);
  const sizeParam = findParam(/^(limit|per_?page|page_?size|take|size|count|max_?result_?count|max_?results)$/i);

  if (cursorParam) {
    const nextCursorPath = ep.res?.children
      ? ['nextCursor', 'next_cursor', 'cursor', 'nextPageToken'].find((k) => k in ep.res!.children!)
      : undefined;
    return {
      strategy: 'cursor',
      cursorParam,
      pageSizeParam: sizeParam,
      nextCursorPath: nextCursorPath ? `$.${nextCursorPath}` : undefined,
      totalHeader,
      totalPath,
      itemsPath,
      trace: {
        confidence: nextCursorPath ? 0.9 : 0.72,
        level: confidenceLevel(nextCursorPath ? 0.9 : 0.72),
        reason: `Cursor query parameter "${cursorParam}" detected.`,
        evidence: [`Query params: ${[...names].join(', ')}`, `Items path: ${itemsPath}`],
      },
    };
  }

  if (offsetParam && sizeParam) {
    return {
      strategy: 'offset',
      offsetParam,
      limitParam: sizeParam,
      totalHeader,
      totalPath,
      itemsPath,
      trace: {
        confidence: 0.88,
        level: 'high',
        reason: `Offset/limit pagination detected (${offsetParam}, ${sizeParam}).`,
        evidence: [`Query params: ${[...names].join(', ')}`, `Items path: ${itemsPath}`],
      },
    };
  }

  if (pageParam) {
    return {
      strategy: 'page',
      pageParam,
      pageSizeParam: sizeParam,
      totalHeader,
      totalPath,
      itemsPath,
      trace: {
        confidence: totalHeader || totalPath ? 0.92 : 0.8,
        level: 'high',
        reason: `Page-number pagination detected (${pageParam}${sizeParam ? `, ${sizeParam}` : ''}).`,
        evidence: [
          `Query params: ${[...names].join(', ')}`,
          ...(totalHeader ? [`Response header: ${totalHeader}`] : []),
          ...(totalPath ? [`Response total field: ${totalPath}`] : []),
          `Items path: ${itemsPath}`,
        ],
      },
    };
  }

  if (rels.includes('next')) {
    return {
      strategy: 'link',
      totalHeader,
      totalPath,
      itemsPath,
      trace: {
        confidence: 0.85,
        level: 'high',
        reason: 'RFC 8288 Link header with rel="next" detected.',
        evidence: [`Link rels: ${rels.join(', ')}`],
      },
    };
  }

  return undefined;
}

function inferRateLimit(ep: SurveyorEndpoint): RateLimitSpec | undefined {
  const safe = ep.safeHeaders ?? {};
  const limitHeader = ['x-ratelimit-limit', 'ratelimit-limit'].find((h) => `response ${h}` in safe);
  const remainingHeader = ['x-ratelimit-remaining', 'ratelimit-remaining'].find((h) => `response ${h}` in safe);
  const resetHeader = ['x-ratelimit-reset', 'ratelimit-reset'].find((h) => `response ${h}` in safe);
  const retryAfterHeader = 'response retry-after' in safe ? 'retry-after' : undefined;

  if (!limitHeader && !remainingHeader && !resetHeader && !retryAfterHeader) return undefined;

  const limitRaw = limitHeader ? Object.keys(safe[`response ${limitHeader}`])[0] : undefined;
  const observedLimit = limitRaw && /^\d+$/.test(limitRaw) ? Number(limitRaw) : undefined;

  return {
    limitHeader,
    remainingHeader,
    resetHeader,
    retryAfterHeader,
    observedLimit,
    trace: {
      confidence: 0.95,
      level: 'high',
      reason: 'Rate limit response headers observed.',
      evidence: [limitHeader, remainingHeader, resetHeader, retryAfterHeader].filter((x): x is string => Boolean(x)),
    },
  };
}

export function analyzeEndpoints(rawEndpoints: SurveyorEndpoint[]): EndpointSpec[] {
  const specs: EndpointSpec[] = [];
  const usedNames = new Set<string>();

  const sorted = [...rawEndpoints].sort((a, b) => a.key.localeCompare(b.key));
  for (const ep of sorted) {
    const protocol = detectProtocol(ep);
    const resolved = resolvePath(ep);
    const { resource, action: rawAction } = deriveResourceAndAction(ep, resolved.path, protocol);

    let action = rawAction;
    if (usedNames.has(`${resource}.${action}`)) {
      const qualifiers = extractQualifierSegments(resolved.path, resource);
      let resolvedName: string | undefined;
      for (const q of qualifiers) {
        const candidate = `${rawAction}${toPascalCase(q)}`;
        if (!usedNames.has(`${resource}.${candidate}`)) {
          resolvedName = candidate;
          break;
        }
      }
      if (resolvedName) {
        action = resolvedName;
      } else {
        let suffix = 2;
        while (usedNames.has(`${resource}.${action}`)) {
          action = `${rawAction}${suffix}`;
          suffix++;
        }
      }
    }
    usedNames.add(`${resource}.${action}`);

    const sample = ep.samples?.[ep.samples.length - 1];
    const reqTruncated = Boolean(ep.samples?.some((s) => s.cut && s.req !== undefined));
    const resTruncated = Boolean(ep.samples?.some((s) => s.cut && s.res !== undefined));
    const queryParams = inferQueryParams(ep);
    const headers = inferHeaders(ep);
    const pagination = ep.method === 'GET' ? inferPagination(ep, queryParams) : undefined;
    const rateLimit = inferRateLimit(ep);
    const authRole = inferAuthRole(ep);

    const sampleReqObj =
      sample?.req && typeof sample.req === 'object' && !Array.isArray(sample.req)
        ? (sample.req as Record<string, unknown>)
        : undefined;
    const odooParams =
      protocol === 'odoo-rpc' && sampleReqObj?.params && typeof sampleReqObj.params === 'object'
        ? (sampleReqObj.params as Record<string, unknown>)
        : undefined;

    const odooModel =
      typeof odooParams?.model === 'string'
        ? odooParams.model
        : protocol === 'odoo-rpc' && ep.rpc
          ? ep.rpc.split('.').slice(0, -1).join('.')
          : undefined;
    const odooMethod =
      typeof odooParams?.method === 'string'
        ? odooParams.method
        : protocol === 'odoo-rpc' && ep.rpc
          ? ep.rpc.split('.').at(-1)
          : undefined;

    const graphqlQuery = protocol === 'graphql' && typeof sampleReqObj?.query === 'string' ? sampleReqObj.query : undefined;
    const graphqlSubOperations = ep.subs ? Object.keys(ep.subs) : undefined;

    const description =
      protocol === 'odoo-rpc' && odooModel && odooMethod
        ? `Odoo RPC ${odooModel}.${odooMethod}`
        : protocol === 'graphql'
          ? `GraphQL operation ${ep.rpc || action}`
          : `${ep.method} ${resolved.path}`;

    const protoConfidence = protocol === 'rest' ? 0.9 : 0.95;
    const singularResource = singularize(resource);

    specs.push({
      id: `${resource}.${action}`,
      key: ep.key,
      method: ep.method,
      host: ep.host,
      protocol,
      originalPath: ep.path,
      path: resolved.path,
      resource,
      action,
      rpc: ep.rpc || undefined,
      odooModel,
      odooMethod,
      graphqlOperation: protocol === 'graphql' ? ep.rpc || action : undefined,
      graphqlQuery,
      graphqlSubOperations,
      description: `${description} (${singularResource})`,
      count: ep.count,
      statuses: { ...(ep.statuses ?? {}) },
      avgTimeMs: ep.count > 0 ? Math.round((ep.timeSum ?? 0) / ep.count) : 0,
      maxTimeMs: Math.round(ep.timeMax ?? 0),
      pathParams: resolved.params,
      queryParams,
      headers,
      requestMime: firstSampleMime(ep.reqTypes),
      responseMime: firstSampleMime(ep.resTypes),
      requestSchema: analyzeSchemaNode(ep.req, undefined, reqTruncated),
      responseSchema: analyzeSchemaNode(ep.res, undefined, resTruncated),
      pagination,
      rateLimit,
      isAuthEndpoint: Boolean(authRole),
      authRole,
      sampleRequest: sample?.req,
      sampleResponse: sample?.res,
      trace: {
        confidence: protoConfidence,
        level: confidenceLevel(protoConfidence),
        reason: `Classified as ${protocol} endpoint mapped to ${resource}.${action}.`,
        evidence: [
          `Observed ${ep.count} calls on ${ep.host}${ep.path}`,
          `Statuses: ${Object.entries(ep.statuses ?? {}).map(([s, n]) => `${s} x${n}`).join(', ') || 'none'}`,
          ...(pagination ? [`Pagination: ${pagination.strategy}`] : []),
          ...(authRole ? [`Detected auth role: ${authRole}`] : []),
        ],
      },
    });
  }

  return specs;
}
