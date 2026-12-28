import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { buildBlueprint, renderAuthMarkdown, renderBlueprintMarkdown } from '../src/index.js';

const examplesDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../examples');
const loadExample = (name: string) => JSON.parse(readFileSync(resolve(examplesDir, name), 'utf8'));

test('buildBlueprint analyzes REST recording with path disambiguation, auth recipe, pagination, and flows', () => {
  const bp = buildBlueprint(loadExample('helpdesk-rest.json'), { serviceName: 'helpdesk' });

  assert.equal(bp.blueprintVersion, 1);
  assert.equal(bp.serviceName, 'helpdesk');
  assert.equal(bp.endpoints.length, 4);

  // Path param disambiguation for /api/tenants/{id}/tickets/{id}
  const detail = bp.endpoints.find((e) => e.key.endsWith('/tickets/{id}'));
  assert.ok(detail);
  assert.equal(detail.path, '/api/tenants/{tenantId}/tickets/{ticketId}');
  assert.deepEqual(
    detail.pathParams.map((p) => ({ name: p.name, type: p.type })),
    [
      { name: 'tenantId', type: 'number' },
      { name: 'ticketId', type: 'number' },
    ],
  );

  // Constant custom header captured on host profile
  assert.equal(bp.hosts[0].constantHeaders['x-tenant-region'], 'eu-west');

  // Pagination & rate limits
  const list = bp.endpoints.find((e) => e.key.endsWith('/tickets'));
  assert.ok(list?.pagination);
  assert.equal(list.pagination.strategy, 'page');
  assert.equal(list.pagination.pageParam, 'page');
  assert.equal(list.pagination.itemsPath, '$.items');
  assert.equal(list.pagination.totalHeader, 'x-total-count');
  assert.equal(list.rateLimit?.observedLimit, 120);

  // Auth Recipe Engine
  assert.equal(bp.auth.strategy, 'login-token-exchange');
  assert.ok(bp.auth.requiredInputs.some((i) => i.name === 'username'));
  assert.ok(bp.auth.requiredInputs.some((i) => i.name === 'password'));
  const hostAuth = bp.auth.hosts[0];
  assert.equal(hostAuth.csrfCookie, 'csrftoken');
  assert.equal(hostAuth.csrfHeader, 'x-csrf-token');
  assert.equal(hostAuth.steps.length, 1);
  assert.ok(hostAuth.steps[0].extractors.some((e) => e.source === 'json-path' && e.from === '$.access_token'));
  assert.ok(hostAuth.steps[0].extractors.some((e) => e.source === 'set-cookie' && e.from === 'csrftoken'));

  // Optional field detected on close endpoint (1/2 samples)
  const close = bp.endpoints.find((e) => e.key.endsWith('/close'));
  assert.equal(close?.requestSchema?.properties?.reason?.required, false);
  assert.equal(close?.requestSchema?.properties?.reason?.presence, 0.5);

  // Flow analysis
  assert.equal(bp.flows.length, 1);
  assert.equal(bp.flows[0].source, 'manual');
  assert.equal(bp.flows[0].calls.length, 3); // login excluded from business flow
  assert.equal(bp.flows[0].calls[1].bindings.length, 1);
  assert.equal(bp.flows[0].calls[1].bindings[0].toLocation, 'ticketId');
  assert.equal(bp.flows[0].calls[1].bindings[0].trace.level, 'heuristic');

  // Markdown reporters contain expected sections
  const authMd = renderAuthMarkdown(bp);
  assert.match(authMd, /login-token-exchange/);
  assert.match(authMd, /HELPDESK_USERNAME/);
  const bpMd = renderBlueprintMarkdown(bp);
  assert.match(bpMd, /Service Blueprint: helpdesk/);
  assert.match(bpMd, /tenantId/);
});

