import type { Blueprint, EndpointSpec, SchemaNode } from '../types/blueprint.js';

export type ChangeKind =
  | 'protocol'
  | 'path'
  | 'pagination'
  | 'query_added'
  | 'query_removed'
  | 'query_type_changed'
  | 'req_field_added'
  | 'req_field_removed'
  | 'req_field_type_changed'
  | 'req_field_became_required'
  | 'res_field_added'
  | 'res_field_removed'
  | 'res_field_type_changed'
  | 'res_field_became_optional'
  | 'auth_strategy'
  | 'auth_input_added'
  | 'auth_input_removed'
  | 'auth_csrf_changed';

export interface DiffChange {
  kind: ChangeKind;
  path?: string;
  before?: string;
  after?: string;
  breaking: boolean;
  message: string;
}

export interface EndpointDiff {
  key: string;
  method: string;
  path: string;
  changes: DiffChange[];
}

export interface FlowDiff {
  name: string;
  status: 'added' | 'removed' | 'changed';
  message: string;
}

export interface BlueprintDiff {
  beforeService: string;
  afterService: string;
  summary: {
    addedEndpoints: number;
    removedEndpoints: number;
    changedEndpoints: number;
    breakingChanges: number;
    authChanged: boolean;
    flowsChanged: number;
  };
  endpoints: {
    added: Array<{ key: string; method: string; path: string; id: string }>;
    removed: Array<{ key: string; method: string; path: string; id: string; breaking: true }>;
    changed: EndpointDiff[];
  };
  auth: DiffChange[];
  flows: FlowDiff[];
}

function schemaTypeSig(node: SchemaNode): string {
  const parts = [...node.types].sort();
  if (node.nullable && !parts.includes('null')) parts.push('null');
  return parts.join('|') || 'unknown';
}

function diffSchema(
  before: SchemaNode | undefined,
  after: SchemaNode | undefined,
  side: 'req' | 'res',
  path: string,
  out: DiffChange[],
): void {
  if (!before && !after) return;
  if (!before && after) {
    if (path !== '$') {
      const breaking = side === 'req' && after.required;
      out.push({
        kind: side === 'req' ? 'req_field_added' : 'res_field_added',
        path,
        after: schemaTypeSig(after),
        breaking,
        message: `${side === 'req' ? 'Request' : 'Response'} field ${path} added (${schemaTypeSig(after)}${after.required ? ', required' : ''}).`,
      });
    }
    return;
  }
  if (before && !after) {
    if (path !== '$') {
      out.push({
        kind: side === 'req' ? 'req_field_removed' : 'res_field_removed',
        path,
        before: schemaTypeSig(before),
        breaking: side === 'res',
        message: `${side === 'req' ? 'Request' : 'Response'} field ${path} removed.`,
      });
    }
    return;
  }

  const b = before!;
  const a = after!;
  const bSig = schemaTypeSig(b);
  const aSig = schemaTypeSig(a);
  if (bSig !== aSig) {
    out.push({
      kind: side === 'req' ? 'req_field_type_changed' : 'res_field_type_changed',
      path,
      before: bSig,
      after: aSig,
      breaking: true,
      message: `${side === 'req' ? 'Request' : 'Response'} field ${path} type changed from ${bSig} to ${aSig}.`,
    });
    return;
  }

  if (path !== '$') {
    if (side === 'req' && !b.required && a.required) {
      out.push({
        kind: 'req_field_became_required',
        path,
        before: 'optional',
        after: 'required',
        breaking: true,
        message: `Request field ${path} became required.`,
      });
    }
    if (side === 'res' && b.required && !a.required) {
      out.push({
        kind: 'res_field_became_optional',
        path,
        before: 'required',
        after: 'optional',
        breaking: true,
        message: `Response field ${path} became optional.`,
      });
    }
  }

  const keys = new Set([
    ...Object.keys(b.properties ?? {}),
    ...Object.keys(a.properties ?? {}),
  ]);
  for (const k of [...keys].sort()) {
    diffSchema(b.properties?.[k], a.properties?.[k], side, `${path}.${k}`, out);
  }
  if (b.items || a.items) {
    diffSchema(b.items, a.items, side, `${path}[]`, out);
  }
}

