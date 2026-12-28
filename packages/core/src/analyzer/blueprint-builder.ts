import type {
  Blueprint,
  BlueprintOverrides,
  BlueprintWarning,
  HostProfile,
} from '../types/blueprint.js';
import { SurveyorInputAdapter, type InputAdapter } from '../input/surveyor-adapter.js';
import { analyzeEndpoints } from './endpoint-analyzer.js';
import { analyzeAuth } from './auth-analyzer.js';
import { analyzeFlows } from './flow-analyzer.js';
import { toCamelCase } from '../util.js';

export interface BuildBlueprintOptions {
  serviceName?: string;
  overrides?: BlueprintOverrides;
  inputAdapters?: InputAdapter[];
  includeStaticAssets?: boolean;
}

const STATIC_RESOURCE_TYPES = new Set(['Script', 'Stylesheet', 'Image', 'Font', 'Media', 'Manifest', 'Other']);
const STATIC_EXT_RE = /\.(m?js|css|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot|otf|map|mp4|webm|mp3)(\?|$)/i;
const STATIC_JSON_RE = /(?:^|\/)(?:client-discovery|manifest|asset-manifest|browserconfig|version)\.json$/i;
const I18N_JSON_RE = /\/(?:i18n|locales?|translations?)\/[^/]+\.json$/i;

function primaryMime(counts?: Record<string, number>): string {
  if (!counts) return '';
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0]?.toLowerCase() ?? '';
}

function isStaticAsset(ep: { method: string; type?: string; path: string }): boolean {
  if (ep.method.toUpperCase() === 'OPTIONS') return true;
  if (STATIC_JSON_RE.test(ep.path) || I18N_JSON_RE.test(ep.path)) return true;
  if (ep.type === 'XHR' || ep.type === 'Fetch') return false;
  if (ep.type && STATIC_RESOURCE_TYPES.has(ep.type)) return true;
  if (!ep.type && STATIC_EXT_RE.test(ep.path)) return true;
  return false;
}

function isHtmlDocumentPage(ep: { method: string; type?: string; resTypes?: Record<string, number>; req?: unknown }): boolean {
  if (ep.method.toUpperCase() !== 'GET') return false;
  if (ep.req) return false;
  if (ep.type === 'Document') return true;
  const mime = primaryMime(ep.resTypes);
  return mime.includes('text/html') && !mime.includes('json');
}

function inferServiceName(hosts: HostProfile[]): string {
  if (hosts.length === 0) return 'apiService';
  const primary = hosts[0].host.replace(/:\d+$/, '');
  const parts = primary.split('.').filter((p) => !['www', 'api', 'app', 'com', 'org', 'net', 'io', 'nl', 'example'].includes(p.toLowerCase()));
  return toCamelCase(parts[0] || primary.split('.')[0] || 'apiService');
}

