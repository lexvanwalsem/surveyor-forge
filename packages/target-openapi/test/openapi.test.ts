import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBlueprint } from '@surveyor-forge/core';
import { OpenApiTarget, buildOpenApiSpec } from '../src/index.js';

const examplesDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../examples');
const load = (name: string) => JSON.parse(readFileSync(resolve(examplesDir, name), 'utf8'));

test('buildOpenApiSpec produces OpenAPI 3.1.0 spec with paths, schemas, security, and x-surveyor extensions', () => {
  const bp = buildBlueprint(load('helpdesk-rest.json'), { serviceName: 'helpdesk' });
  const spec = buildOpenApiSpec(bp) as {
    openapi: string;
    paths: Record<string, Record<string, Record<string, unknown>>>;
    components: { securitySchemes: Record<string, unknown> };
    'x-surveyor-auth-recipe': { strategy: string };
    'x-surveyor-flows': unknown[];
  };

  assert.equal(spec.openapi, '3.1.0');
  assert.ok(spec.paths['/api/tenants/{tenantId}/tickets']?.get);
  assert.ok(spec.paths['/api/tenants/{tenantId}/tickets/{ticketId}/close']?.post);
  assert.equal(spec.paths['/api/auth/login']?.post?.security && Array.isArray(spec.paths['/api/auth/login'].post.security), true);
  assert.ok(spec.components.securitySchemes.bearerAuth);
  assert.equal(spec['x-surveyor-auth-recipe'].strategy, 'login-token-exchange');
  assert.equal(spec['x-surveyor-flows'].length, 1);

  const files = new OpenApiTarget().generate(bp);
  assert.ok(files.some((f) => f.path === 'openapi.json'));
  assert.ok(files.some((f) => f.path === 'AUTH.md'));
});

test('OpenApiTarget handles Odoo JSON-RPC and GraphQL fixtures', () => {
  const odooSpec = buildOpenApiSpec(buildBlueprint(load('odoo-jsonrpc.json'))) as { paths: Record<string, Record<string, Record<string, unknown>>> };
  const odooOp = odooSpec.paths['/web/dataset/call_kw/mail.message/search_read']?.post;
  assert.equal(odooOp?.['x-surveyor-protocol'], 'odoo-rpc');

  const gqlSpec = buildOpenApiSpec(buildBlueprint(load('shop-graphql.json'))) as { paths: Record<string, Record<string, Record<string, unknown>>> };
  const gqlOp = gqlSpec.paths['/graphql']?.post;
  assert.equal(gqlOp?.['x-surveyor-protocol'], 'graphql');
});
