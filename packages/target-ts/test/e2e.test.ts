import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildBlueprint } from '@surveyor-forge/core';
import { TypeScriptTarget } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../..');
const tscBin = resolve(repoRoot, 'node_modules/typescript/bin/tsc');

function writeGenerated(outDir: string, files: Array<{ path: string; content: string; overwrite: boolean }>, respectOverwrite = false) {
  for (const f of files) {
    const full = resolve(outDir, f.path);
    if (respectOverwrite && !f.overwrite) {
      try {
        readFileSync(full, 'utf8');
        continue;
      } catch {
        // file does not exist yet
      }
    }
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, f.content, 'utf8');
  }
}

test('e2e: standalone generated TS client compiles cleanly, logs in, paginates, runs flow, handles 401 re-auth, and preserves overrides', async () => {
  const fixture = JSON.parse(readFileSync(resolve(repoRoot, 'examples/helpdesk-rest.json'), 'utf8'));
  const bp = buildBlueprint(fixture, { serviceName: 'helpdesk' });
  const target = new TypeScriptTarget();
  const workDir = mkdtempSync(join(tmpdir(), 'surveyor-forge-standalone-'));

  try {
    const files = target.generate(bp, { standalone: true });
    writeGenerated(workDir, files);
    writeFileSync(
      resolve(workDir, 'package.json'),
      JSON.stringify({ name: 'generated-standalone-test', type: 'module' }),
    );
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
        },
        include: ['**/*.ts'],
      }),
    );

    // 1. Type-check and compile the generated standalone SDK with ZERO external deps
    execFileSync(process.execPath, [tscBin, '-p', resolve(workDir, 'tsconfig.json')], { stdio: 'pipe' });

    // 2. Spin up a real local HTTP mock Helpdesk server
    let loginCount = 0;
    let expiredOnce = false;
    const tickets = [
      { id: 1001, subject: 'Order delayed', status: 'open' },
      { id: 1002, subject: 'Wrong address', status: 'open' },
      { id: 1003, subject: 'Refund question', status: 'open' },
    ];
    const observedHeaders: Array<Record<string, string | string[] | undefined>> = [];

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      let rawBody = '';
      req.on('data', (chunk) => { rawBody += chunk; });
      req.on('end', () => {
        observedHeaders.push(req.headers);

        if (req.method === 'POST' && url.pathname === '/api/auth/login') {
          const body = JSON.parse(rawBody || '{}') as { email?: string; password?: string };
          if (body.email !== 'agent@helpdesk.example.com' || body.password !== 'secret123') {
            res.writeHead(401, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'invalid credentials' }));
            return;
          }
          loginCount++;
          res.writeHead(200, {
            'content-type': 'application/json',
            'set-cookie': `csrftoken=csrf-${loginCount}; Path=/; SameSite=Lax`,
          });
          res.end(JSON.stringify({ access_token: `token-${loginCount}`, user: { id: 42, name: 'Fleur Meijer' } }));
          return;
        }

        // Protected endpoints require Bearer token + CSRF header + constant header x-tenant-region
        const expectedAuth = `Bearer token-${loginCount}`;
        const expectedCsrf = `csrf-${loginCount}`;
        if (
          req.headers['authorization'] !== expectedAuth ||
          req.headers['x-csrf-token'] !== expectedCsrf ||
          req.headers['x-tenant-region'] !== 'eu-west'
        ) {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'unauthorized' }));
          return;
        }

        if (req.method === 'GET' && url.pathname === '/api/tenants/12/tickets') {
          const page = Number(url.searchParams.get('page') ?? '1');
          const limit = Number(url.searchParams.get('limit') ?? '2');
          const start = (page - 1) * limit;
          res.writeHead(200, { 'content-type': 'application/json', 'x-total-count': String(tickets.length) });
          res.end(JSON.stringify({ items: tickets.slice(start, start + limit), total: tickets.length }));
          return;
        }

        const detailMatch = /^\/api\/tenants\/12\/tickets\/(\d+)$/.exec(url.pathname);
        if (req.method === 'GET' && detailMatch) {
          if (!expiredOnce) {
            // Simulate token expiration once to verify automatic 401 re-login & retry
            expiredOnce = true;
            res.writeHead(401, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'token expired' }));
            return;
          }
          const t = tickets.find((x) => x.id === Number(detailMatch[1]));
          res.writeHead(t ? 200 : 404, { 'content-type': 'application/json' });
          res.end(JSON.stringify(t ?? { error: 'not found' }));
          return;
        }

        const closeMatch = /^\/api\/tenants\/12\/tickets\/(\d+)\/close$/.exec(url.pathname);
        if (req.method === 'POST' && closeMatch) {
          const t = tickets.find((x) => x.id === Number(closeMatch[1]));
          if (!t) {
            res.writeHead(404, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'not found' }));
            return;
          }
          t.status = 'closed';
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ id: t.id, status: t.status }));
          return;
        }

        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
      });
    });

    await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const mod = await import(pathToFileURL(resolve(workDir, 'dist/index.js')).href);
      const client = mod.createHelpdeskClient({
        baseUrl,
        credentials: { username: 'agent@helpdesk.example.com', password: 'secret123' },
      });

      // Auto-pagination across 2 pages (limit=2, total=3)
      const all: Array<{ id: number }> = [];
      for await (const item of client.tickets.listAll({ pathParams: { tenantId: 12 } }, { pageSize: 2 })) {
        all.push(item as { id: number });
      }
      assert.deepEqual(all.map((t) => t.id), [1001, 1002, 1003]);
      assert.equal(loginCount, 1);

      // Generated multi-step flow: list -> get (triggers 401 re-login!) -> close ticket
      const closed = await mod.loginAndCloseTicketFlow(client, { tenantId: 12 });
      assert.deepEqual(closed, { id: 1001, status: 'closed' });
      assert.equal(loginCount, 2, 'Expected automatic re-login on 401');
      assert.equal(expiredOnce, true);

      // Verify regeneration preserves custom/overrides.ts
      const overridePath = resolve(workDir, 'custom/overrides.ts');
      const sentinel = '// USER_CUSTOM_SENTINEL';
      writeFileSync(overridePath, `${readFileSync(overridePath, 'utf8')}\n${sentinel}\n`, 'utf8');
      writeGenerated(workDir, target.generate(bp, { standalone: true }), true);
      assert.ok(readFileSync(overridePath, 'utf8').includes(sentinel));
    } finally {
      server.close();
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('e2e: hybrid generated TS client type-checks cleanly against @surveyor-forge/runtime', () => {
  const fixture = JSON.parse(readFileSync(resolve(repoRoot, 'examples/helpdesk-rest.json'), 'utf8'));
  const bp = buildBlueprint(fixture, { serviceName: 'helpdesk' });
  const target = new TypeScriptTarget();
  const workDir = mkdtempSync(join(tmpdir(), 'surveyor-forge-hybrid-'));

  try {
    const runtimeDts = resolve(repoRoot, 'packages/runtime/dist/src/index.d.ts');
    writeGenerated(workDir, target.generate(bp, { standalone: false }));
    writeFileSync(
      resolve(workDir, 'package.json'),
      JSON.stringify({ name: 'generated-hybrid-test', type: 'module' }),
    );
    writeFileSync(
      resolve(workDir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          lib: ['ES2022', 'DOM'],
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          baseUrl: '.',
          paths: {
            '@surveyor-forge/runtime': [runtimeDts],
          },
        },
        include: ['**/*.ts'],
      }),
    );

    execFileSync(process.execPath, [tscBin, '-p', resolve(workDir, 'tsconfig.json')], { stdio: 'pipe' });
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
