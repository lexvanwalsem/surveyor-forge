import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  browserSessionAuth,
  cdpBrowserSessionProvider,
  localSessionFileProvider,
  playwrightSessionProvider,
} from '../src/index.js';

test('browserSessionAuth captures Playwright-style session, applies CSRF, and refreshes on 401', async () => {
  let calls = 0;
  const provider = playwrightSessionProvider(async () => {
    calls++;
    return {
      cookies: [
        { name: 'sid', value: `sid-${calls}`, domain: 'app.example.com' },
        { name: 'csrftoken', value: `csrf-${calls}`, domain: '.example.com' },
        { name: 'other', value: 'skip', domain: 'unrelated.org' },
      ],
      bearerToken: `tok-${calls}`,
    };
  }, 'app.example.com');

  const auth = browserSessionAuth({
    provider,
    csrfCookie: 'csrftoken',
    csrfHeader: 'X-CSRF-Token',
  });

  const req1 = { method: 'GET', url: 'https://app.example.com/me', headers: {} as Record<string, string> };
  await auth.apply(req1);
  assert.equal(req1.headers.cookie, 'sid=sid-1; csrftoken=csrf-1');
  assert.equal(req1.headers['x-csrf-token'], 'csrf-1');
  assert.equal(req1.headers.authorization, 'Bearer tok-1');
  assert.equal(calls, 1);

  const refreshed = await auth.onUnauthorized!({
    req: req1,
    res: { status: 401, statusText: 'Unauthorized', headers: new Headers(), text: '', url: req1.url, json: <T>() => ({}) as T },
  });
  assert.equal(refreshed, true);
  assert.equal(calls, 2);

  const req2 = { method: 'GET', url: 'https://app.example.com/me', headers: {} as Record<string, string> };
  await auth.apply(req2);
  assert.equal(req2.headers.cookie, 'sid=sid-2; csrftoken=csrf-2');
  assert.equal(req2.headers.authorization, 'Bearer tok-2');
});

test('localSessionFileProvider reads Surveyor localSession export cleanly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sf-session-'));
  try {
    const file = join(dir, 'recording.json');
    writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        localSession: {
          'api.example.com': {
            authorization: 'Bearer local-jwt',
            cookies: { sid: 's-123' },
            tokenHeaders: { 'x-api-key': 'k-456' },
          },
        },
      }),
    );
    const snap = await localSessionFileProvider(file, 'api.example.com').capture();
    assert.equal(snap.bearerToken, 'local-jwt');
    assert.deepEqual(snap.cookies, { sid: 's-123' });
    assert.deepEqual(snap.headers, { 'x-api-key': 'k-456' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cdpBrowserSessionProvider extracts cookies via CDP target list', async () => {
  const provider = cdpBrowserSessionProvider({
    endpointUrl: 'http://127.0.0.1:9222',
    targetHost: 'app.example.com',
    fetchImpl: async () =>
      new Response(
        JSON.stringify([{ type: 'page', url: 'https://app.example.com/home', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1' }]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    sendCdp: async (_wsUrl, method) => {
      assert.equal(method, 'Network.getCookies');
      return { cookies: [{ name: 'session', value: 'cdp-cookie-1' }] };
    },
  });

  const snap = await provider.capture();
  assert.deepEqual(snap.cookies, { session: 'cdp-cookie-1' });
});
