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

test('buildBlueprint filters OPTIONS, CDN manifest/i18n JSON, and HTML documents while detecting ABP pagination', () => {
  const recording = {
    schemaVersion: 1,
    endpoints: {
      'GET club.example.nl/api/v1/teams': {
        key: 'GET club.example.nl/api/v1/teams',
        method: 'GET', host: 'club.example.nl', path: '/api/v1/teams', type: 'Fetch',
        count: 2, statuses: { '200': 2 }, timeSum: 40, timeMax: 25,
        query: { skipCount: 2, maxResultCount: 2 },
        queryExamples: { skipCount: ['0', '30'], maxResultCount: ['30'] },
        resTypes: { 'application/json': 2 },
        req: null,
        res: {
          n: 2, types: { object: 2 }, examples: [],
          children: {
            items: { n: 2, types: { array: 2 }, examples: [], children: {}, items: { n: 2, types: { object: 2 }, examples: [], children: {}, items: null } },
            totalCount: { n: 2, types: { number: 2 }, examples: ['42'], children: {}, items: null },
          },
          items: null,
        },
        auth: { 'Bearer (JWT)': 2 },
      },
      'OPTIONS club.example.nl/api/v1/teams': {
        key: 'OPTIONS club.example.nl/api/v1/teams',
        method: 'OPTIONS', host: 'club.example.nl', path: '/api/v1/teams', type: 'XHR',
        count: 1, statuses: { '204': 1 }, timeSum: 5, timeMax: 5, query: {}, req: null, res: null,
      },
      'GET cdn.example.io/spas/core/production/client-discovery.json': {
        key: 'GET cdn.example.io/spas/core/production/client-discovery.json',
        method: 'GET', host: 'cdn.example.io', path: '/spas/core/production/client-discovery.json', type: 'Fetch',
        count: 1, statuses: { '200': 1 }, timeSum: 10, timeMax: 10, query: {}, req: null, res: null,
      },
      'GET cdn.example.io/spas/finance/assets/i18n/nl-NL.json': {
        key: 'GET cdn.example.io/spas/finance/assets/i18n/nl-NL.json',
        method: 'GET', host: 'cdn.example.io', path: '/spas/finance/assets/i18n/nl-NL.json', type: 'Fetch',
        count: 1, statuses: { '200': 1 }, timeSum: 10, timeMax: 10, query: {}, req: null, res: null,
      },
      'GET club.example.nl/Account/2fa/LoginWith2fa': {
        key: 'GET club.example.nl/Account/2fa/LoginWith2fa',
        method: 'GET', host: 'club.example.nl', path: '/Account/2fa/LoginWith2fa', type: 'Document',
        count: 1, statuses: { '200': 1 }, timeSum: 50, timeMax: 50, query: {},
        resTypes: { 'text/html': 1 }, req: null, res: null,
        samples: [{ url: 'https://club.example.nl/Account/2fa/LoginWith2fa', status: 200, timeMs: 50, resText: '<form><input name="Input.TwoFactorCode" /></form>' }],
      },
    },
  };

  const bp = buildBlueprint(recording);
  assert.equal(bp.endpoints.length, 1);
  assert.equal(bp.hosts.length, 1);
  assert.equal(bp.hosts[0].host, 'club.example.nl');
  assert.equal(bp.source.filteredStaticEndpoints, 4);

  // ABP pagination detected
  assert.equal(bp.endpoints[0].pagination?.strategy, 'offset');
  assert.equal(bp.endpoints[0].pagination?.offsetParam, 'skipCount');
  assert.equal(bp.endpoints[0].pagination?.limitParam, 'maxResultCount');
  assert.equal(bp.endpoints[0].pagination?.itemsPath, '$.items');
  assert.equal(bp.endpoints[0].pagination?.totalPath, '$.totalCount');

  // Bare GET 2FA page must NOT become an executable auth step
  assert.equal(bp.auth.strategy, 'bearer-static');
  assert.equal(bp.auth.hosts[0].steps.length, 0);
  assert.ok(bp.auth.gaps.some((g) => /2FA form page/i.test(g)));
});