function diffEndpointPair(b: EndpointSpec, a: EndpointSpec): DiffChange[] {
  const changes: DiffChange[] = [];

  if (b.protocol !== a.protocol) {
    changes.push({
      kind: 'protocol',
      before: b.protocol,
      after: a.protocol,
      breaking: true,
      message: `Protocol changed from ${b.protocol} to ${a.protocol}.`,
    });
  }
  if (b.path !== a.path) {
    changes.push({
      kind: 'path',
      before: b.path,
      after: a.path,
      breaking: true,
      message: `Resolved path changed from ${b.path} to ${a.path}.`,
    });
  }
  const bPag = b.pagination?.strategy ?? 'none';
  const aPag = a.pagination?.strategy ?? 'none';
  if (bPag !== aPag) {
    changes.push({
      kind: 'pagination',
      before: bPag,
      after: aPag,
      breaking: bPag !== 'none',
      message: `Pagination strategy changed from ${bPag} to ${aPag}.`,
    });
  }

  const bQuery = new Map(b.queryParams.map((q) => [q.name, q]));
  const aQuery = new Map(a.queryParams.map((q) => [q.name, q]));
  for (const [name, qAfter] of aQuery) {
    const qBefore = bQuery.get(name);
    if (!qBefore) {
      changes.push({
        kind: 'query_added',
        path: `?${name}`,
        after: qAfter.type,
        breaking: qAfter.required,
        message: `Query param "${name}" added (${qAfter.type}${qAfter.required ? ', required' : ''}).`,
      });
    } else if (qBefore.type !== qAfter.type) {
      changes.push({
        kind: 'query_type_changed',
        path: `?${name}`,
        before: qBefore.type,
        after: qAfter.type,
        breaking: true,
        message: `Query param "${name}" type changed from ${qBefore.type} to ${qAfter.type}.`,
      });
    }
  }
  for (const [name] of bQuery) {
    if (!aQuery.has(name)) {
      changes.push({
        kind: 'query_removed',
        path: `?${name}`,
        breaking: false,
        message: `Query param "${name}" removed.`,
      });
    }
  }

  diffSchema(b.requestSchema, a.requestSchema, 'req', '$', changes);
  diffSchema(b.responseSchema, a.responseSchema, 'res', '$', changes);

  return changes;
}

export function diffBlueprints(before: Blueprint, after: Blueprint): BlueprintDiff {
  const beforeByKey = new Map(before.endpoints.map((e) => [e.key, e]));
  const afterByKey = new Map(after.endpoints.map((e) => [e.key, e]));
  const beforeByFallback = new Map(before.endpoints.map((e) => [`${e.method} ${e.originalPath}`, e]));
  const matchedBefore = new Set<string>();

  const added: BlueprintDiff['endpoints']['added'] = [];
  const removed: BlueprintDiff['endpoints']['removed'] = [];
  const changed: EndpointDiff[] = [];

  for (const epAfter of after.endpoints) {
    const epBefore = beforeByKey.get(epAfter.key) ?? beforeByFallback.get(`${epAfter.method} ${epAfter.originalPath}`);
    if (!epBefore) {
      added.push({ key: epAfter.key, method: epAfter.method, path: epAfter.path, id: epAfter.id });
      continue;
    }
    matchedBefore.add(epBefore.key);
    const changes = diffEndpointPair(epBefore, epAfter);
    if (changes.length > 0) {
      changed.push({ key: epAfter.key, method: epAfter.method, path: epAfter.path, changes });
    }
  }

  for (const epBefore of before.endpoints) {
    if (!matchedBefore.has(epBefore.key)) {
      removed.push({ key: epBefore.key, method: epBefore.method, path: epBefore.path, id: epBefore.id, breaking: true });
    }
  }

  const authChanges: DiffChange[] = [];
  if (before.auth.strategy !== after.auth.strategy) {
    authChanges.push({
      kind: 'auth_strategy',
      before: before.auth.strategy,
      after: after.auth.strategy,
      breaking: true,
      message: `Auth strategy changed from ${before.auth.strategy} to ${after.auth.strategy}.`,
    });
  }
  const bInputs = new Set(before.auth.requiredInputs.map((i) => i.name));
  const aInputs = new Set(after.auth.requiredInputs.map((i) => i.name));
  for (const name of aInputs) {
    if (!bInputs.has(name)) {
      authChanges.push({
        kind: 'auth_input_added',
        path: name,
        after: name,
        breaking: true,
        message: `Required auth input "${name}" added.`,
      });
    }
  }
  for (const name of bInputs) {
    if (!aInputs.has(name)) {
      authChanges.push({
        kind: 'auth_input_removed',
        path: name,
        before: name,
        breaking: false,
        message: `Auth input "${name}" removed.`,
      });
    }
  }
  const bPrimary = before.auth.hosts.find((h) => h.host === before.auth.primaryHost);
  const aPrimary = after.auth.hosts.find((h) => h.host === after.auth.primaryHost);
  if ((bPrimary?.csrfCookie ?? '') !== (aPrimary?.csrfCookie ?? '') || (bPrimary?.csrfHeader ?? '') !== (aPrimary?.csrfHeader ?? '')) {
    authChanges.push({
      kind: 'auth_csrf_changed',
      before: `${bPrimary?.csrfCookie ?? 'none'}/${bPrimary?.csrfHeader ?? 'none'}`,
      after: `${aPrimary?.csrfCookie ?? 'none'}/${aPrimary?.csrfHeader ?? 'none'}`,
      breaking: true,
      message: `CSRF configuration changed.`,
    });
  }

  const flows: FlowDiff[] = [];
  const bFlows = new Map(before.flows.map((f) => [f.name, f]));
  const aFlows = new Map(after.flows.map((f) => [f.name, f]));
  for (const [name, fAfter] of aFlows) {
    const fBefore = bFlows.get(name);
    if (!fBefore) {
      flows.push({ name, status: 'added', message: `Flow "${name}" added (${fAfter.calls.length} calls).` });
    } else {
      const bSig = fBefore.calls.map((c) => `${c.method} ${c.path}`).join(' -> ');
      const aSig = fAfter.calls.map((c) => `${c.method} ${c.path}`).join(' -> ');
      if (bSig !== aSig) {
        flows.push({ name, status: 'changed', message: `Flow "${name}" call sequence changed.` });
      }
    }
  }
  for (const [name] of bFlows) {
    if (!aFlows.has(name)) {
      flows.push({ name, status: 'removed', message: `Flow "${name}" removed.` });
    }
  }

  const breakingChanges =
    removed.length +
    changed.reduce((sum, e) => sum + e.changes.filter((c) => c.breaking).length, 0) +
    authChanges.filter((c) => c.breaking).length;

  return {
    beforeService: before.serviceName,
    afterService: after.serviceName,
    summary: {
      addedEndpoints: added.length,
      removedEndpoints: removed.length,
      changedEndpoints: changed.length,
      breakingChanges,
      authChanged: authChanges.length > 0,
      flowsChanged: flows.length,
    },
    endpoints: { added, removed, changed },
    auth: authChanges,
    flows,
  };
}

