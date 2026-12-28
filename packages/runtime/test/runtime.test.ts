import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CookieJar,
  FetchTransport,
  GraphQlProtocolAdapter,
  JsonRpcProtocolAdapter,
  ServiceClient,
  apiKeyAuth,
  bearerAuth,
  cookieSessionAuth,
  loginFlowAuth,
  paginate,
} from '../src/index.js';

function jsonRes(body: unknown, status = 200, headers: Record<string, string | string[]> = {}): Response {
  const h = new Headers();
  h.set('content-type', 'application/json');
  for (const [k, v] of Object.entries(headers)) {
    if (Array.isArray(v)) for (const item of v) h.append(k, item);
    else h.set(k, v);
  }
  return new Response(JSON.stringify(body), { status, headers: h });
}

test('CookieJar parses Set-Cookie lines and builds Cookie header', () => {
  const jar = new CookieJar();
  const h = new Headers();
  h.append('set-cookie', 'sid=abc123; HttpOnly; Path=/');
  h.append('set-cookie', 'csrftoken=csrf999; SameSite=Lax; Path=/');
  jar.ingest(h);
  assert.equal(jar.get('sid'), 'abc123');
  assert.equal(jar.get('csrftoken'), 'csrf999');
  assert.equal(jar.toHeader(), 'sid=abc123; csrftoken=csrf999');
});

test('bearerAuth, apiKeyAuth, and cookieSessionAuth apply expected headers', async () => {
  const req = { method: 'GET', url: 'https://api.example/data', headers: {} as Record<string, string> };
  await bearerAuth({ token: 'tok-1' }).apply(req);
  assert.equal(req.headers['authorization'], 'Bearer tok-1');

  await apiKeyAuth({ name: 'X-Api-Key', value: 'key-2' }).apply(req);
  assert.equal(req.headers['x-api-key'], 'key-2');

  await apiKeyAuth({ name: 'api_key', value: 'q-3', in: 'query' }).apply(req);
  assert.match(req.url, /api_key=q-3/);

  const cookieAdapter = cookieSessionAuth({
    cookies: { sid: 's1', csrftoken: 'c1' },
    csrfCookie: 'csrftoken',
    csrfHeader: 'X-CSRF-Token',
  });
  await cookieAdapter.apply(req);
  assert.equal(req.headers['cookie'], 'sid=s1; csrftoken=c1');
  assert.equal(req.headers['x-csrf-token'], 'c1');
});

test('loginFlowAuth executes login + OTP step and re-authenticates once on 401', async () => {
  const seen: Array<{ url: string; headers: Record<string, string>; body?: string }> = [];
  let tokenCounter = 0;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
    const body = typeof init?.body === 'string' ? init.body : undefined;
    seen.push({ url, headers, body });

    if (url.endsWith('/login')) {
      return jsonRes({ pending: true }, 200, { 'set-cookie': 'preauth=p1; Path=/' });
    }
    if (url.endsWith('/otp')) {
      const parsed = JSON.parse(body ?? '{}') as { code?: string };
      if (parsed.code !== '123456') return jsonRes({ error: 'bad otp' }, 401);
      tokenCounter++;
      return jsonRes({ access_token: `jwt-${tokenCounter}` }, 200, { 'set-cookie': 'csrftoken=csrf-ok; Path=/' });
    }
    if (url.endsWith('/data')) {
      if (headers.authorization === 'Bearer jwt-1') return jsonRes({ error: 'expired' }, 401);
      if (headers.authorization === 'Bearer jwt-2' && headers['x-csrf-token'] === 'csrf-ok') {
        return jsonRes({ ok: true });
      }
      return jsonRes({ error: 'unauthorized' }, 401);
    }
    return jsonRes({ error: 'not found' }, 404);
  };

  const transport = new FetchTransport({ baseUrl: 'https://api.example', fetchImpl: mockFetch, maxRetries: 0 });
  const auth = loginFlowAuth({
    transport,
    credentials: { username: 'alice@example.com', password: 'pw' },
    otpProvider: async () => '123456',
    recipe: {
      strategy: 'otp-2step',
      csrfCookie: 'csrftoken',
      csrfHeader: 'x-csrf-token',
      steps: [
        {
          name: 'login',
          role: 'login',
          method: 'POST',
          path: '/login',
          inputBindings: [
            { inputName: 'username', target: 'body', location: '$.email' },
            { inputName: 'password', target: 'body', location: '$.password' },
          ],
          extractors: [{ source: 'set-cookie', from: 'preauth', target: 'cookie-jar', targetName: 'preauth' }],
        },
        {
          name: 'otp',
          role: 'otp',
          method: 'POST',
          path: '/otp',
          inputBindings: [{ inputName: 'otpCode', target: 'body', location: '$.code' }],
          extractors: [
            { source: 'json-path', from: '$.access_token', target: 'bearer-token' },
            { source: 'set-cookie', from: 'csrftoken', target: 'csrf-header', targetName: 'x-csrf-token' },
          ],
        },
      ],
    },
  });

  const client = new ServiceClient({ transport, auth });
  const data = await client.request<{ ok: boolean }>({ protocol: 'rest', method: 'GET', path: '/data' });
  assert.deepEqual(data, { ok: true });
  assert.equal(tokenCounter, 2);
});

