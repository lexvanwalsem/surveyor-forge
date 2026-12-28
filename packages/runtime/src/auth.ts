import { AuthError } from './errors.js';
import { generateTotp } from './totp.js';
import type { TransportAdapter, TransportRequest, TransportResponse } from './transport.js';

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Extract the `value` attribute of an HTML `<input>` element matching `name`. */
export function extractHtmlInput(html: string, name: string): string | undefined {
  const nameRe = new RegExp(`\\bname\\s*=\\s*(?:"${escapeRegExp(name)}"|'${escapeRegExp(name)}'|${escapeRegExp(name)}(?=[\\s>/]))`, 'i');
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = m[0];
    if (!nameRe.test(tag)) continue;
    const valMatch = /\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>/]+))/i.exec(tag);
    if (valMatch) return decodeHtmlEntities(valMatch[1] ?? valMatch[2] ?? valMatch[3] ?? '');
  }
  return undefined;
}

/** Extract the `content` attribute of an HTML `<meta>` element matching `name` or `property`. */
export function extractHtmlMeta(html: string, name: string): string | undefined {
  const nameRe = new RegExp(`\\b(?:name|property)\\s*=\\s*(?:"${escapeRegExp(name)}"|'${escapeRegExp(name)}'|${escapeRegExp(name)}(?=[\\s>/]))`, 'i');
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    if (!nameRe.test(tag)) continue;
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>/]+))/i.exec(tag);
    if (contentMatch) return decodeHtmlEntities(contentMatch[1] ?? contentMatch[2] ?? contentMatch[3] ?? '');
  }
  return undefined;
}

export interface AuthAdapter {
  apply(req: TransportRequest): void | Promise<void>;
  onResponse?(res: TransportResponse): void | Promise<void>;
  onUnauthorized?(ctx: { req: TransportRequest; res: TransportResponse }): Promise<boolean>;
}

/** Read a simple dotted JSONPath such as `$.access_token` or `$.data.token`. */
export function readJsonPath(value: unknown, path: string): unknown {
  if (!path || path === '$') return value;
  const parts = path.replace(/^\$\.?/, '').split('.').filter(Boolean);
  let cur: unknown = value;
  for (const rawPart of parts) {
    if (cur === null || cur === undefined) return undefined;
    const arrayMatch = /^([^\[\]]+)\[(\d+)\]$/.exec(rawPart);
    if (arrayMatch) {
      const obj = (cur as Record<string, unknown>)[arrayMatch[1]];
      cur = Array.isArray(obj) ? obj[Number(arrayMatch[2])] : undefined;
    } else if (/^\[\d+\]$/.test(rawPart)) {
      const idx = Number(rawPart.slice(1, -1));
      cur = Array.isArray(cur) ? cur[idx] : undefined;
    } else if (typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[rawPart];
    } else {
      return undefined;
    }
  }
  return cur;
}

/** Assign a value at a simple dotted JSONPath inside a target object. */
export function writeJsonPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.replace(/^\$\.?/, '').split('.').filter(Boolean);
  if (parts.length === 0) return;
  let cur: Record<string, unknown> = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!cur[k] || typeof cur[k] !== 'object' || Array.isArray(cur[k])) cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
}

