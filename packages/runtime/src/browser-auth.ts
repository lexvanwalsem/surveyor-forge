import { CookieJar, type AuthAdapter } from './auth.js';
import { AuthError } from './errors.js';

export interface BrowserSessionSnapshot {
  cookies?: Record<string, string> | string;
  headers?: Record<string, string>;
  bearerToken?: string;
  expiresAt?: number;
}

export interface BrowserSessionProvider {
  capture(): Promise<BrowserSessionSnapshot>;
}

/**
 * AuthAdapter that pulls session cookies / bearer tokens / headers from a browser-assisted provider
 * (local Surveyor session export, Playwright storageState callback, or live CDP browser).
 * Re-captures the session once on 401 or when `expiresAt` has passed.
 */
export function browserSessionAuth(options: {
  provider: BrowserSessionProvider;
  csrfCookie?: string;
  csrfHeader?: string;
  refreshOn401?: boolean;
}): AuthAdapter {
  const refreshOn401 = options.refreshOn401 !== false;
  const jar = new CookieJar();
  let bearerToken: string | undefined;
  let extraHeaders: Record<string, string> = {};
  let expiresAt: number | undefined;
  let captured = false;

  async function refresh(): Promise<void> {
    const snap = await options.provider.capture();
    if (snap.cookies) {
      const tempJar = new CookieJar(snap.cookies);
      const header = tempJar.toHeader();
      if (header) {
        for (const part of header.split(';')) {
          const idx = part.indexOf('=');
          if (idx > 0) jar.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
        }
      }
    }
    if (snap.bearerToken !== undefined) {
      bearerToken = snap.bearerToken.replace(/^Bearer\s+/i, '');
    }
    if (snap.headers) {
      extraHeaders = Object.fromEntries(
        Object.entries(snap.headers).map(([k, v]) => [k.toLowerCase(), v]),
      );
    }
    expiresAt = snap.expiresAt;
    captured = true;
  }

  return {
    async apply(req) {
      const expired = expiresAt !== undefined && Date.now() >= expiresAt;
      if (!captured || expired) await refresh();

      const cookieHeader = jar.toHeader();
      if (cookieHeader) req.headers['cookie'] = cookieHeader;
      if (bearerToken) req.headers['authorization'] = `Bearer ${bearerToken}`;
      if (options.csrfCookie && options.csrfHeader) {
        const csrf = jar.get(options.csrfCookie);
        if (csrf) req.headers[options.csrfHeader.toLowerCase()] = csrf;
      }
      for (const [k, v] of Object.entries(extraHeaders)) {
        req.headers[k] = v;
      }
    },
    onResponse(res) {
      jar.ingest(res.headers);
    },
    async onUnauthorized() {
      if (!refreshOn401) return false;
      await refresh();
      return true;
    },
  };
}

/**
 * Provider that reads a local JSON file containing either a Surveyor export with `localSession`
 * or a raw `{ cookies, authorization, tokenHeaders }` snapshot.
 * Uses dynamic import of `node:fs` so runtime stays browser/DOM compatible.
 */
export function localSessionFileProvider(filePath: string, host?: string): BrowserSessionProvider {
  return {
    async capture(): Promise<BrowserSessionSnapshot> {
      const fs = await import('node:fs');
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
      const sessionMap = (raw.localSession && typeof raw.localSession === 'object'
        ? (raw.localSession as Record<string, Record<string, unknown>>)
        : null);

      const entry = sessionMap
        ? (host && sessionMap[host] ? sessionMap[host] : Object.values(sessionMap)[0])
        : raw;

      if (!entry || typeof entry !== 'object') {
        throw new AuthError(`No local session data found in "${filePath}"${host ? ` for host "${host}"` : ''}.`);
      }

      const authHeader = typeof entry.authorization === 'string' ? entry.authorization : undefined;
      const bearerToken = authHeader && /^bearer\s+/i.test(authHeader) ? authHeader.replace(/^bearer\s+/i, '') : undefined;
      const mergedCookies: Record<string, string> = {
        ...((entry.setCookies as Record<string, string>) ?? {}),
        ...((entry.cookies as Record<string, string>) ?? {}),
      };
      const headers: Record<string, string> = {
        ...((entry.tokenHeaders as Record<string, string>) ?? {}),
        ...((entry.headers as Record<string, string>) ?? {}),
      };
      if (authHeader && !bearerToken) headers['authorization'] = authHeader;

      return {
        cookies: Object.keys(mergedCookies).length > 0 ? mergedCookies : undefined,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        bearerToken,
      };
    },
  };
}