export function renderDiffMarkdown(diff: BlueprintDiff): string {
  const s = diff.summary;
  const lines: string[] = [
    `# Blueprint Diff: ${diff.beforeService} -> ${diff.afterService}`,
    '',
    `- **Added endpoints**: ${s.addedEndpoints}`,
    `- **Removed endpoints**: ${s.removedEndpoints}`,
    `- **Changed endpoints**: ${s.changedEndpoints}`,
    `- **Breaking changes**: ${s.breakingChanges}`,
    `- **Auth changed**: ${s.authChanged ? 'yes' : 'no'}`,
    `- **Flows changed**: ${s.flowsChanged}`,
    '',
  ];

  if (diff.auth.length > 0) {
    lines.push('## Authentication Changes', '');
    for (const c of diff.auth) lines.push(`- ${c.breaking ? '**[BREAKING]** ' : ''}${c.message}`);
    lines.push('');
  }
  if (diff.endpoints.removed.length > 0) {
    lines.push('## Removed Endpoints', '');
    for (const e of diff.endpoints.removed) lines.push(`- **[BREAKING]** \`${e.method} ${e.path}\` (\`${e.id}\`)`);
    lines.push('');
  }
  if (diff.endpoints.added.length > 0) {
    lines.push('## Added Endpoints', '');
    for (const e of diff.endpoints.added) lines.push(`- \`${e.method} ${e.path}\` (\`${e.id}\`)`);
    lines.push('');
  }
  if (diff.endpoints.changed.length > 0) {
    lines.push('## Changed Endpoints', '');
    for (const e of diff.endpoints.changed) {
      lines.push(`### \`${e.method} ${e.path}\``, '');
      for (const c of e.changes) lines.push(`- ${c.breaking ? '**[BREAKING]** ' : ''}${c.message}`);
      lines.push('');
    }
  }
  if (diff.flows.length > 0) {
    lines.push('## Flow Changes', '');
    for (const f of diff.flows) lines.push(`- **[${f.status.toUpperCase()}]** ${f.message}`);
    lines.push('');
  }
  if (
    s.addedEndpoints === 0 &&
    s.removedEndpoints === 0 &&
    s.changedEndpoints === 0 &&
    !s.authChanged &&
    s.flowsChanged === 0
  ) {
    lines.push('No differences detected.', '');
  }
  return lines.join('\n');
}