test('buildBlueprint analyzes complete 5-step ASP.NET Core login + CSRF + 302 + TOTP 2FA + meta bearer token flow', () => {
  const recording = {
    schemaVersion: 1,
    endpoints: {
      'GET portal.example.nl/Account/Login': {
        key: 'GET portal.example.nl/Account/Login',
        method: 'GET', host: 'portal.example.nl', path: '/Account/Login', type: 'Document',
        count: 1, statuses: { '200': 1 }, timeSum: 20, timeMax: 20, query: { ReturnUrl: 1 },
        resTypes: { 'text/html': 1 }, setCookies: { '.AspNetCore.Antiforgery': 1 },
        req: null, res: null,
        samples: [{
          url: 'https://portal.example.nl/Account/Login?ReturnUrl=%2FAccount%2F', status: 200, timeMs: 20,
          resText: '<form><input name="__RequestVerificationToken" type="hidden" value="[redacted-token]" /></form>',
        }],
      },
      'POST portal.example.nl/Account/Login': {
        key: 'POST portal.example.nl/Account/Login',
        method: 'POST', host: 'portal.example.nl', path: '/Account/Login', type: 'Document',
        count: 1, statuses: { '302': 1 }, timeSum: 80, timeMax: 80, query: {},
        reqTypes: { 'application/x-www-form-urlencoded': 1 },
        setCookies: { 'Identity.TwoFactorUserId': 1 },
        req: {
          n: 1, types: { object: 1 }, examples: [], items: null,
          children: {
            __RequestVerificationToken: { n: 1, types: { string: 1 }, examples: ['[redacted]'], children: {}, items: null },
            Login: { n: 1, types: { string: 1 }, examples: ['user@example.nl'], children: {}, items: null },
            Password: { n: 1, types: { string: 1 }, examples: ['[redacted]'], children: {}, items: null },
            RememberMe: { n: 1, types: { string: 1 }, examples: ['false'], children: {}, items: null },
          },
        },
        res: null,
        samples: [{
          url: 'https://portal.example.nl/Account/Login', status: 302, timeMs: 80,
          req: { __RequestVerificationToken: '[redacted]', Login: 'user@example.nl', Password: '[redacted]', RememberMe: 'false' },
        }],
      },
      'GET portal.example.nl/Account/2fa/LoginWith2fa': {
        key: 'GET portal.example.nl/Account/2fa/LoginWith2fa',
        method: 'GET', host: 'portal.example.nl', path: '/Account/2fa/LoginWith2fa', type: 'Document',
        count: 1, statuses: { '200': 1 }, timeSum: 25, timeMax: 25, query: {},
        resTypes: { 'text/html': 1 }, req: null, res: null,
        samples: [{
          url: 'https://portal.example.nl/Account/2fa/LoginWith2fa', status: 200, timeMs: 25,
          resText: '<form><input name="__RequestVerificationToken" type="hidden" value="[redacted-token]" /><input name="Input.TwoFactorCode" /></form>',
        }],
      },
      'POST portal.example.nl/Account/2fa/LoginWith2fa': {
        key: 'POST portal.example.nl/Account/2fa/LoginWith2fa',
        method: 'POST', host: 'portal.example.nl', path: '/Account/2fa/LoginWith2fa', type: 'Document',
        count: 1, statuses: { '302': 1 }, timeSum: 90, timeMax: 90, query: {},
        reqTypes: { 'application/x-www-form-urlencoded': 1 },
        setCookies: { '.AspNetCore.Identity.Application': 1 },
        req: {
          n: 1, types: { object: 1 }, examples: [], items: null,
          children: {
            __RequestVerificationToken: { n: 1, types: { string: 1 }, examples: ['[redacted]'], children: {}, items: null },
            'Input.TwoFactorCode': { n: 1, types: { string: 1 }, examples: ['[redacted]'], children: {}, items: null },
            RememberMe: { n: 1, types: { string: 1 }, examples: ['false'], children: {}, items: null },
          },
        },
        res: null,
        samples: [{
          url: 'https://portal.example.nl/Account/2fa/LoginWith2fa', status: 302, timeMs: 90,
          req: { __RequestVerificationToken: '[redacted]', 'Input.TwoFactorCode': '[redacted]', RememberMe: 'false' },
        }],
      },
      'GET portal.example.nl/Account/': {
        key: 'GET portal.example.nl/Account/',
        method: 'GET', host: 'portal.example.nl', path: '/Account/', type: 'Document',
        count: 1, statuses: { '200': 1 }, timeSum: 40, timeMax: 40, query: {},
        resTypes: { 'text/html': 1 }, req: null, res: null,
        samples: [{
          url: 'https://portal.example.nl/Account/', status: 200, timeMs: 40,
          resText: "<html><head><meta name='spas:token' content='[redacted-token]' /></head></html>",
        }],
      },
      'GET portal.example.nl/foys/api/v1/account/current-user': {
        key: 'GET portal.example.nl/foys/api/v1/account/current-user',
        method: 'GET', host: 'portal.example.nl', path: '/foys/api/v1/account/current-user', type: 'Fetch',
        count: 1, statuses: { '200': 1 }, timeSum: 40, timeMax: 40, query: {},
        auth: { 'Bearer (JWT)': 1 }, cookies: { '.AspNetCore.Identity.Application': 1 },
        resTypes: { 'application/json': 1 }, req: null, res: null,
      },
    },
  };

  const bp = buildBlueprint(recording, { serviceName: 'portal' });
  assert.equal(bp.auth.strategy, 'otp-2step');
  assert.deepEqual(
    bp.auth.hosts[0].steps.map((s) => `${s.role}:${s.method}:${s.path.split('?')[0]}`),
    [
      'csrf:GET:/Account/Login',
      'login:POST:/Account/Login',
      'csrf:GET:/Account/2fa/LoginWith2fa',
      'otp:POST:/Account/2fa/LoginWith2fa',
      'token-page:GET:/Account/',
    ],
  );
  assert.equal(bp.auth.hosts[0].steps[1].redirect, 'manual');
  assert.equal(bp.auth.hosts[0].steps[3].redirect, 'manual');
  assert.ok(bp.auth.hosts[0].steps[4].extractors.some((e) => e.source === 'html-meta' && e.from === 'spas:token' && e.target === 'bearer-token'));
  assert.ok(bp.auth.requiredInputs.some((i) => i.name === 'totpSecret' && i.envVar === 'PORTAL_TOTP_SECRET'));
  assert.ok(!bp.auth.requiredInputs.some((i) => i.name === '__RequestVerificationToken'));
  const apiEndpoints = bp.endpoints.filter((e) => !e.isAuthEndpoint);
  assert.equal(apiEndpoints.length, 1);
  assert.equal(apiEndpoints[0].path, '/foys/api/v1/account/current-user');
});