/**
 * Zero-dependency adapter for Playwright `context.storageState()` or custom headless login callbacks.
 */
export function playwrightSessionProvider(
  captureFn: () => Promise<{
    cookies?: Array<{ name: string; value: string; domain?: string }>;
    headers?: Record<string, string>;
    bearerToken?: string;
    expiresAt?: number;
  }>,
  domainFilter?: string,
): BrowserSessionProvider {
  return {
    async capture(): Promise<BrowserSessionSnapshot> {
      const result = await captureFn();
      const cookies: Record<string, string> = {};
      for (const c of result.cookies ?? []) {
        if (domainFilter && c.domain && !c.domain.includes(domainFilter) && !domainFilter.includes(c.domain.replace(/^\./, ''))) {
          continue;
        }
        cookies[c.name] = c.value;
      }
      return {
        cookies: Object.keys(cookies).length > 0 ? cookies : undefined,
        headers: result.headers,
        bearerToken: result.bearerToken,
        expiresAt: result.expiresAt,
      };
    },
  };
}

async function defaultSendCdp(wsUrl: string, method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const WsCtor = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
  if (!WsCtor) {
    throw new AuthError('Native WebSocket is not available in this runtime; pass a custom sendCdp callback.');
  }
  return new Promise((resolve, reject) => {
    const ws = new WsCtor(wsUrl);
    const id = 1;
    const timer = setTimeout(() => {
      try { ws.close(); } catch { /* ignore */ }
      reject(new AuthError(`CDP command "${method}" timed out.`));
    }, 10_000);

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ id, method, params }));
    });
    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message?: string } };
        if (msg.id !== id) return;
        clearTimeout(timer);
        ws.close();
        if (msg.error) reject(new AuthError(`CDP error: ${msg.error.message ?? method}`));
        else resolve(msg.result);
      } catch (err) {
        clearTimeout(timer);
        ws.close();
        reject(err);
      }
    });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new AuthError(`Failed to connect to CDP WebSocket at ${wsUrl}.`));
    });
  });
}

/**
 * Provider that connects to an already-running Chrome/Chromium DevTools endpoint (e.g. `http://127.0.0.1:9222`)
 * and extracts authenticated cookies via `Network.getCookies`.
 */
export function cdpBrowserSessionProvider(options: {
  endpointUrl?: string;
  targetHost?: string;
  fetchImpl?: typeof fetch;
  sendCdp?: (wsUrl: string, method: string, params?: Record<string, unknown>) => Promise<unknown>;
} = {}): BrowserSessionProvider {
  const endpointUrl = (options.endpointUrl ?? 'http://127.0.0.1:9222').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const sendCdp = options.sendCdp ?? defaultSendCdp;

  return {
    async capture(): Promise<BrowserSessionSnapshot> {
      const res = await fetchImpl(`${endpointUrl}/json`);
      if (!res.ok) {
        throw new AuthError(`Could not reach Chrome DevTools endpoint at ${endpointUrl}/json (HTTP ${res.status}).`);
      }
      const targets = (await res.json()) as Array<{ type?: string; url?: string; webSocketDebuggerUrl?: string }>;
      const target =
        targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && (!options.targetHost || (t.url ?? '').includes(options.targetHost))) ??
        targets.find((t) => t.webSocketDebuggerUrl);

      if (!target?.webSocketDebuggerUrl) {
        throw new AuthError(`No debuggable browser tab found at ${endpointUrl}.`);
      }

      const cookieResult = (await sendCdp(target.webSocketDebuggerUrl, 'Network.getCookies', {
        urls: options.targetHost ? [`https://${options.targetHost}`, `http://${options.targetHost}`] : undefined,
      })) as { cookies?: Array<{ name: string; value: string }> };

      const cookies: Record<string, string> = {};
      for (const c of cookieResult?.cookies ?? []) cookies[c.name] = c.value;
      return { cookies: Object.keys(cookies).length > 0 ? cookies : undefined };
    },
  };
}
