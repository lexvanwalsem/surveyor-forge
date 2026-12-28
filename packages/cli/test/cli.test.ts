import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBlueprint } from '@surveyor-forge/core';
import { createUiServer, verifyBlueprint } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../..');
const binPath = resolve(repoRoot, 'packages/cli/dist/src/bin.js');
const fixturePath = resolve(repoRoot, 'examples/helpdesk-rest.json');

const run = (...args: string[]) =>
  execFileSync(process.execPath, [binPath, ...args], { encoding: 'utf8' });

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

test('createUiServer serves HTML, blueprint JSON, health check, and live overrides preview', async () => {
  const raw = JSON.parse(readFileSync(fixturePath, 'utf8'));
  const bp = buildBlueprint(raw, { serviceName: 'helpdesk' });
  const server = createUiServer(bp, { rawRecording: raw });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as { port: number };

  try {
    const html = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.text());
    assert.match(html, /Surveyor Forge/);

    const health = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json()) as { ok: boolean };
    assert.equal(health.ok, true);

    const fetched = await fetch(`http://127.0.0.1:${port}/api/blueprint`).then((r) => r.json()) as { serviceName: string };
    assert.equal(fetched.serviceName, 'helpdesk');

    const preview = await fetch(`http://127.0.0.1:${port}/api/preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ serviceName: 'renamedDesk' }),
    }).then((r) => r.json()) as { serviceName: string };
    assert.equal(preview.serviceName, 'renamedDesk');
  } finally {
    server.close();
  }
});