function getSetCookieLines(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetSetCookie.getSetCookie === 'function') {
    const lines = withGetSetCookie.getSetCookie();
    if (lines.length > 0) return lines;
  }
  const combined = headers.get('set-cookie');
  if (!combined) return [];
  // Split cookie lines while respecting commas inside Expires=Wed, ...
  return combined.split(/,(?=\s*[!#$%&'*+\-.^_`|~0-9A-Za-z]+=)/);
}

export class CookieJar {
  private readonly cookies = new Map<string, string>();

  constructor(initial?: Record<string, string> | string) {
    if (typeof initial === 'string') {
      for (const part of initial.split(';')) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const eq = trimmed.indexOf('=');
        if (eq > 0) this.cookies.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
      }
    } else if (initial) {
      for (const [k, v] of Object.entries(initial)) {
        if (v !== undefined && v !== null) this.cookies.set(k, String(v));
      }
    }
  }

  ingest(headers: Headers): void {
    for (const line of getSetCookieLines(headers)) {
      const first = line.split(';')[0]?.trim();
      if (!first) continue;
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      if (value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  get(name: string): string | undefined {
    return this.cookies.get(name);
  }

  set(name: string, value: string): void {
    this.cookies.set(name, value);
  }

  toHeader(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  size(): number {
    return this.cookies.size;
  }
}

export function noAuth(): AuthAdapter {
  return {
    apply() {
      // intentionally no-op
    },
  };
}

export function bearerAuth(options: { token: string | (() => string | Promise<string>) }): AuthAdapter {
  return {
    async apply(req) {
      const token = typeof options.token === 'function' ? await options.token() : options.token;
      if (token) req.headers['authorization'] = `Bearer ${token}`;
    },
  };
}

export function apiKeyAuth(options: {
  name: string;
  value: string | (() => string | Promise<string>);
  in?: 'header' | 'query';
  prefix?: string;
}): AuthAdapter {
  const location = options.in ?? 'header';
  return {
    async apply(req) {
      const raw = typeof options.value === 'function' ? await options.value() : options.value;
      if (!raw) return;
      const formatted = options.prefix ? `${options.prefix}${raw}` : raw;
      if (location === 'header') {
        req.headers[options.name.toLowerCase()] = formatted;
      } else {
        const u = new URL(req.url, 'http://placeholder.local');
        u.searchParams.set(options.name, formatted);
        req.url = /^https?:\/\//i.test(req.url) ? u.toString() : `${u.pathname}${u.search}`;
      }
    },
  };
}

export function cookieSessionAuth(options: {
  cookies?: Record<string, string> | string;
  jar?: CookieJar;
  csrfCookie?: string;
  csrfHeader?: string;
} = {}): AuthAdapter {
  const jar = options.jar ?? new CookieJar(options.cookies);
  return {
    apply(req) {
      const header = jar.toHeader();
      if (header) req.headers['cookie'] = header;
      if (options.csrfCookie && options.csrfHeader) {
        const csrf = jar.get(options.csrfCookie);
        if (csrf) req.headers[options.csrfHeader.toLowerCase()] = csrf;
      }
    },
    onResponse(res) {
      jar.ingest(res.headers);
    },
  };
}

export function compositeAuth(...adapters: AuthAdapter[]): AuthAdapter {
  return {
    async apply(req) {
      for (const a of adapters) await a.apply(req);
    },
    async onResponse(res) {
      for (const a of adapters) {
        if (a.onResponse) await a.onResponse(res);
      }
    },
    async onUnauthorized(ctx) {
      for (const a of adapters) {
        if (a.onUnauthorized && (await a.onUnauthorized(ctx))) return true;
      }
      return false;
    },
  };
}

export interface RuntimeAuthExtractor {
  source: 'json-path' | 'set-cookie' | 'header' | 'html-input' | 'html-meta';
  from: string;
  target: 'bearer-token' | 'refresh-token' | 'cookie-jar' | 'csrf-header' | 'header' | 'form-field';
  targetName?: string;
}

export interface RuntimeAuthStep {
  name: string;
  role: 'csrf' | 'login' | 'otp' | 'token-page' | 'refresh';
  method: string;
  host?: string;
  path: string;
  contentType?: string;
  redirect?: 'follow' | 'manual';
  inputBindings: Array<{
    inputName: string;
    target: 'body' | 'header' | 'query';
    location: string;
  }>;
  staticBody?: Record<string, unknown>;
  extractors: RuntimeAuthExtractor[];
}

export interface RuntimeAuthRecipe {
  strategy: string;
  csrfCookie?: string;
  csrfHeader?: string;
  steps: RuntimeAuthStep[];
}

export interface LoginFlowAuthOptions {
  recipe: RuntimeAuthRecipe;
  credentials: Record<string, string | undefined>;
  transport: TransportAdapter;
  otpProvider?: () => string | Promise<string>;
  totpSecret?: string;
  jar?: CookieJar;
}

/**
 * Auth adapter that executes a Surveyor-inferred multi-step login / CSRF / OTP / token-page / refresh recipe automatically.
 */
export function loginFlowAuth(options: LoginFlowAuthOptions): AuthAdapter {
  const jar = options.jar ?? new CookieJar();
  let bearerToken: string | undefined;
  let refreshToken: string | undefined;
  let csrfToken: string | undefined;
  const extraHeaders = new Map<string, string>();
  const formFields = new Map<string, string>();
  let authenticated = false;
  let inFlight: Promise<void> | null = null;

  function resolveTotpSecret(): string | undefined {
    const s = options.totpSecret ?? options.credentials.totpSecret;
    return s && s.trim() ? s.trim() : undefined;
  }

  async function executeStep(step: RuntimeAuthStep): Promise<void> {
    const bodyObj: Record<string, unknown> = { ...(step.staticBody ?? {}) };
    if (step.method !== 'GET' && step.method !== 'HEAD') {
      for (const [k, v] of formFields) {
        if (!(k in bodyObj)) bodyObj[k] = v;
      }
    }
    const headers: Record<string, string> = {};
    const query = new URLSearchParams();

    if (bearerToken && step.role !== 'login' && step.role !== 'csrf') {
      headers['authorization'] = `Bearer ${bearerToken}`;
    }
    const cookieHeader = jar.toHeader();
    if (cookieHeader) headers['cookie'] = cookieHeader;
    if (csrfToken && options.recipe.csrfHeader) {
      headers[options.recipe.csrfHeader.toLowerCase()] = csrfToken;
    }

    for (const binding of step.inputBindings) {
      let value = options.credentials[binding.inputName];
      if (!value && binding.inputName === 'otpCode') {
        if (options.otpProvider) {
          value = await options.otpProvider();
        } else {
          const secret = resolveTotpSecret();
          if (secret) value = generateTotp(secret);
        }
      }
      if (!value) {
        throw new AuthError(`Missing required auth input "${binding.inputName}" for step "${step.name}".`);
      }
      if (binding.target === 'body') {
        if ((step.contentType ?? '').includes('x-www-form-urlencoded')) {
          bodyObj[binding.location.replace(/^\$\.?/, '')] = value;
        } else {
          writeJsonPath(bodyObj, binding.location, value);
        }
      } else if (binding.target === 'header') {
        headers[binding.location.toLowerCase()] = value;
      } else if (binding.target === 'query') {
        query.set(binding.location, value);
      }
    }

    const contentType = step.contentType ?? 'application/json';
    let encodedBody: string | undefined;
    if (step.method !== 'GET' && step.method !== 'HEAD') {
      if (contentType.includes('x-www-form-urlencoded')) {
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(bodyObj)) params.set(k, String(v));
        encodedBody = params.toString();
        headers['content-type'] = 'application/x-www-form-urlencoded';
      } else {
        encodedBody = JSON.stringify(bodyObj);
        headers['content-type'] = 'application/json';
      }
    }

    const qs = query.toString();
    const url = qs ? `${step.path}?${qs}` : step.path;
    const res = await options.transport.send({
      method: step.method,
      url,
      headers,
      body: encodedBody,
      ...(step.redirect ? { redirect: step.redirect } : {}),
    });

    const maxOk = step.redirect === 'manual' ? 400 : 300;
    if (res.status < 200 || res.status >= maxOk) {
      throw new AuthError(`Auth step "${step.name}" failed with HTTP ${res.status}: ${res.text.slice(0, 300)}`);
    }

    jar.ingest(res.headers);
    let parsed: unknown;
    try {
      parsed = res.text ? res.json() : undefined;
    } catch {
      parsed = undefined;
    }

    for (const ext of step.extractors) {
      let extracted: string | undefined;
      if (ext.source === 'json-path') {
        const v = readJsonPath(parsed, ext.from);
        if (typeof v === 'string' || typeof v === 'number') extracted = String(v);
      } else if (ext.source === 'set-cookie') {
        extracted = jar.get(ext.from);
      } else if (ext.source === 'header') {
        extracted = res.headers.get(ext.from) ?? undefined;
      } else if (ext.source === 'html-input') {
        extracted = extractHtmlInput(res.text, ext.from);
      } else if (ext.source === 'html-meta') {
        extracted = extractHtmlMeta(res.text, ext.from);
      }

      if (!extracted) continue;
      if (ext.target === 'bearer-token') bearerToken = extracted;
      else if (ext.target === 'refresh-token') refreshToken = extracted;
      else if (ext.target === 'form-field') formFields.set(ext.targetName ?? ext.from, extracted);
      else if (ext.target === 'csrf-header') {
        csrfToken = extracted;
        if (ext.targetName) extraHeaders.set(ext.targetName.toLowerCase(), extracted);
      } else if (ext.target === 'header' && ext.targetName) {
        extraHeaders.set(ext.targetName.toLowerCase(), extracted);
      }
    }

    if (options.recipe.csrfCookie) {
      const fromJar = jar.get(options.recipe.csrfCookie);
      if (fromJar) csrfToken = fromJar;
    }
  }

  async function authenticate(preferRefresh = false): Promise<void> {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const refreshStep = options.recipe.steps.find((s) => s.role === 'refresh');
      if (preferRefresh && refreshStep && refreshToken) {
        try {
          await executeStep(refreshStep);
          authenticated = true;
          return;
        } catch {
          // Fall back to full login sequence
        }
      }

      const steps = options.recipe.steps.filter((s) =>
        s.role === 'csrf' || s.role === 'login' || s.role === 'otp' || s.role === 'token-page',
      );
      if (steps.length === 0) {
        throw new AuthError('Auth recipe contains no executable auth steps.');
      }
      formFields.clear();
      for (const step of steps) {
        await executeStep(step);
      }
      authenticated = true;
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  return {
    async apply(req) {
      if (!authenticated) await authenticate(false);
      if (bearerToken) req.headers['authorization'] = `Bearer ${bearerToken}`;
      const cookieHeader = jar.toHeader();
      if (cookieHeader) req.headers['cookie'] = cookieHeader;
      if (options.recipe.csrfHeader && csrfToken) {
        req.headers[options.recipe.csrfHeader.toLowerCase()] = csrfToken;
      }
      for (const [k, v] of extraHeaders) req.headers[k] = v;
    },
    onResponse(res) {
      jar.ingest(res.headers);
      if (options.recipe.csrfCookie) {
        const updated = jar.get(options.recipe.csrfCookie);
        if (updated) csrfToken = updated;
      }
    },
    async onUnauthorized() {
      const hasOtp = options.recipe.steps.some((s) => s.role === 'otp');
      if (hasOtp && !options.otpProvider && !resolveTotpSecret()) return false;
      bearerToken = undefined;
      await authenticate(true);
      return true;
    },
  };
}