test('JsonRpcProtocolAdapter and GraphQlProtocolAdapter encode/decode correctly', () => {
  const rpc = new JsonRpcProtocolAdapter();
  const req = rpc.encode({
    protocol: 'odoo-rpc',
    method: 'POST',
    path: '/web/dataset/call_kw',
    odooModel: 'res.partner',
    odooMethod: 'search_read',
    body: { args: [[['active', '=', true]]] },
  });
  const payload = JSON.parse(req.body!);
  assert.equal(payload.params.model, 'res.partner');
  const res = rpc.decode<Array<{ id: number }>>(
    { status: 200, statusText: 'OK', headers: new Headers({ 'content-type': 'application/json' }), text: '{"result":[{"id":7}]}', url: req.url, json: <T>() => ({ result: [{ id: 7 }] }) as T },
    req,
  );
  assert.deepEqual(res, [{ id: 7 }]);

  const gql = new GraphQlProtocolAdapter();
  const gqlReq = gql.encode({
    protocol: 'graphql',
    method: 'POST',
    path: '/graphql',
    graphqlQuery: 'query Ping { ping }',
    graphqlOperation: 'Ping',
  });
  const gqlRes = gql.decode<{ ping: string }>(
    { status: 200, statusText: 'OK', headers: new Headers({ 'content-type': 'application/json' }), text: '{"data":{"ping":"pong"}}', url: gqlReq.url, json: <T>() => ({ data: { ping: 'pong' } }) as T },
    gqlReq,
  );
  assert.deepEqual(gqlRes, { ping: 'pong' });
});

test('paginate iterates across page, cursor, and Link headers', async () => {
  // Page strategy
  const pageItems: number[] = [];
  for await (const item of paginate<number>(
    async (q) => {
      const p = Number(q.page);
      return { data: { items: p === 1 ? [1, 2] : [3] }, headers: new Headers({ 'x-total-count': '3' }) };
    },
    { strategy: 'page', pageParam: 'page', pageSizeParam: 'limit', pageSize: 2, totalHeader: 'x-total-count', itemsPath: '$.items' },
  )) {
    pageItems.push(item);
  }
  assert.deepEqual(pageItems, [1, 2, 3]);

  // Cursor strategy
  const cursorItems: string[] = [];
  for await (const item of paginate<string>(
    async (q) => {
      if (!q.cursor) return { data: { items: ['a'], nextCursor: 'c2' }, headers: new Headers() };
      return { data: { items: ['b'], nextCursor: null }, headers: new Headers() };
    },
    { strategy: 'cursor', cursorParam: 'cursor', nextCursorPath: '$.nextCursor', itemsPath: '$.items' },
  )) {
    cursorItems.push(item);
  }
  assert.deepEqual(cursorItems, ['a', 'b']);

  // Link strategy
  const linkItems: string[] = [];
  for await (const item of paginate<string>(
    async (_q, nextUrl) => {
      if (!nextUrl) {
        return { data: { items: ['x'] }, headers: new Headers({ link: '<https://api.example/items?page=2>; rel="next"' }) };
      }
      return { data: { items: ['y'] }, headers: new Headers() };
    },
    { strategy: 'link', itemsPath: '$.items' },
  )) {
    linkItems.push(item);
  }
  assert.deepEqual(linkItems, ['x', 'y']);
});

test('FetchTransport retries on 429 honoring Retry-After', async () => {
  let calls = 0;
  const transport = new FetchTransport({
    baseUrl: 'https://api.example',
    maxRetries: 1,
    retryDelayMs: 1,
    fetchImpl: async () => {
      calls++;
      if (calls === 1) return jsonRes({ error: 'rate limited' }, 429, { 'retry-after': '0' });
      return jsonRes({ ok: true }, 200);
    },
  });
  const res = await transport.send({ method: 'GET', url: '/ping', headers: {} });
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
});
