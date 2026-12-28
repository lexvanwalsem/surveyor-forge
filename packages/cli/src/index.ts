import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  TargetRegistry,
  buildBlueprint,
  diffBlueprints,
  renderAuthMarkdown,
  renderBlueprintMarkdown,
  renderDiffMarkdown,
  type Blueprint,
  type BlueprintOverrides,
} from '@surveyor-forge/core';
import { TypeScriptTarget } from '@surveyor-forge/target-ts';
import { McpTarget } from '@surveyor-forge/target-mcp';
import { OpenApiTarget, buildOpenApiSpec } from '@surveyor-forge/target-openapi';
import { PythonTarget } from '@surveyor-forge/target-python';
import { buildMcpClientConfig, pushToWebhook, writeFilesToDirectory } from './destinations.js';
import { formatVerifyReport, verifyBlueprint } from './verify.js';
import { createUiServer } from './ui.js';

export { verifyBlueprint, formatVerifyReport, loadEnvFile } from './verify.js';
export { createUiServer } from './ui.js';
export { buildMcpClientConfig, pushToWebhook, writeFilesToDirectory } from './destinations.js';

export function createDefaultRegistry(): TargetRegistry {
  return new TargetRegistry()
    .register(new TypeScriptTarget())
    .register(new McpTarget())
    .register(new OpenApiTarget())
    .register(new PythonTarget());
}

function loadJson(filePath: string): unknown {
  return JSON.parse(readFileSync(resolve(filePath), 'utf8'));
}

function loadBlueprintOrRecording(
  filePath: string,
  options: { serviceName?: string; overridesPath?: string } = {},
): { blueprint: Blueprint; rawRecording?: unknown } {
  const raw = loadJson(filePath);
  const overrides = options.overridesPath ? (loadJson(options.overridesPath) as BlueprintOverrides) : undefined;
  if (raw && typeof raw === 'object' && (raw as Record<string, unknown>).blueprintVersion === 1) {
    return { blueprint: raw as Blueprint };
  }
  return {
    blueprint: buildBlueprint(raw, { serviceName: options.serviceName, overrides }),
    rawRecording: raw,
  };
}

function openBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // Non-fatal: URL is still printed to stdout
  }
}

