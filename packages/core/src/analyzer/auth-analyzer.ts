import type {
  AuthExtractor,
  AuthInputSpec,
  AuthRecipe,
  AuthRefreshSpec,
  AuthStepSpec,
  AuthStrategy,
  EndpointSpec,
  HostAuthRecipe,
} from '../types/blueprint.js';
import type { SurveyorChain, SurveyorEndpoint, SurveyorLocalSession } from '../types/surveyor.js';
import { confidenceLevel, toScreamingSnake } from '../util.js';
import { findSchemaField } from './schema-analyzer.js';

const TOKENISH_RE = /(token|key|auth|csrf|xsrf|session|secret|signature|jwt|bearer)/i;
const NOT_TOKEN_RE = /^(content-|accept|cache-|access-control-|x-ratelimit|ratelimit|www-authenticate)/i;
const CSRF_RE = /csrf|xsrf/i;
const USERNAME_RE = /^(user(name)?|email|login|account|identifier|uid)$/i;
const PASSWORD_RE = /^(pass(word|phrase)?|pwd|secret)$/i;
const OTP_RE = /^(otp|code|totp|mfa(_?code)?|pin|token_?code|verification_?code|challenge_?code)$/i;
const CLIENT_ID_RE = /^(client_?id|app_?id)$/i;
const CLIENT_SECRET_RE = /^(client_?secret|app_?secret)$/i;
const ACCESS_TOKEN_RE = /^(access_?token|id_?token|jwt|auth_?token|bearer(_?token)?|token)$/i;
const REFRESH_TOKEN_RE = /^(refresh_?token)$/i;
const SESSION_TOKEN_RE = /^(session_?id|session_?token|sid)$/i;

