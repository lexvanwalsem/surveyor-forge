import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildBlueprint } from '@surveyor-forge/core';
import { McpTarget } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../..');
const tscBin = resolve(repoRoot, 'node_modules/typescript/bin/tsc');

test('e2e: standalone MCP server compiles cleanly and handles initialize, tools/list, mutation guard, and tools/call against live server', async () => {
  const fixture = JSON.parse(readFileSync(resolve(repoRoot, 'examples/helpdesk-rest.json'), 'utf8'));
  const bp = buildBlueprint(fixture, { serviceName: 'helpdesk' });
  const target = new McpTarget();
  const workDir = mkdtempSync(join(tmpdir(), 'surveyor-forge-mcp-'));

  try {
    for (const f of target.generate(bp, { standalone: true })) {
      const full = resolve(workDir, f.path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, f.content, 'utf8');
    }
    writeFileSync(
      resolve(workDir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          lib: ['ES2022', 'DOM'],
          strict: true,
          outDir: './dist',
          rootDir: '.',
          skipLibCheck: true,
          typeRoots: [resolve(repoRoot, 'node_modules/@types')],
        },
        include: ['**/*.ts'],
      }),
    );

    execFileSync(process.execPath, [tscBin, '-p', resolve(workDir, 'tsconfig.json')], { stdio: 'pipe' });

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        if (req.method === 'POST' && url.pathname === '/api/auth/login') {
          res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'csrftoken=mcp-csrf; Path=/' });
          res.end(JSON.stringify({ access_token: 'mcp-jwt' }));
          return;
        }
        if (req.headers.authorization !== 'Bearer mcp-jwt' || req.headers['x-csrf-token'] !== 'mcp-csrf') {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'unauthorized' }));
          return;
        }
        if (req.method === 'GET' && url.pathname === '/api/tenants/12/tickets') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ items: [{ id: 1001, subject: 'Delayed order', status: 'open' }], total: 1 }));
          return;
        }
        if (req.method === 'GET' && url.pathname === '/api/tenants/12/tickets/1001') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ id: 1001, subject: 'Delayed order', status: 'open' }));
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
    });

    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as { port: number };

    try {
      const mod = await import(pathToFileURL(resolve(workDir, 'dist/index.js')).href);
      const env = {
        HELPDESK_USERNAME: 'agent@helpdesk.example.com',
        HELPDESK_PASSWORD: 'pw',
      };

      const safeHandler = mod.createMcpHandler({ baseUrl: `http://127.0.0.1:${port}`, env, allowMutations: false });
      const init = await safeHandler({ jsonrpc: '2.0', id: 1, method: 'initialize' });
      assert.equal(init.result.protocolVersion, '2024-11-05');

      const listRes = await safeHandler({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      assert.ok(listRes.result.tools.length >= 4);

      // Read-only tool works with automatic login + CSRF
      const readRes = await safeHandler({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'helpdesk_tickets_list', arguments: { pathParams: { tenantId: 12 } } },
      });
      assert.equal(readRes.result.isError, undefined);
      assert.match(readRes.result.content[0].text, /Delayed order/);

      // Mutating flow tool is blocked when allowMutations=false
      const blocked = await safeHandler({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'helpdesk_flow_login_and_close_ticket', arguments: { tenantId: 12 } },
      });
      assert.equal(blocked.result.isError, true);
      assert.match(blocked.result.content[0].text, /mutating and disabled/i);

      // With allowMutations=true the flow executes end-to-end
      const rwHandler = mod.createMcpHandler({ baseUrl: `http://127.0.0.1:${port}`, env, allowMutations: true });
      const closed = await rwHandler({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'helpdesk_flow_login_and_close_ticket', arguments: { tenantId: 12 } },
      });
      assert.equal(closed.result.isError, undefined);
      assert.deepEqual(JSON.parse(closed.result.content[0].text), { id: 1001, status: 'closed' });
    } finally {
      server.close();
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