async function isStudioRunning(url: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 500);
    const res = await fetch(`${url}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

function writeFileSafe(fullPath: string, content: string, overwrite: boolean, force: boolean): 'written' | 'skipped' {
  const rel = fullPath.split(/[\\/]/).pop() ?? fullPath;
  const dir = fullPath.slice(0, fullPath.length - rel.length) || '.';
  const result = writeFilesToDirectory([{ path: rel, content, overwrite }], dir, { force });
  return result.written.length > 0 ? 'written' : 'skipped';
}

function formatSummary(bp: Blueprint): string {
  const protoCounts = new Map<string, number>();
  for (const ep of bp.endpoints) {
    protoCounts.set(ep.protocol, (protoCounts.get(ep.protocol) ?? 0) + 1);
  }
  const protoLine = [...protoCounts.entries()].map(([k, n]) => `${k}: ${n}`).join(', ') || 'none';

  const lines = [
    `Service:    ${bp.serviceName}`,
    `Hosts:      ${bp.hosts.map((h) => `${h.host} (${h.endpointCount})`).join(', ') || 'none'}`,
    `Endpoints:  ${bp.source.totalEndpoints} (${bp.source.totalCalls} calls) [${protoLine}]`,
    `Auth:       ${bp.auth.strategy} (${bp.auth.trace.level} ${Math.round(bp.auth.trace.confidence * 100)}%)`,
    `Inputs:     ${bp.auth.requiredInputs.map((i) => i.envVar).join(', ') || 'none'}`,
    `Flows:      ${bp.flows.length}`,
    `Warnings:   ${bp.warnings.length}`,
  ];
  if (bp.auth.gaps.length > 0) {
    lines.push('Auth gaps:');
    for (const g of bp.auth.gaps) lines.push(`  - ${g}`);
  }
  return lines.join('\n');
}

function usage(): string {
  return [
    'Surveyor Forge — turn Surveyor recordings into blueprints, auth recipes, and API clients.',
    '',
    'Commands:',
    '  (no command) | studio | ui [file.json] [--port 4177] [--host 127.0.0.1] [--no-open]',
    '  analyze <input.json> [--out <dir>] [--overrides <file>] [--name <service>]',
    '  inspect <file.json> [--section summary|auth|endpoints|flows|warnings] [--endpoint <query>] [--json]',
    '  generate <file.json> [--target ts|mcp|openapi|python] [--out <dir>] [--standalone] [--overrides <file>] [--name <service>] [--force]',
    '  push <file.json> --to <url> [--format blueprint|openapi|bundle] [--target ts|mcp|openapi|python] [--standalone] [--header "Key: Value"]',
    '  verify <file.json> [--base-url <url>] [--env <file>] [--local-session] [--endpoint <filter>] [--allow-mutations] [--json]',
    '  diff <old.json> <new.json> [--out <file.md>] [--json] [--fail-on-breaking]',
    '  targets',
    '',
  ].join('\n');
}

export function parseProtocolArgs(rawUrl: string): string[] {
  const parsed = new URL(rawUrl);
  const args = ['studio'];
  const host = parsed.searchParams.get('host');
  const port = parsed.searchParams.get('port');
  if (host) args.push('--host', host);
  if (port && /^\d+$/.test(port)) args.push('--port', port);
  if (parsed.searchParams.has('no-open') || parsed.searchParams.get('open') === 'false') {
    args.push('--no-open');
  }
  return args;
}

export async function runCli(argv: string[]): Promise<number> {
  const normalizedArgv = argv[0]?.startsWith('surveyor-forge://') ? parseProtocolArgs(argv[0]) : argv;
  const command = normalizedArgv[0] ?? 'studio';
  const rest = normalizedArgv.length > 0 ? normalizedArgv.slice(1) : [];
  if (command === '--help' || command === '-h') {
    process.stdout.write(usage());
    return 0;
  }

  const registry = createDefaultRegistry();

  if (command === 'targets') {
    for (const t of registry.list()) {
      process.stdout.write(`${t.name.padEnd(12)} ${t.description}\n`);
    }
    return 0;
  }

  if (command === 'analyze') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        out: { type: 'string', default: './service' },
        overrides: { type: 'string' },
        name: { type: 'string' },
      },
    });
    const inputPath = positionals[0];
    if (!inputPath) {
      process.stderr.write('Error: missing <input.json> path.\n');
      return 1;
    }
    const { blueprint: bp } = loadBlueprintOrRecording(inputPath, { serviceName: values.name, overridesPath: values.overrides });
    const outDir = resolve(values.out!);
    writeFileSafe(resolve(outDir, 'blueprint.json'), JSON.stringify(bp, null, 2), true, true);
    writeFileSafe(resolve(outDir, 'BLUEPRINT.md'), renderBlueprintMarkdown(bp), true, true);
    writeFileSafe(resolve(outDir, 'AUTH.md'), renderAuthMarkdown(bp), true, true);
    const exampleOverrides = {
      serviceName: bp.serviceName,
      baseUrls: Object.fromEntries(bp.hosts.map((h) => [h.host, h.baseUrl])),
      ignoreEndpoints: [],
      endpoints: {},
    };
    writeFileSafe(resolve(outDir, 'blueprint.overrides.example.json'), JSON.stringify(exampleOverrides, null, 2), false, false);
    process.stdout.write(`${formatSummary(bp)}\n\nWrote blueprint artifacts to ${outDir}\n`);
    return 0;
  }

  if (command === 'inspect') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        section: { type: 'string', default: 'summary' },
        endpoint: { type: 'string' },
        json: { type: 'boolean', default: false },
        name: { type: 'string' },
        overrides: { type: 'string' },
      },
    });
    const filePath = positionals[0];
    if (!filePath) {
      process.stderr.write('Error: missing <file.json> path.\n');
      return 1;
    }
    const { blueprint: bp } = loadBlueprintOrRecording(filePath, { serviceName: values.name, overridesPath: values.overrides });

    if (values.endpoint) {
      const q = values.endpoint.toLowerCase();
      const ep = bp.endpoints.find(
        (e) => e.id.toLowerCase().includes(q) || e.key.toLowerCase().includes(q) || `${e.method} ${e.path}`.toLowerCase().includes(q),
      );
      if (!ep) {
        process.stderr.write(`Endpoint not found matching "${values.endpoint}".\n`);
        return 1;
      }
      if (values.json) {
        process.stdout.write(`${JSON.stringify(ep, null, 2)}\n`);
      } else {
        process.stdout.write(
          [
            `${ep.id}  (${ep.method} ${ep.path}) [${ep.protocol}]`,
            `Host:       ${ep.host}`,
            `Trace:      ${ep.trace.level} (${Math.round(ep.trace.confidence * 100)}%) — ${ep.trace.reason}`,
            `PathParams: ${ep.pathParams.map((p) => `${p.name}:${p.type} (${p.trace.reason})`).join('; ') || 'none'}`,
            `Pagination: ${ep.pagination ? `${ep.pagination.strategy} -> ${ep.pagination.itemsPath}` : 'none'}`,
            `Evidence:   ${ep.trace.evidence.join(' | ')}`,
          ].join('\n') + '\n',
        );
      }
      return 0;
    }

    const section = values.section ?? 'summary';
    if (values.json) {
      const payload = section === 'auth' ? bp.auth : section === 'endpoints' ? bp.endpoints : section === 'flows' ? bp.flows : section === 'warnings' ? bp.warnings : bp;
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
      return 0;
    }

    if (section === 'auth') {
      process.stdout.write(`${renderAuthMarkdown(bp)}\n`);
    } else if (section === 'endpoints') {
      for (const ep of bp.endpoints) {
        process.stdout.write(`${ep.method.padEnd(7)} ${ep.path.padEnd(36)} -> ${ep.id} [${ep.protocol}, ${ep.trace.level} ${Math.round(ep.trace.confidence * 100)}%]\n`);
      }
    } else if (section === 'flows') {
      if (bp.flows.length === 0) process.stdout.write('No flows detected.\n');
      for (const f of bp.flows) {
        process.stdout.write(`${f.name} (${f.source}, ${f.trace.level} ${Math.round(f.trace.confidence * 100)}%)\n`);
        for (const c of f.calls) {
          process.stdout.write(`  ${c.index + 1}. ${c.method} ${c.path}\n`);
          for (const b of c.bindings) {
            process.stdout.write(`     <- call #${b.fromCallIndex + 1} ${b.fromPath} (${b.trace.level})\n`);
          }
        }
      }
    } else if (section === 'warnings') {
      if (bp.warnings.length === 0) process.stdout.write('No warnings.\n');
      for (const w of bp.warnings) {
        process.stdout.write(`[${w.severity.toUpperCase()}] ${w.code}: ${w.endpointKey ? `${w.endpointKey} — ` : ''}${w.message}\n`);
      }
    } else {
      process.stdout.write(`${formatSummary(bp)}\n`);
    }
    return 0;
  }

  if (command === 'generate') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        target: { type: 'string', default: 'ts' },
        out: { type: 'string', default: './generated-client' },
        standalone: { type: 'boolean', default: false },
        overrides: { type: 'string' },
        name: { type: 'string' },
        force: { type: 'boolean', default: false },
      },
    });
    const filePath = positionals[0];
    if (!filePath) {
      process.stderr.write('Error: missing <file.json> path.\n');
      return 1;
    }
    const target = registry.get(values.target!);
    if (!target) {
      process.stderr.write(`Error: unknown target "${values.target}". Available: ${registry.list().map((t) => t.name).join(', ')}\n`);
      return 1;
    }
    const { blueprint: bp } = loadBlueprintOrRecording(filePath, { serviceName: values.name, overridesPath: values.overrides });
    const files = target.generate(bp, { standalone: values.standalone });
    const outDir = resolve(values.out!);
    const written: string[] = [];
    const skipped: string[] = [];
    for (const f of files) {
      const status = writeFileSafe(resolve(outDir, f.path), f.content, f.overwrite, Boolean(values.force));
      if (status === 'written') written.push(f.path);
      else skipped.push(f.path);
    }
    process.stdout.write(`Generated "${bp.serviceName}" (${target.name}${values.standalone ? ', standalone' : ', hybrid'}) in ${outDir}\n`);
    for (const p of written) process.stdout.write(`  write  ${p}\n`);
    for (const p of skipped) process.stdout.write(`  skip   ${p} (preserved)\n`);
    return 0;
  }

  if (command === 'verify') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        'base-url': { type: 'string' },
        env: { type: 'string' },
        'local-session': { type: 'boolean', default: false },
        endpoint: { type: 'string' },
        'allow-mutations': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        name: { type: 'string' },
        overrides: { type: 'string' },
      },
    });
    const filePath = positionals[0];
    if (!filePath) {
      process.stderr.write('Error: missing <file.json> path.\n');
      return 1;
    }
    const { blueprint: bp } = loadBlueprintOrRecording(filePath, { serviceName: values.name, overridesPath: values.overrides });
    const report = await verifyBlueprint(bp, {
      baseUrl: values['base-url'],
      envFile: values.env,
      useLocalSession: values['local-session'],
      endpointFilter: values.endpoint,
      allowMutations: values['allow-mutations'],
    });
    if (values.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    else process.stdout.write(formatVerifyReport(report));
    return report.failed > 0 ? 1 : 0;
  }

  if (command === 'diff') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        out: { type: 'string' },
        json: { type: 'boolean', default: false },
        'fail-on-breaking': { type: 'boolean', default: false },
      },
    });
    const [oldPath, newPath] = positionals;
    if (!oldPath || !newPath) {
      process.stderr.write('Error: usage: diff <old.json> <new.json>\n');
      return 1;
    }
    const { blueprint: before } = loadBlueprintOrRecording(oldPath);
    const { blueprint: after } = loadBlueprintOrRecording(newPath);
    const diff = diffBlueprints(before, after);
    const markdown = renderDiffMarkdown(diff);

    if (values.out) {
      writeFileSafe(resolve(values.out), markdown, true, true);
    }
    if (values.json) process.stdout.write(`${JSON.stringify(diff, null, 2)}\n`);
    else process.stdout.write(`${markdown}\n`);

    return values['fail-on-breaking'] && diff.summary.breakingChanges > 0 ? 2 : 0;
  }

  if (command === 'push') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        to: { type: 'string' },
        format: { type: 'string', default: 'blueprint' },
        target: { type: 'string', default: 'ts' },
        standalone: { type: 'boolean', default: false },
        header: { type: 'string', multiple: true },
        name: { type: 'string' },
        overrides: { type: 'string' },
      },
    });
    const filePath = positionals[0];
    if (!filePath || !values.to) {
      process.stderr.write('Error: usage: push <file.json> --to <url> [--format blueprint|openapi|bundle]\n');
      return 1;
    }
    const { blueprint: bp } = loadBlueprintOrRecording(filePath, { serviceName: values.name, overridesPath: values.overrides });
    const format = values.format ?? 'blueprint';
    let payload: unknown = bp;
    if (format === 'openapi') {
      payload = buildOpenApiSpec(bp);
    } else if (format === 'bundle') {
      const target = registry.get(values.target ?? 'ts');
      if (!target) {
        process.stderr.write(`Error: unknown target "${values.target}".\n`);
        return 1;
      }
      payload = {
        serviceName: bp.serviceName,
        target: target.name,
        blueprint: bp,
        files: target.generate(bp, { standalone: values.standalone }),
      };
    }
    const headers: Record<string, string> = {};
    for (const h of values.header ?? []) {
      const idx = h.indexOf(':');
      if (idx > 0) headers[h.slice(0, idx).trim()] = h.slice(idx + 1).trim();
    }
    const result = await pushToWebhook({ url: values.to, payload, headers });
    process.stdout.write(`POST ${values.to} -> HTTP ${result.status}${result.ok ? ' (ok)' : ' (failed)'}\n`);
    if (result.responsePreview) process.stdout.write(`${result.responsePreview}\n`);
    return result.ok ? 0 : 1;
  }

  if (command === 'ui' || command === 'studio') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        port: { type: 'string', default: '4177' },
        host: { type: 'string', default: '127.0.0.1' },
        'no-open': { type: 'boolean', default: false },
        name: { type: 'string' },
        overrides: { type: 'string' },
      },
    });
    const port = Number(values.port ?? 4177);
    const host = values.host ?? '127.0.0.1';
    const url = `http://${host}:${port}`;
    const filePath = positionals[0];

    if (!filePath && (await isStudioRunning(url))) {
      process.stdout.write(`Surveyor Forge Studio is already running at ${url}\n`);
      if (!values['no-open']) openBrowser(url);
      return 0;
    }

    const loaded = filePath
      ? loadBlueprintOrRecording(filePath, { serviceName: values.name, overridesPath: values.overrides })
      : { blueprint: null, rawRecording: undefined };
    const server = createUiServer(loaded.blueprint, { rawRecording: loaded.rawRecording, registry });
    await new Promise<void>((res) => server.listen(port, host, () => res()));
    process.stdout.write(`Surveyor Forge Studio running at ${url}\nPress Ctrl+C to stop.\n`);
    if (!values['no-open']) openBrowser(url);
    await new Promise<void>(() => {
      // stay alive until interrupted
    });
    return 0;
  }

  process.stderr.write(`Unknown command "${command}".\n\n${usage()}`);
  return 1;
}