test('buildBlueprint names REST view/lookup suffixes cleanly and disambiguates collisions by path segment', () => {
  const ep = (method: string, path: string) => ({
    key: `${method} api.example.nl${path}`,
    method,
    host: 'api.example.nl',
    path,
    type: 'Fetch',
    count: 1,
    statuses: { '200': 1 },
    timeSum: 20,
    timeMax: 20,
    query: {},
    resTypes: { 'application/json': 1 },
    req: null,
    res: null,
  });

  const bp = buildBlueprint({
    schemaVersion: 1,
    endpoints: {
      'GET api.example.nl/competition/management-api/v1/disciplines/lookup': ep('GET', '/competition/management-api/v1/disciplines/lookup'),
      'GET api.example.nl/finance/management-api/v1/background-jobs/last': ep('GET', '/finance/management-api/v1/background-jobs/last'),
      'GET api.example.nl/finance/foys-api/invoices/types': ep('GET', '/finance/foys-api/invoices/types'),
      'GET api.example.nl/foys/api/v1/management/lookups/seasons': ep('GET', '/foys/api/v1/management/lookups/seasons'),
      'GET api.example.nl/foys/api/v1/management/dashboard/configuration': ep('GET', '/foys/api/v1/management/dashboard/configuration'),
      'GET api.example.nl/competition/management-api/v1/seasons': ep('GET', '/competition/management-api/v1/seasons'),
      'GET api.example.nl/finance/management-api/v1/seasons': ep('GET', '/finance/management-api/v1/seasons'),
    },
  });

  const ids = new Set(bp.endpoints.map((e) => e.id));
  assert.ok(ids.has('disciplines.lookup'));
  assert.ok(ids.has('backgroundJobs.last'));
  assert.ok(ids.has('invoices.types'));
  assert.ok(ids.has('seasons.lookup'));
  assert.ok(ids.has('dashboard.configuration'));
  assert.ok(ids.has('seasons.list'));
  assert.ok(ids.has('seasons.listFinance'));
  assert.ok(!ids.has('seasons.list2'));
});