test('buildBlueprint classifies Odoo JSON-RPC and cookie auth gap', () => {
  const bp = buildBlueprint(loadExample('odoo-jsonrpc.json'));
  assert.equal(bp.endpoints[0].protocol, 'odoo-rpc');
  assert.equal(bp.endpoints[0].resource, 'mailMessage');
  assert.equal(bp.endpoints[0].action, 'searchRead');
  assert.equal(bp.endpoints[0].odooModel, 'mail.message');
  assert.equal(bp.endpoints[0].odooMethod, 'search_read');
  assert.equal(bp.auth.strategy, 'cookie-session');
  assert.ok(bp.auth.gaps.some((g) => /Login endpoint was not recorded/i.test(g)));
});

test('buildBlueprint classifies GraphQL and static bearer token gap', () => {
  const bp = buildBlueprint(loadExample('shop-graphql.json'));
  assert.equal(bp.endpoints[0].protocol, 'graphql');
  assert.equal(bp.endpoints[0].graphqlOperation, 'GetOrder');
  assert.equal(bp.auth.strategy, 'bearer-static');
  assert.equal(bp.auth.requiredInputs[0].name, 'bearerToken');
});

test('buildBlueprint applies overrides and supports legacy pre-v1 Surveyor exports', () => {
  const legacy = {
    started: '2026-01-01T00:00:00.000Z',
    endpoints: {
      'GET legacy.example.com/items/{id}': {
        key: 'GET legacy.example.com/items/{id}',
        method: 'GET',
        host: 'legacy.example.com',
        path: '/items/{id}',
        count: 2,
        statuses: { '200': 2 },
        timeSum: 100,
        timeMax: 60,
        query: {},
        req: null,
        res: { n: 2, types: { object: 2 }, examples: [], children: {}, items: null },
      },
    },
  };

  const bp = buildBlueprint(legacy, {
    overrides: {
      serviceName: 'customLegacy',
      baseUrls: { 'legacy.example.com': 'http://localhost:8080' },
      endpoints: {
        'GET legacy.example.com/items/{id}': {
          resource: 'catalog',
          action: 'fetchItem',
          pathParams: { itemId: { name: 'sku', type: 'string' } },
        },
      },
    },
  });

  assert.equal(bp.serviceName, 'customLegacy');
  assert.equal(bp.hosts[0].baseUrl, 'http://localhost:8080');
  assert.equal(bp.endpoints[0].resource, 'catalog');
  assert.equal(bp.endpoints[0].action, 'fetchItem');
  assert.equal(bp.endpoints[0].path, '/items/{sku}');
  assert.ok(bp.warnings.some((w) => w.code === 'LEGACY_EXPORT'));
});

test('buildBlueprint filters static assets by default and keeps them with includeStaticAssets: true', () => {
  const recording = {
    schemaVersion: 1,
    endpoints: {
      'GET app.example.com/api/data': {
        key: 'GET app.example.com/api/data',
        method: 'GET', host: 'app.example.com', path: '/api/data', type: 'Fetch',
        count: 2, statuses: { '200': 2 }, timeSum: 40, timeMax: 25, query: {}, req: null, res: null,
      },
      'GET cdn.example.com/app.js': {
        key: 'GET cdn.example.com/app.js',
        method: 'GET', host: 'cdn.example.com', path: '/app.js', type: 'Script',
        count: 1, statuses: { '200': 1 }, timeSum: 10, timeMax: 10, query: {}, req: null, res: null,
      },
      'GET cdn.example.com/logo.png': {
        key: 'GET cdn.example.com/logo.png',
        method: 'GET', host: 'cdn.example.com', path: '/logo.png', type: 'Image',
        count: 1, statuses: { '200': 1 }, timeSum: 8, timeMax: 8, query: {}, req: null, res: null,
      },
    },
  };

  const apiOnly = buildBlueprint(recording);
  assert.equal(apiOnly.endpoints.length, 1);
  assert.equal(apiOnly.source.filteredStaticEndpoints, 2);

  const withAssets = buildBlueprint(recording, { includeStaticAssets: true });
  assert.equal(withAssets.endpoints.length, 3);
  assert.equal(withAssets.source.filteredStaticEndpoints, undefined);
});
