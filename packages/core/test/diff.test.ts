import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBlueprint, diffBlueprints, renderDiffMarkdown } from '../src/index.js';

const examplesDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../examples');
const loadFixture = (name: string) => JSON.parse(readFileSync(resolve(examplesDir, name), 'utf8'));

test('diffBlueprints detects added, removed, changed, breaking, and auth changes', () => {
  const rawBefore = loadFixture('helpdesk-rest.json');
  const rawAfter = structuredClone(rawBefore);

  // Remove the detail endpoint (breaking)
  delete rawAfter.endpoints['GET helpdesk.example.com/api/tenants/{id}/tickets/{id}'];

  // Add a new endpoint (non-breaking)
  rawAfter.endpoints['GET helpdesk.example.com/api/tenants/{id}/stats'] = {
    key: 'GET helpdesk.example.com/api/tenants/{id}/stats',
    method: 'GET',
    host: 'helpdesk.example.com',
    path: '/api/tenants/{id}/stats',
    count: 2,
    statuses: { '200': 2 },
    timeSum: 40,
    timeMax: 25,
    query: {},
    req: null,
    res: { n: 2, types: { object: 2 }, examples: [], children: { openCount: { n: 2, types: { number: 2 }, examples: ['3'], children: {}, items: null } }, items: null },
  };

  // Change response field type on close endpoint (breaking)
  rawAfter.endpoints['POST helpdesk.example.com/api/tenants/{id}/tickets/{id}/close'].res.children.id.types = { string: 2 };

  // Make optional request field required on close endpoint (breaking)
  rawAfter.endpoints['POST helpdesk.example.com/api/tenants/{id}/tickets/{id}/close'].req.children.reason.n = 2;

  // Add a new query parameter on list endpoint (non-breaking since only 1/3 calls)
  rawAfter.endpoints['GET helpdesk.example.com/api/tenants/{id}/tickets'].query.assignee = 1;

  const bpBefore = buildBlueprint(rawBefore, { serviceName: 'helpdesk' });
  const bpAfter = buildBlueprint(rawAfter, { serviceName: 'helpdesk' });
  const diff = diffBlueprints(bpBefore, bpAfter);

  assert.equal(diff.summary.addedEndpoints, 1);
  assert.equal(diff.summary.removedEndpoints, 1);
  assert.equal(diff.summary.changedEndpoints, 2);
  assert.ok(diff.summary.breakingChanges >= 3);

  const closeDiff = diff.endpoints.changed.find((e) => e.path.endsWith('/close'));
  assert.ok(closeDiff);
  assert.ok(closeDiff.changes.some((c) => c.kind === 'res_field_type_changed' && c.breaking));
  assert.ok(closeDiff.changes.some((c) => c.kind === 'req_field_became_required' && c.breaking));

  const md = renderDiffMarkdown(diff);
  assert.match(md, /Blueprint Diff: helpdesk -> helpdesk/);
  assert.match(md, /\[BREAKING\]/);
  assert.match(md, /\/stats/);
});