test('buildBlueprint prunes unlinked detected GET bursts, remaps indices, and deduplicates repeated flows', () => {
  const mkEp = (method: string, path: string) => ({
    key: `${method} api.example.nl${path}`,
    method,
    host: 'api.example.nl',
    path,
    type: 'Fetch',
    count: 2,
    statuses: { '200': 2 },
    timeSum: 40,
    timeMax: 20,
    query: {},
    resTypes: { 'application/json': 2 },
    req: null,
    res: null,
  });

  const recording = {
    schemaVersion: 1,
    endpoints: {
      'GET api.example.nl/v1/noise-a': mkEp('GET', '/v1/noise-a'),
      'GET api.example.nl/v1/noise-b': mkEp('GET', '/v1/noise-b'),
      'GET api.example.nl/v1/teams': mkEp('GET', '/v1/teams'),
      'GET api.example.nl/v1/teams/{id}': mkEp('GET', '/v1/teams/{id}'),
    },
    steps: [],
    navs: [],
    calls: [
      // Burst 1: unlinked parallel GETs -> must emit 0 flows
      { n: 1, at: 1000, s: 990, step: null, key: 'GET api.example.nl/v1/noise-a', status: 200, timeMs: 10, type: 'Fetch' },
      { n: 2, at: 1050, s: 1010, step: null, key: 'GET api.example.nl/v1/noise-b', status: 200, timeMs: 40, type: 'Fetch' },
      // Burst 2: mixed noise + chained producer -> consumer
      { n: 3, at: 5000, s: 4990, step: null, key: 'GET api.example.nl/v1/noise-a', status: 200, timeMs: 10, type: 'Fetch' },
      { n: 4, at: 5100, s: 5050, step: null, key: 'GET api.example.nl/v1/teams', status: 200, timeMs: 50, type: 'Fetch' },
      { n: 5, at: 5200, s: 5150, step: null, key: 'GET api.example.nl/v1/teams/{id}', status: 200, timeMs: 50, type: 'Fetch' },
      { n: 6, at: 5250, s: 5210, step: null, key: 'GET api.example.nl/v1/noise-b', status: 200, timeMs: 40, type: 'Fetch' },
      // Burst 3: identical detected flow -> must deduplicate
      { n: 7, at: 10100, s: 10050, step: null, key: 'GET api.example.nl/v1/teams', status: 200, timeMs: 50, type: 'Fetch' },
      { n: 8, at: 10200, s: 10150, step: null, key: 'GET api.example.nl/v1/teams/{id}', status: 200, timeMs: 50, type: 'Fetch' },
    ],
    chains: [
      {
        from: { key: 'GET api.example.nl/v1/teams', path: '$.items[].id' },
        to: { key: 'GET api.example.nl/v1/teams/{id}', where: 'path' },
        count: 2,
        example: '42',
        pairs: [[4, 5], [7, 8]],
      },
    ],
  };

  const bp = buildBlueprint(recording);
  assert.equal(bp.flows.length, 1);
  assert.equal(bp.flows[0].calls.length, 2);
  assert.equal(bp.flows[0].calls[0].path, '/v1/teams');
  assert.equal(bp.flows[0].calls[0].index, 0);
  assert.equal(bp.flows[0].calls[1].path, '/v1/teams/{teamId}');
  assert.equal(bp.flows[0].calls[1].index, 1);
  assert.equal(bp.flows[0].calls[1].bindings[0].fromCallIndex, 0);
});