export function buildBlueprint(rawInput: unknown, options: BuildBlueprintOptions = {}): Blueprint {
  const adapters = options.inputAdapters ?? [new SurveyorInputAdapter()];
  const adapter = adapters.find((a) => a.canParse(rawInput));
  if (!adapter) {
    throw new Error('No input adapter could parse the provided recording.');
  }

  const recording = adapter.parse(rawInput);
  const overrides = options.overrides;
  const ignoreSet = new Set(overrides?.ignoreEndpoints ?? []);

  const nonIgnored = recording.endpoints.filter((ep) => !ignoreSet.has(ep.key));
  const nonStaticRawEndpoints = options.includeStaticAssets
    ? nonIgnored
    : nonIgnored.filter((ep) => !isStaticAsset(ep));
  const htmlDocKeys = new Set(
    options.includeStaticAssets
      ? []
      : nonStaticRawEndpoints.filter((ep) => isHtmlDocumentPage(ep)).map((ep) => ep.key),
  );
  const allAnalyzedEndpoints = analyzeEndpoints(nonStaticRawEndpoints);

  // Apply endpoint-level overrides (rename resource/action, description, path param names/types)
  if (overrides?.endpoints) {
    for (const ep of allAnalyzedEndpoints) {
      const ov = overrides.endpoints[ep.key];
      if (!ov) continue;
      if (ov.resource) ep.resource = ov.resource;
      if (ov.action) ep.action = ov.action;
      if (ov.description) ep.description = ov.description;
      if (ov.resource || ov.action) ep.id = `${ep.resource}.${ep.action}`;
      if (ov.pathParams) {
        for (const pp of ep.pathParams) {
          const ppOv = ov.pathParams[pp.name];
          if (!ppOv) continue;
          if (ppOv.name && ppOv.name !== pp.name) {
            ep.path = ep.path.replace(`{${pp.name}}`, `{${ppOv.name}}`);
            pp.name = ppOv.name;
          }
          if (ppOv.type) pp.type = ppOv.type;
        }
      }
    }
  }

  // Filter non-auth HTML Document pages out of SDK endpoints, while letting auth-analyzer inspect them
  // for hidden CSRF inputs and embedded <meta> bearer tokens (e.g. spas:token).
  const endpoints = options.includeStaticAssets
    ? allAnalyzedEndpoints
    : allAnalyzedEndpoints.filter((ep) => !htmlDocKeys.has(ep.key));
  const filteredStaticEndpoints = nonIgnored.length - endpoints.length;
  const rawByKey = new Map(nonStaticRawEndpoints.map((r) => [r.key, r]));

  // Build host profiles from API endpoints only (fallback to all if recording only has HTML pages)
  const hostSourceEndpoints = endpoints.length > 0 ? endpoints : allAnalyzedEndpoints;
  const hostMap = new Map<string, HostProfile>();
  for (const ep of hostSourceEndpoints) {
    const raw = rawByKey.get(ep.key);
    const existing = hostMap.get(ep.host) ?? {
      host: ep.host,
      baseUrl: overrides?.baseUrls?.[ep.host] ?? `https://${ep.host}`,
      endpointCount: 0,
      protocols: [],
      stack: [],
      constantHeaders: {},
    };
    existing.endpointCount++;
    if (!existing.protocols.includes(ep.protocol)) existing.protocols.push(ep.protocol);
    if (raw?.safeHeaders) {
      for (const h of ['response server', 'response x-powered-by']) {
        for (const v of Object.keys(raw.safeHeaders[h] ?? {})) {
          if (!existing.stack.includes(v)) existing.stack.push(v);
        }
      }
    }
    for (const h of ep.headers) {
      if (h.direction === 'request' && h.isConstant && !h.isAuthRelated && h.exampleValues.length === 1) {
        const lower = h.name.toLowerCase();
        if (!['content-type', 'accept', 'origin'].includes(lower)) {
          existing.constantHeaders[lower] = h.exampleValues[0];
        }
      }
    }
    hostMap.set(ep.host, existing);
  }
  const hosts = [...hostMap.values()].sort((a, b) => b.endpointCount - a.endpointCount || a.host.localeCompare(b.host));

  const serviceName = options.serviceName ?? overrides?.serviceName ?? inferServiceName(hosts);
  const auth = analyzeAuth(allAnalyzedEndpoints, nonStaticRawEndpoints, recording.chains, serviceName, recording.localSession);
  if (hosts.length > 0) {
    const apiHostSet = new Set(hosts.map((h) => h.host));
    const filteredAuthHosts = auth.hosts.filter((h) => apiHostSet.has(h.host));
    if (filteredAuthHosts.length > 0) {
      auth.hosts = filteredAuthHosts;
      if (!apiHostSet.has(auth.primaryHost)) {
        const nextPrimary = [...filteredAuthHosts].sort((a, b) => {
          const aCount = hostMap.get(a.host)?.endpointCount ?? 0;
          const bCount = hostMap.get(b.host)?.endpointCount ?? 0;
          return ((b.strategy !== 'none' ? 1000 : 0) + bCount) - ((a.strategy !== 'none' ? 1000 : 0) + aCount);
        })[0];
        auth.primaryHost = nextPrimary.host;
        auth.strategy = nextPrimary.strategy;
        auth.requiredInputs = nextPrimary.requiredInputs;
        auth.trace = nextPrimary.trace;
      }
      auth.gaps = filteredAuthHosts.flatMap((h) => h.gaps.map((g) => (filteredAuthHosts.length > 1 ? `[${h.host}] ${g}` : g)));
    }
  }

  // Apply auth overrides
  if (overrides?.auth) {
    if (overrides.auth.strategy) auth.strategy = overrides.auth.strategy;
    if (overrides.auth.requiredInputs) auth.requiredInputs = overrides.auth.requiredInputs;
    const primaryHostRecipe = auth.hosts.find((h) => h.host === auth.primaryHost);
    if (primaryHostRecipe) {
      if (overrides.auth.strategy) primaryHostRecipe.strategy = overrides.auth.strategy;
      if (overrides.auth.csrfCookie) primaryHostRecipe.csrfCookie = overrides.auth.csrfCookie;
      if (overrides.auth.csrfHeader) primaryHostRecipe.csrfHeader = overrides.auth.csrfHeader;
      if (overrides.auth.requiredInputs) primaryHostRecipe.requiredInputs = overrides.auth.requiredInputs;
      if (overrides.auth.steps) primaryHostRecipe.steps = overrides.auth.steps;
    }
  }

  const { flows, backgroundCalls } = analyzeFlows(
    endpoints,
    recording.calls,
    recording.steps,
    recording.navs,
    recording.chains,
  );

  // Collect actionable warnings
  const warnings: BlueprintWarning[] = [];
  if (recording.schemaVersion < 1) {
    warnings.push({
      severity: 'info',
      code: 'LEGACY_EXPORT',
      message: 'Input uses legacy pre-v1 Surveyor export format; query examples and custom header values may be missing.',
    });
  }
  for (const gap of auth.gaps) {
    warnings.push({ severity: 'warn', code: 'AUTH_GAP', message: gap });
  }
  for (const ep of endpoints) {
    if (ep.responseSchema?.truncated || ep.requestSchema?.truncated) {
      warnings.push({
        severity: 'info',
        code: 'TRUNCATED_SAMPLE',
        message: 'Sample payload was truncated by Surveyor; verify array/object schemas against live responses.',
        endpointKey: ep.key,
      });
    }
    if (ep.count === 1 && !ep.isAuthEndpoint) {
      warnings.push({
        severity: 'info',
        code: 'SINGLE_SAMPLE',
        message: 'Only 1 call recorded for this endpoint; optional fields cannot be distinguished yet.',
        endpointKey: ep.key,
      });
    }
  }
  for (const flow of flows) {
    for (const c of flow.calls) {
      for (const b of c.bindings) {
        if (b.trace.level === 'heuristic') {
          warnings.push({
            severity: 'warn',
            code: 'HEURISTIC_BINDING',
            message: `Flow "${flow.name}": ${b.trace.reason}`,
            endpointKey: c.endpointKey,
          });
        }
      }
    }
  }

  return {
    blueprintVersion: 1,
    serviceName,
    generatedAt: new Date().toISOString(),
    source: {
      adapter: adapter.name,
      schemaVersion: recording.schemaVersion,
      surveyorVersion: recording.surveyorVersion,
      started: recording.started,
      totalCalls: endpoints.reduce((sum, ep) => sum + ep.count, 0),
      totalEndpoints: endpoints.length,
      ...(filteredStaticEndpoints > 0 ? { filteredStaticEndpoints } : {}),
    },
    hosts,
    auth,
    endpoints,
    flows,
    backgroundCalls,
    warnings,
    ...(recording.localSession && Object.keys(recording.localSession).length > 0
      ? { localSession: recording.localSession }
      : {}),
  };
}
