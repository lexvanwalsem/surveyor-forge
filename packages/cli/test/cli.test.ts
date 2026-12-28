import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBlueprint } from '@surveyor-forge/core';
import { createDefaultRegistry, createUiServer, parseProtocolArgs, verifyBlueprint } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../..');
const binPath = resolve(repoRoot, 'packages/cli/dist/src/bin.js');
const fixturePath = resolve(repoRoot, 'examples/helpdesk-rest.json');

const run = (...args: string[]) =>
  execFileSync(process.execPath, [binPath, ...args], { encoding: 'utf8' });
const execFileAsync = promisify(execFile);

test('cli supports targets (ts, mcp, openapi, python), analyze, inspect, generate, and diff', () => {
  const workDir = mkdtempSync(join(tmpdir(), 'surveyor-forge-cli-'));
  try {
    const targetsOut = run('targets');
    assert.match(targetsOut, /\bts\b/);
    assert.match(targetsOut, /\bmcp\b/);
    assert.match(targetsOut, /\bopenapi\b/);
    assert.match(targetsOut, /\bpython\b/);

    const bpDir = resolve(workDir, 'bp');
    const analyzeOut = run('analyze', fixturePath, '--out', bpDir, '--name', 'helpdesk');
    assert.match(analyzeOut, /login-token-exchange/);
    assert.ok(existsSync(resolve(bpDir, 'blueprint.json')));
    assert.ok(existsSync(resolve(bpDir, 'BLUEPRINT.md')));
    assert.ok(existsSync(resolve(bpDir, 'AUTH.md')));

    const bpFile = resolve(bpDir, 'blueprint.json');
    const authInspect = run('inspect', bpFile, '--section', 'auth');
    assert.match(authInspect, /HELPDESK_USERNAME/);

    const epInspect = run('inspect', bpFile, '--endpoint', 'close', '--json');
    const ep = JSON.parse(epInspect) as { path: string };
    assert.equal(ep.path, '/api/tenants/{tenantId}/tickets/{ticketId}/close');

    // Generate all 4 targets
    const sdkDir = resolve(workDir, 'sdk');
    const genOut1 = run('generate', bpFile, '--target', 'ts', '--standalone', '--out', sdkDir);
    assert.match(genOut1, /generated\/runtime\.ts/);
    const overridesPath = resolve(sdkDir, 'custom/overrides.ts');
    writeFileSync(overridesPath, `${readFileSync(overridesPath, 'utf8')}\n// KEEP_ME\n`, 'utf8');
    const genOut2 = run('generate', bpFile, '--target', 'ts', '--standalone', '--out', sdkDir);
    assert.match(genOut2, /skip\s+custom\/overrides\.ts/);
    assert.ok(readFileSync(overridesPath, 'utf8').includes('// KEEP_ME'));

    const mcpDir = resolve(workDir, 'mcp');
    run('generate', bpFile, '--target', 'mcp', '--standalone', '--out', mcpDir);
    assert.ok(existsSync(resolve(mcpDir, 'generated/server.ts')));

    const oaDir = resolve(workDir, 'oa');
    run('generate', bpFile, '--target', 'openapi', '--out', oaDir);
    assert.ok(existsSync(resolve(oaDir, 'openapi.json')));

    const pyDir = resolve(workDir, 'py');
    run('generate', bpFile, '--target', 'python', '--out', pyDir);
    assert.ok(existsSync(resolve(pyDir, 'helpdesk/client.py')));

    // Diff detects breaking change and exits with code 2 when --fail-on-breaking is set
    const changed = JSON.parse(readFileSync(fixturePath, 'utf8'));
    delete changed.endpoints['GET helpdesk.example.com/api/tenants/{id}/tickets/{id}'];
    const changedPath = resolve(workDir, 'changed.json');
    writeFileSync(changedPath, JSON.stringify(changed));
    const diffMdPath = resolve(workDir, 'diff.md');
    const res = spawnSync(process.execPath, [binPath, 'diff', fixturePath, changedPath, '--out', diffMdPath, '--fail-on-breaking'], { encoding: 'utf8' });
    assert.equal(res.status, 2);
    assert.match(res.stdout, /BREAKING/);
    assert.ok(existsSync(diffMdPath));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('verifyBlueprint tests live endpoints with localSession, mutation safety, and schema validation', async () => {
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
  fixture.localSession = {
    'helpdesk.example.com': {
      authorization: 'Bearer live-local-token',
      cookies: { csrftoken: 'live-csrf' },
      tokenHeaders: { 'x-csrf-token': 'live-csrf' },
    },
  };
  const bp = buildBlueprint(fixture, { serviceName: 'helpdesk' });

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.headers.authorization !== 'Bearer live-local-token' || req.headers['x-csrf-token'] !== 'live-csrf') {
      res.writeHead(401);
      res.end('{}');
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/tenants/12/tickets') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: [{ id: 1001, subject: 'Hi', status: 'open' }], total: 1 }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/tenants/12/tickets/1001') {
      // Deliberately omit required `subject` field to test schema issue detection
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 1001, status: 'open' }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/tenants/12/tickets/1001/close') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 1001, status: 'closed' }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as { port: number };
  try {
    const safeReport = await verifyBlueprint(bp, { baseUrl: `http://127.0.0.1:${port}`, useLocalSession: true });
    assert.equal(safeReport.passed, 2);
    assert.equal(safeReport.failed, 0);
    assert.equal(safeReport.skipped, 2); // login + close (mutating)
    const detail = safeReport.results.find((r) => r.path.endsWith('/{ticketId}'));
    assert.ok(detail?.schemaIssues.some((i) => i.includes('subject')));

    const mutReport = await verifyBlueprint(bp, { baseUrl: `http://127.0.0.1:${port}`, useLocalSession: true, allowMutations: true });
    assert.equal(mutReport.passed, 3);
    assert.equal(mutReport.failed, 0);
  } finally {
    server.close();
  }
});

test('createUiServer supports empty start, drag-drop /api/load, /api/preview, /api/generate, and /api/verify', async () => {
  const raw = JSON.parse(readFileSync(fixturePath, 'utf8'));
  raw.localSession = {
    'helpdesk.example.com': {
      authorization: 'Bearer studio-tok',
      cookies: { csrftoken: 'studio-csrf' },
      tokenHeaders: { 'x-csrf-token': 'studio-csrf' },
    },
  };
  const uiServer = createUiServer(null, { registry: createDefaultRegistry() });
  const mockApi = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/api/tenants/12/tickets') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: [{ id: 1, subject: 'Studio test', status: 'open' }], total: 1 }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/tenants/12/tickets/1001') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 1001, subject: 'Studio detail', status: 'open' }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });

  const workDir = mkdtempSync(join(tmpdir(), 'sf-studio-e2e-'));
  const receivedWebhooks: Array<{ headers: Record<string, string | string[] | undefined>; body: Record<string, unknown> }> = [];
  const webhookServer = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      receivedWebhooks.push({ headers: req.headers, body: JSON.parse(body || '{}') as Record<string, unknown> });
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ accepted: true }));
    });
  });

  await new Promise<void>((r) => uiServer.listen(0, '127.0.0.1', () => r()));
  await new Promise<void>((r) => mockApi.listen(0, '127.0.0.1', () => r()));
  await new Promise<void>((r) => webhookServer.listen(0, '127.0.0.1', () => r()));
  const { port } = uiServer.address() as { port: number };
  const apiPort = (mockApi.address() as { port: number }).port;
  const whPort = (webhookServer.address() as { port: number }).port;

  try {
    const health = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json()) as {
      ok: boolean;
      uiVersion: string;
      serviceName: string | null;
      blueprintRevision: number;
      endpointCount: number;
    };
    assert.deepEqual(health, { ok: true, uiVersion: '0.4.0', serviceName: null, blueprintRevision: 0, endpointCount: 0 });

    const html = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.text());
    assert.match(html, /Surveyor Forge/);
    assert.match(html, /Integration Builder/);
    assert.match(html, /SDK Map/);
    assert.match(html, /sitepill/);
    assert.match(html, /appendSafe\(/);
    assert.doesNotMatch(html, /id="liveBadge"/);
    assert.match(html, /Turn Surveyor traffic into working integrations/);
    assert.match(html, /mpill/);

    // CORS & Private Network Access preflight for Surveyor Chrome extension bridge
    const preflight = await fetch(`http://127.0.0.1:${port}/api/load`, { method: 'OPTIONS' });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true');

    const empty = await fetch(`http://127.0.0.1:${port}/api/blueprint`);
    assert.equal(empty.status, 204);

    const loaded = await fetch(`http://127.0.0.1:${port}/api/load`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(raw),
    }).then((r) => r.json()) as { serviceName: string };
    assert.equal(loaded.serviceName, 'helpdesk');

    const healthAfterLoad = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json()) as {
      blueprintRevision: number;
      endpointCount: number;
    };
    assert.equal(healthAfterLoad.blueprintRevision, 1);
    assert.ok(healthAfterLoad.endpointCount > 0);

    const preview = await fetch(`http://127.0.0.1:${port}/api/preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ serviceName: 'renamedDesk' }),
    }).then((r) => r.json()) as { serviceName: string };
    assert.equal(preview.serviceName, 'renamedDesk');

    const gen = await fetch(`http://127.0.0.1:${port}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target: 'mcp', standalone: true }),
    }).then((r) => r.json()) as { files: Array<{ path: string }> };
    assert.ok(gen.files.some((f) => f.path === 'generated/server.ts'));

    // Direct write to project folder (returns ready-to-paste MCP client config)
    const mcpOutDir = resolve(workDir, 'mcp-dest');
    const disk1 = await fetch(`http://127.0.0.1:${port}/api/export/disk`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target: 'mcp', standalone: true, outDir: mcpOutDir }),
    }).then((r) => r.json()) as { written: string[]; skipped: string[]; mcpConfig?: { mcpServers: Record<string, unknown> } };
    assert.ok(disk1.written.includes('generated/server.ts'));
    assert.ok(disk1.mcpConfig?.mcpServers.renamed_desk);

    // Re-exporting preserves overwrite:false files
    const disk2 = await fetch(`http://127.0.0.1:${port}/api/export/disk`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target: 'mcp', standalone: true, outDir: mcpOutDir }),
    }).then((r) => r.json()) as { skipped: string[] };
    assert.ok(disk2.skipped.includes('index.ts'));

    // Push OpenAPI payload to webhook from Studio UI
    const whRes = await fetch(`http://127.0.0.1:${port}/api/export/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url: `http://127.0.0.1:${whPort}/import`,
        format: 'openapi',
        headers: { authorization: 'Bearer wh-secret' },
      }),
    }).then((r) => r.json()) as { ok: boolean; status: number };
    assert.equal(whRes.ok, true);
    assert.equal(whRes.status, 201);
    assert.equal(receivedWebhooks[0].headers.authorization, 'Bearer wh-secret');
    assert.equal(receivedWebhooks[0].body.openapi, '3.1.0');

    // Push bundle via CLI `push` (async so local webhookServer on this event loop can respond)
    const { stdout: pushOut } = await execFileAsync(process.execPath, [
      binPath, 'push', fixturePath, '--to', `http://127.0.0.1:${whPort}/cli-import`, '--format', 'bundle', '--target', 'ts', '--header', 'X-Source: cli-test',
    ]);
    assert.match(pushOut, /HTTP 201/);
    assert.equal(receivedWebhooks[1].headers['x-source'], 'cli-test');
    assert.ok(Array.isArray(receivedWebhooks[1].body.files));

    const verified = await fetch(`http://127.0.0.1:${port}/api/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ baseUrl: `http://127.0.0.1:${apiPort}`, useLocalSession: true }),
    }).then((r) => r.json()) as { passed: number; failed: number };
    assert.equal(verified.passed, 2);
    assert.equal(verified.failed, 0);
  } finally {
    uiServer.closeAllConnections?.();
    mockApi.closeAllConnections?.();
    webhookServer.closeAllConnections?.();
    uiServer.close();
    mockApi.close();
    webhookServer.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('parseProtocolArgs converts surveyor-forge:// URLs into studio CLI args', () => {
  assert.deepEqual(parseProtocolArgs('surveyor-forge://start?no-open'), ['studio', '--no-open']);
  assert.deepEqual(
    parseProtocolArgs('surveyor-forge://start?port=4200&host=127.0.0.1&open=false'),
    ['studio', '--host', '127.0.0.1', '--port', '4200', '--no-open'],
  );
});

test('verifyBlueprint isolates multi-host requests and does not leak primary Bearer token to secondary hosts', async () => {
  const seenPrimary: string[] = [];
  const seenSecondary: string[] = [];
  const bp = buildBlueprint({
    schemaVersion: 1,
    endpoints: {
      'GET api.primary.test/v1/items': {
        key: 'GET api.primary.test/v1/items',
        method: 'GET', host: 'api.primary.test', path: '/v1/items', type: 'Fetch',
        count: 1, statuses: { '200': 1 }, timeSum: 10, timeMax: 10, query: {},
        auth: { bearer: 1 }, req: null, res: null,
      },
      'GET cdn.secondary.test/v1/public': {
        key: 'GET cdn.secondary.test/v1/public',
        method: 'GET', host: 'cdn.secondary.test', path: '/v1/public', type: 'Fetch',
        count: 1, statuses: { '200': 1 }, timeSum: 10, timeMax: 10, query: {},
        req: null, res: null,
      },
    },
    localSession: {
      'api.primary.test': { authorization: 'Bearer super-secret-primary-token' },
    },
  }, { serviceName: 'multi' });

  const report = await verifyBlueprint(bp, {
    useLocalSession: true,
    fetchImpl: async (input, init) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get('authorization') ?? '';
      if (url.startsWith('https://api.primary.test/')) {
        seenPrimary.push(auth);
        return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.startsWith('https://cdn.secondary.test/')) {
        seenSecondary.push(auth);
        return new Response('{"public":true}', { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    },
  });

  assert.equal(report.passed, 2);
  assert.equal(report.failed, 0);
  assert.deepEqual(seenPrimary, ['Bearer super-secret-primary-token']);
  assert.deepEqual(seenSecondary, ['']);
});