function extractStaticBody(sampleReq: unknown, boundPaths: Set<string>): Record<string, unknown> | undefined {
  if (!sampleReq || typeof sampleReq !== 'object' || Array.isArray(sampleReq)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(sampleReq as Record<string, unknown>)) {
    const path = `$.${k}`;
    if (boundPaths.has(path)) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function buildInputSpec(
  envPrefix: string,
  fieldKey: string,
  fieldPath: string,
  stepIndex: number,
): AuthInputSpec | null {
  if (USERNAME_RE.test(fieldKey)) {
    return {
      name: 'username',
      envVar: `${envPrefix}_USERNAME`,
      secret: false,
      required: true,
      description: `Login username/email sent at ${fieldPath}.`,
      target: 'body',
      location: fieldPath,
      stepIndex,
    };
  }
  if (PASSWORD_RE.test(fieldKey)) {
    return {
      name: 'password',
      envVar: `${envPrefix}_PASSWORD`,
      secret: true,
      required: true,
      description: `Login password sent at ${fieldPath}.`,
      target: 'body',
      location: fieldPath,
      stepIndex,
    };
  }
  if (OTP_RE.test(fieldKey)) {
    return {
      name: 'otpCode',
      envVar: `${envPrefix}_OTP_CODE`,
      secret: true,
      required: true,
      description: `One-time verification code (OTP/MFA) sent at ${fieldPath}.`,
      target: 'body',
      location: fieldPath,
      stepIndex,
    };
  }
  if (CLIENT_ID_RE.test(fieldKey)) {
    return {
      name: 'clientId',
      envVar: `${envPrefix}_CLIENT_ID`,
      secret: false,
      required: true,
      description: `OAuth client ID sent at ${fieldPath}.`,
      target: 'body',
      location: fieldPath,
      stepIndex,
    };
  }
  if (CLIENT_SECRET_RE.test(fieldKey)) {
    return {
      name: 'clientSecret',
      envVar: `${envPrefix}_CLIENT_SECRET`,
      secret: true,
      required: true,
      description: `OAuth client secret sent at ${fieldPath}.`,
      target: 'body',
      location: fieldPath,
      stepIndex,
    };
  }
  return null;
}

function analyzeAuthStep(
  ep: EndpointSpec,
  rawEp: SurveyorEndpoint,
  envPrefix: string,
  stepIndex: number,
  chainsForHost: SurveyorChain[],
): { step: AuthStepSpec; inputs: AuthInputSpec[] } {
  const inputs: AuthInputSpec[] = [];
  const inputBindings: AuthStepSpec['inputBindings'] = [];
  const boundPaths = new Set<string>();

  // Inspect request schema fields (top-level and one level nested e.g. params.login)
  const scanProps = (children: Record<string, { children?: Record<string, unknown> }> | undefined, prefix: string) => {
    if (!children) return;
    for (const [k, child] of Object.entries(children)) {
      const path = `${prefix}.${k}`;
      const input = buildInputSpec(envPrefix, k, path, stepIndex);
      if (input && !inputs.some((i) => i.name === input.name)) {
        inputs.push(input);
        inputBindings.push({ inputName: input.name, target: 'body', location: path });
        boundPaths.add(path);
      } else if (child && typeof child === 'object' && child.children && prefix === '$') {
        scanProps(child.children as Record<string, { children?: Record<string, unknown> }>, path);
      }
    }
  };
  scanProps(rawEp.req?.children, '$');

  // Detect response extractors
  const extractors: AuthExtractor[] = [];
  const accessTokenPath = findSchemaField(rawEp.res, ACCESS_TOKEN_RE);
  if (accessTokenPath) {
    extractors.push({ source: 'json-path', from: accessTokenPath, target: 'bearer-token' });
  }
  const refreshTokenPath = findSchemaField(rawEp.res, REFRESH_TOKEN_RE);
  if (refreshTokenPath) {
    extractors.push({ source: 'json-path', from: refreshTokenPath, target: 'refresh-token' });
  }
  const sessionFieldPath = !accessTokenPath ? findSchemaField(rawEp.res, SESSION_TOKEN_RE) : null;
  if (sessionFieldPath) {
    extractors.push({ source: 'json-path', from: sessionFieldPath, target: 'bearer-token' });
  }

  for (const cookieName of Object.keys(rawEp.setCookies ?? {})) {
    extractors.push({ source: 'set-cookie', from: cookieName, target: 'cookie-jar', targetName: cookieName });
    if (CSRF_RE.test(cookieName)) {
      extractors.push({ source: 'set-cookie', from: cookieName, target: 'csrf-header', targetName: 'x-csrf-token' });
    }
  }

  // Also check Surveyor chains where this endpoint produced a token/cookie used by later endpoints
  for (const ch of chainsForHost) {
    if (ch.from.key !== ep.key) continue;
    if (ch.from.path.startsWith('set-cookie ')) {
      const cName = ch.from.path.slice('set-cookie '.length);
      if (!extractors.some((e) => e.source === 'set-cookie' && e.from === cName)) {
        extractors.push({ source: 'set-cookie', from: cName, target: 'cookie-jar', targetName: cName });
      }
    } else if (ch.from.path.startsWith('header ')) {
      const hName = ch.from.path.slice('header '.length);
      if (ch.to.where === 'header authorization') {
        extractors.push({ source: 'header', from: hName, target: 'bearer-token' });
      }
    } else if (ch.from.path.startsWith('$.') && ch.to.where === 'header authorization') {
      if (!extractors.some((e) => e.source === 'json-path' && e.from === ch.from.path)) {
        extractors.push({ source: 'json-path', from: ch.from.path, target: 'bearer-token' });
      }
    }
  }

  const staticBody = extractStaticBody(ep.sampleRequest, boundPaths);
  const role: AuthStepSpec['role'] = ep.authRole === 'otp' ? 'otp' : ep.authRole === 'refresh' ? 'refresh' : 'login';

  return {
    step: {
      name: `${role}:${ep.id}`,
      role,
      endpointKey: ep.key,
      method: ep.method,
      host: ep.host,
      path: ep.path,
      contentType: ep.requestMime ?? 'application/json',
      inputBindings,
      staticBody,
      extractors,
      trace: {
        confidence: extractors.length > 0 && inputs.length > 0 ? 0.9 : 0.65,
        level: confidenceLevel(extractors.length > 0 && inputs.length > 0 ? 0.9 : 0.65),
        reason: `Detected ${role} step with ${inputs.length} input(s) and ${extractors.length} token/cookie extractor(s).`,
        evidence: [
          `Endpoint: ${ep.method} ${ep.path}`,
          ...(inputs.map((i) => `Input: ${i.name} -> ${i.location}`)),
          ...(extractors.map((e) => `Extract: ${e.source}:${e.from} -> ${e.target}`)),
        ],
      },
    },
    inputs,
  };
}

function analyzeHostAuth(
  host: string,
  endpoints: EndpointSpec[],
  rawByKey: Map<string, SurveyorEndpoint>,
  chains: SurveyorChain[],
  envPrefix: string,
  localSession?: SurveyorLocalSession,
): HostAuthRecipe {
  const schemesSet = new Set<string>();
  const cookiesSent = new Set<string>();
  const cookiesSet = new Set<string>();
  const tokenHeaders = new Set<string>();
  const gaps: string[] = [];

  for (const ep of endpoints) {
    const raw = rawByKey.get(ep.key);
    if (!raw) continue;
    for (const s of Object.keys(raw.auth ?? {})) {
      if (!s.startsWith('challenge:')) schemesSet.add(s);
    }
    for (const c of Object.keys(raw.cookies ?? {})) cookiesSent.add(c);
    for (const c of Object.keys(raw.setCookies ?? {})) cookiesSet.add(c);
    for (const h of Object.keys(raw.reqHeaders ?? {})) {
      const lower = h.toLowerCase();
      if (lower !== 'authorization' && TOKENISH_RE.test(lower) && !NOT_TOKEN_RE.test(lower)) {
        tokenHeaders.add(lower);
      }
    }
  }

  const csrfCookie = [...cookiesSent, ...cookiesSet].find((c) => CSRF_RE.test(c));
  const csrfHeader = [...tokenHeaders].find((h) => CSRF_RE.test(h));
  const chainsForHost = chains.filter((c) => rawByKey.get(c.from.key)?.host === host || rawByKey.get(c.to.key)?.host === host);

  // Identify candidate auth endpoints
  const loginEps = endpoints.filter((ep) => ep.authRole === 'login');
  const otpEps = endpoints.filter((ep) => ep.authRole === 'otp');
  const refreshEps = endpoints.filter((ep) => ep.authRole === 'refresh');

  // Also detect login endpoints that set session cookies or return tokens even if path didn't match standard words
  if (loginEps.length === 0) {
    for (const ep of endpoints) {
      if (ep.method !== 'POST' || ep.isAuthEndpoint) continue;
      const raw = rawByKey.get(ep.key);
      if (!raw) continue;
      const hasPassword = Boolean(findSchemaField(raw.req, PASSWORD_RE));
      const producesAuth = Boolean(findSchemaField(raw.res, ACCESS_TOKEN_RE)) || Object.keys(raw.setCookies ?? {}).length > 0;
      if (hasPassword && producesAuth) {
        ep.isAuthEndpoint = true;
        ep.authRole = 'login';
        loginEps.push(ep);
      }
    }
  }

  const steps: AuthStepSpec[] = [];
  const requiredInputs: AuthInputSpec[] = [];

  for (const ep of [...loginEps, ...otpEps, ...refreshEps]) {
    const raw = rawByKey.get(ep.key);
    if (!raw) continue;
    const { step, inputs } = analyzeAuthStep(ep, raw, envPrefix, steps.length, chainsForHost);
    steps.push(step);
    for (const inp of inputs) {
      if (!requiredInputs.some((x) => x.name === inp.name)) requiredInputs.push(inp);
    }
  }

  // Normalize CSRF header target name if we know the exact header sent by the app
  if (csrfHeader) {
    for (const st of steps) {
      for (const ext of st.extractors) {
        if (ext.target === 'csrf-header') ext.targetName = csrfHeader;
      }
    }
  }

  const hasBearer = [...schemesSet].some((s) => /bearer/i.test(s));
  const hasLogin = steps.some((s) => s.role === 'login');
  const hasOtp = steps.some((s) => s.role === 'otp');
  const hasRefresh = steps.some((s) => s.role === 'refresh');
  const hasOAuthInputs = requiredInputs.some((i) => i.name === 'clientId' || i.name === 'clientSecret');
  const hasCookies = cookiesSent.size > 0 || cookiesSet.size > 0;
  const nonCsrfTokenHeaders = [...tokenHeaders].filter((h) => !CSRF_RE.test(h));
  const producesBearer = steps.some((s) => s.extractors.some((e) => e.target === 'bearer-token'));
  const producesCookie = steps.some((s) => s.extractors.some((e) => e.target === 'cookie-jar'));

  let strategy: AuthStrategy = 'none';
  let confidence = 0.7;
  let reason = 'No authentication headers, cookies, or login endpoints observed.';

  if (hasLogin && hasOtp) {
    strategy = 'otp-2step';
    confidence = 0.9;
    reason = 'Detected multi-step login followed by an OTP/MFA verification step.';
  } else if (hasLogin && hasOAuthInputs && producesBearer) {
    strategy = 'oauth2-token';
    confidence = 0.9;
    reason = 'Detected OAuth client credentials / token exchange endpoint producing a bearer token.';
  } else if (hasLogin && producesBearer) {
    strategy = 'login-token-exchange';
    confidence = 0.92;
    reason = 'Detected login endpoint returning a bearer/session token.';
  } else if (hasLogin && producesCookie) {
    strategy = 'login-cookie-session';
    confidence = 0.88;
    reason = 'Detected login endpoint issuing session cookies.';
  } else if (hasBearer && hasCookies) {
    strategy = 'mixed';
    confidence = 0.72;
    reason = 'Both Bearer authorization and session cookies were observed, without a recorded login call.';
  } else if (hasBearer) {
    strategy = 'bearer-static';
    confidence = 0.85;
    reason = 'Bearer token authorization observed without a recorded login endpoint.';
  } else if (csrfCookie || csrfHeader) {
    strategy = 'cookie-csrf';
    confidence = 0.84;
    reason = 'Session cookies paired with CSRF cookie/header protection observed.';
  } else if (hasCookies) {
    strategy = 'cookie-session';
    confidence = 0.8;
    reason = 'Cookie-based session authentication observed.';
  } else if (nonCsrfTokenHeaders.length > 0) {
    strategy = 'api-key-header';
    confidence = 0.82;
    reason = `Custom credential header(s) observed: ${nonCsrfTokenHeaders.join(', ')}.`;
  }

  // Add fallback required inputs when login wasn't recorded
  if (strategy === 'bearer-static' || (strategy === 'mixed' && !hasLogin)) {
    requiredInputs.push({
      name: 'bearerToken',
      envVar: `${envPrefix}_BEARER_TOKEN`,
      secret: true,
      required: true,
      description: 'Bearer token sent in the Authorization header.',
      target: 'header',
      location: 'authorization',
    });
    gaps.push('Login endpoint was not recorded. Provide a Bearer token manually or re-record including the login flow.');
  }
  if (strategy === 'api-key-header') {
    for (const h of nonCsrfTokenHeaders) {
      requiredInputs.push({
        name: h.replace(/[^a-zA-Z0-9]+/g, '_'),
        envVar: `${envPrefix}_${toScreamingSnake(h)}`,
        secret: true,
        required: true,
        description: `API key / token sent in header "${h}".`,
        target: 'header',
        location: h,
      });
    }
    gaps.push('Token issuing endpoint was not recorded; provide the credential header value(s) manually.');
  }
  if ((strategy === 'cookie-session' || strategy === 'cookie-csrf') && !hasLogin) {
    requiredInputs.push({
      name: 'cookieHeader',
      envVar: `${envPrefix}_COOKIE`,
      secret: true,
      required: true,
      description: `Session cookie header containing: ${[...cookiesSent].join(', ') || 'session cookie'}.`,
      target: 'header',
      location: 'cookie',
    });
    gaps.push('Login endpoint was not recorded. Provide an active session Cookie header (or record the login step) to authenticate.');
  }
  if (nonCsrfTokenHeaders.length > 0 && hasLogin) {
    for (const h of nonCsrfTokenHeaders) {
      const covered = steps.some((s) => s.extractors.some((e) => e.targetName === h));
      if (!covered) {
        gaps.push(`Header "${h}" is sent on requests but no step in the recording produces it.`);
      }
    }
  }
  if (hasCookies && !producesCookie && hasLogin) {
    gaps.push(`Cookies (${[...cookiesSent].join(', ')}) are sent on API calls, but Set-Cookie was not observed on the login step.`);
  }
  if (endpoints.some((ep) => ep.statuses['401'] || ep.statuses['403'])) {
    const failed = endpoints.filter((ep) => ep.statuses['401'] || ep.statuses['403']).map((ep) => `${ep.method} ${ep.path}`);
    gaps.push(`Observed 401/403 responses on: ${failed.slice(0, 3).join(', ')}.`);
  }

  let refresh: AuthRefreshSpec = { strategy: 'none', description: 'No automatic refresh configured.' };
  if (hasRefresh) {
    const refStep = steps.find((s) => s.role === 'refresh')!;
    refresh = {
      strategy: 'refresh-endpoint',
      endpointKey: refStep.endpointKey,
      description: `Re-authenticate via ${refStep.method} ${refStep.path} on 401.`,
    };
  } else if (hasLogin && !hasOtp) {
    refresh = {
      strategy: 're-run-login',
      endpointKey: steps.find((s) => s.role === 'login')?.endpointKey,
      description: 'Re-run the login step automatically once when a 401 Unauthorized response is received.',
    };
  } else if (strategy !== 'none') {
    refresh = {
      strategy: 'manual',
      description: hasOtp
        ? 'Two-step OTP login requires a user/otpProvider callback to re-authenticate.'
        : 'Refresh credentials manually when expired.',
    };
  }

  return {
    host,
    strategy,
    schemes: [...schemesSet],
    cookiesSent: [...cookiesSent],
    cookiesSet: [...cookiesSet],
    tokenHeaders: [...tokenHeaders],
    csrfCookie,
    csrfHeader,
    requiredInputs,
    steps,
    refresh,
    gaps,
    hasLocalSession: Boolean(localSession),
    trace: {
      confidence,
      level: confidenceLevel(confidence),
      reason,
      evidence: [
        `Host: ${host}`,
        ...(schemesSet.size ? [`Schemes: ${[...schemesSet].join(', ')}`] : []),
        ...(cookiesSent.size ? [`Cookies sent: ${[...cookiesSent].join(', ')}`] : []),
        ...(cookiesSet.size ? [`Cookies set: ${[...cookiesSet].join(', ')}`] : []),
        ...(tokenHeaders.size ? [`Token headers: ${[...tokenHeaders].join(', ')}`] : []),
        ...(steps.length ? [`Auth steps: ${steps.map((s) => `${s.role} ${s.method} ${s.path}`).join(' -> ')}`] : []),
      ],
    },
  };
}

export function analyzeAuth(
  endpoints: EndpointSpec[],
  rawEndpoints: SurveyorEndpoint[],
  chains: SurveyorChain[],
  serviceName: string,
  localSession?: Record<string, SurveyorLocalSession>,
): AuthRecipe {
  const rawByKey = new Map(rawEndpoints.map((e) => [e.key, e]));
  const byHost = new Map<string, EndpointSpec[]>();
  for (const ep of endpoints) {
    const list = byHost.get(ep.host) ?? [];
    list.push(ep);
    byHost.set(ep.host, list);
  }

  const envPrefix = toScreamingSnake(serviceName);
  const hosts: HostAuthRecipe[] = [];
  for (const [host, eps] of [...byHost.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    hosts.push(analyzeHostAuth(host, eps, rawByKey, chains, envPrefix, localSession?.[host]));
  }

  // Primary host is the one with the most endpoints (tie-break: has auth strategy !== 'none')
  const primary = [...hosts].sort((a, b) => {
    const aScore = (a.strategy !== 'none' ? 1000 : 0) + (byHost.get(a.host)?.length ?? 0);
    const bScore = (b.strategy !== 'none' ? 1000 : 0) + (byHost.get(b.host)?.length ?? 0);
    return bScore - aScore;
  })[0];

  const allGaps = hosts.flatMap((h) => h.gaps.map((g) => (hosts.length > 1 ? `[${h.host}] ${g}` : g)));

  return {
    primaryHost: primary?.host ?? '',
    strategy: primary?.strategy ?? 'none',
    requiredInputs: primary?.requiredInputs ?? [],
    hosts,
    gaps: allGaps,
    trace: primary?.trace ?? {
      confidence: 0.5,
      level: 'heuristic',
      reason: 'No hosts available for auth analysis.',
      evidence: [],
    },
  };
}
