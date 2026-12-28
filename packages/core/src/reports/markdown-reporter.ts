import type { Blueprint, SchemaNode } from '../types/blueprint.js';
import { toPascalCase } from '../util.js';

function badge(level: 'high' | 'medium' | 'heuristic', confidence: number): string {
  return `${level} (${Math.round(confidence * 100)}%)`;
}

function renderSchemaRows(node: SchemaNode | undefined, path = '$'): string[] {
  if (!node) return [];
  const rows: string[] = [];
  const typesStr = [...node.types, ...(node.nullable ? ['null'] : [])].join(' | ');
  rows.push(`| \`${path}\` | \`${typesStr}\` | ${node.required ? 'yes' : 'no'} (${Math.round(node.presence * 100)}%) | ${node.examples.join(', ') || '-'} |`);
  if (node.properties) {
    for (const [k, child] of Object.entries(node.properties)) {
      rows.push(...renderSchemaRows(child, `${path}.${k}`));
    }
  }
  if (node.items) {
    rows.push(...renderSchemaRows(node.items, `${path}[]`));
  }
  return rows;
}

export function renderAuthMarkdown(blueprint: Blueprint): string {
  const { auth, serviceName } = blueprint;
  const className = toPascalCase(serviceName);
  const lines: string[] = [
    `# Authentication Guide: ${serviceName}`,
    '',
    `- **Primary host**: \`${auth.primaryHost || 'unknown'}\``,
    `- **Detected strategy**: \`${auth.strategy}\` (${badge(auth.trace.level, auth.trace.confidence)})`,
    `- **Reasoning**: ${auth.trace.reason}`,
    '',
  ];

  if (auth.requiredInputs.length > 0) {
    lines.push('## Required Inputs / Environment Variables', '');
    lines.push('| Input | Env Variable | Secret | Target | Description |');
    lines.push('|---|---|---|---|---|');
    for (const inp of auth.requiredInputs) {
      lines.push(`| \`${inp.name}\` | \`${inp.envVar}\` | ${inp.secret ? 'yes' : 'no'} | \`${inp.target}:${inp.location}\` | ${inp.description} |`);
    }
    lines.push('');
  } else {
    lines.push('## Required Inputs', '', 'No credentials detected.', '');
  }

  for (const host of auth.hosts) {
    lines.push(`## Host: \`${host.host}\``, '');
    lines.push(`- Strategy: \`${host.strategy}\``);
    if (host.schemes.length) lines.push(`- Schemes: ${host.schemes.join(', ')}`);
    if (host.cookiesSent.length) lines.push(`- Cookies sent: ${host.cookiesSent.map((c) => `\`${c}\``).join(', ')}`);
    if (host.cookiesSet.length) lines.push(`- Cookies set: ${host.cookiesSet.map((c) => `\`${c}\``).join(', ')}`);
    if (host.csrfCookie || host.csrfHeader) {
      lines.push(`- CSRF: cookie \`${host.csrfCookie ?? '?'}\` -> header \`${host.csrfHeader ?? '?'}\``);
    }
    lines.push(`- Refresh: \`${host.refresh.strategy}\` — ${host.refresh.description}`);
    lines.push(`- Local session snapshot present: ${host.hasLocalSession ? 'yes' : 'no'}`);
    lines.push('');

    if (host.steps.length > 0) {
      lines.push('### Login / Auth Steps', '');
      host.steps.forEach((step, idx) => {
        lines.push(`${idx + 1}. **${step.role.toUpperCase()}**: \`${step.method} ${step.path}\` (${badge(step.trace.level, step.trace.confidence)})`);
        if (step.inputBindings.length > 0) {
          lines.push(`   - Inputs: ${step.inputBindings.map((b) => `\`${b.inputName}\` -> \`${b.target}:${b.location}\``).join(', ')}`);
        }
        if (step.extractors.length > 0) {
          lines.push(`   - Extracts: ${step.extractors.map((e) => `\`${e.source}:${e.from}\` -> \`${e.target}${e.targetName ? `(${e.targetName})` : ''}\``).join(', ')}`);
        }
      });
      lines.push('');
    }
  }

  if (auth.gaps.length > 0) {
    lines.push('## Gaps & Warnings', '');
    for (const gap of auth.gaps) {
      lines.push(`- ${gap}`);
    }
    lines.push('');
  }

  const credSnippet = auth.requiredInputs.length > 0
    ? auth.requiredInputs.map((i) => `    ${i.name}: process.env.${i.envVar} ?? '',`).join('\n')
    : '';
  lines.push(
    '## Quick Start (TypeScript)',
    '',
    '```ts',
    `import { create${className}Client, create${className}AuthFromEnv } from './generated/client.js';`,
    '',
    `const client = create${className}Client({`,
    `  auth: create${className}AuthFromEnv(process.env),`,
    '});',
    '```',
    '',
  );

  if (credSnippet) {
    lines.push(
      'Or pass credentials explicitly:',
      '',
      '```ts',
      `const client = create${className}Client({`,
      '  credentials: {',
      credSnippet,
      '  },',
      '});',
      '```',
      '',
    );
  }

  return lines.join('\n');
}

export function renderBlueprintMarkdown(blueprint: Blueprint): string {
  const lines: string[] = [
    `# Service Blueprint: ${blueprint.serviceName}`,
    '',
    `- **Generated**: ${blueprint.generatedAt}`,
    `- **Source**: ${blueprint.source.adapter} (schema v${blueprint.source.schemaVersion}${blueprint.source.surveyorVersion ? `, Surveyor ${blueprint.source.surveyorVersion}` : ''})`,
    `- **Endpoints**: ${blueprint.source.totalEndpoints} (${blueprint.source.totalCalls} recorded calls)`,
    `- **Auth strategy**: \`${blueprint.auth.strategy}\` (${badge(blueprint.auth.trace.level, blueprint.auth.trace.confidence)})`,
    '',
    '## Hosts',
    '',
  ];

  for (const h of blueprint.hosts) {
    lines.push(`- **${h.host}** (\`${h.baseUrl}\`): ${h.endpointCount} endpoint(s), protocols: ${h.protocols.join(', ')}${h.stack.length ? `, stack: ${h.stack.join(', ')}` : ''}`);
    if (Object.keys(h.constantHeaders).length > 0) {
      lines.push(`  - Constant headers: ${Object.entries(h.constantHeaders).map(([k, v]) => `\`${k}: ${v}\``).join(', ')}`);
    }
  }
  lines.push('');

  if (blueprint.warnings.length > 0) {
    lines.push('## Warnings', '');
    for (const w of blueprint.warnings) {
      lines.push(`- **[${w.severity.toUpperCase()} / ${w.code}]** ${w.endpointKey ? `\`${w.endpointKey}\`: ` : ''}${w.message}`);
    }
    lines.push('');
  }

  if (blueprint.flows.length > 0) {
    lines.push('## Flows', '');
    for (const f of blueprint.flows) {
      lines.push(`### ${f.name} (${f.source}, ${badge(f.trace.level, f.trace.confidence)})`, '');
      for (const c of f.calls) {
        lines.push(`${c.index + 1}. \`${c.resource}.${c.action}\` (\`${c.method} ${c.path}\`)`);
        for (const b of c.bindings) {
          lines.push(`   - Binds \`${b.toTarget}.${b.toLocation}\` <- call #${b.fromCallIndex + 1} \`${b.fromPath}\` (${badge(b.trace.level, b.trace.confidence)})`);
        }
      }
      lines.push('');
    }
  }

  lines.push('## Endpoints', '');
  for (const ep of blueprint.endpoints) {
    lines.push(`### \`${ep.id}\` — ${ep.method} \`${ep.path}\``, '');
    lines.push(`- Host: \`${ep.host}\` | Protocol: \`${ep.protocol}\` | Calls: ${ep.count} | Avg: ${ep.avgTimeMs} ms`);
    lines.push(`- Trace: ${badge(ep.trace.level, ep.trace.confidence)} — ${ep.trace.reason}`);
    if (ep.pathParams.length > 0) {
      lines.push(`- Path params: ${ep.pathParams.map((p) => `\`${p.name}: ${p.type}\` (${badge(p.trace.level, p.trace.confidence)})`).join(', ')}`);
    }
    if (ep.queryParams.length > 0) {
      lines.push(`- Query params: ${ep.queryParams.map((q) => `\`${q.name}: ${q.type}${q.required ? '' : '?'}\``).join(', ')}`);
    }
    if (ep.pagination) {
      lines.push(`- Pagination: \`${ep.pagination.strategy}\` (items at \`${ep.pagination.itemsPath}\`, ${badge(ep.pagination.trace.level, ep.pagination.trace.confidence)})`);
    }
    if (ep.rateLimit) {
      lines.push(`- Rate limit: ${ep.rateLimit.trace.evidence.join(', ')}`);
    }
    if (ep.requestSchema) {
      lines.push('', '**Request schema**', '', '| Path | Type | Required | Examples |', '|---|---|---|---|', ...renderSchemaRows(ep.requestSchema));
    }
    if (ep.responseSchema) {
      lines.push('', '**Response schema**', '', '| Path | Type | Required | Examples |', '|---|---|---|---|', ...renderSchemaRows(ep.responseSchema));
    }
    lines.push('');
  }

  return lines.join('\n');
}
