import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, parse, resolve } from 'node:path';
import { toScreamingSnake, toWords, type Blueprint, type GeneratedFile } from '@surveyor-forge/core';

export interface WriteDiskResult {
  outDir: string;
  written: string[];
  skipped: string[];
}

export function writeFilesToDirectory(
  files: GeneratedFile[],
  outDirInput: string,
  options: { force?: boolean } = {},
): WriteDiskResult {
  const trimmed = String(outDirInput ?? '').trim();
  if (!trimmed) {
    throw new Error('Destination folder path is required.');
  }
  const outDir = resolve(trimmed);
  const root = parse(outDir).root;
  if (outDir === root) {
    throw new Error(`Refusing to write directly to filesystem root "${outDir}".`);
  }

  const force = Boolean(options.force);
  const written: string[] = [];
  const skipped: string[] = [];

  for (const f of files) {
    const fullPath = resolve(outDir, f.path);
    if (!fullPath.startsWith(outDir)) {
      throw new Error(`Refusing to write outside destination directory: ${f.path}`);
    }
    if (!f.overwrite && !force && existsSync(fullPath)) {
      skipped.push(f.path);
      continue;
    }
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, f.content, 'utf8');
    written.push(f.path);
  }

  return { outDir, written, skipped };
}

export function buildMcpClientConfig(blueprint: Blueprint, outDir: string): Record<string, unknown> {
  const serverKey = toWords(blueprint.serviceName).join('_') || 'api_service';
  const envPrefix = toScreamingSnake(blueprint.serviceName);
  const env: Record<string, string> = {
    [`${envPrefix}_BASE_URL`]: blueprint.hosts[0]?.baseUrl ?? 'https://localhost',
    SURVEYOR_FORGE_ALLOW_MUTATIONS: 'false',
  };
  for (const inp of blueprint.auth.requiredInputs) {
    env[inp.envVar] = '';
  }

  return {
    mcpServers: {
      [serverKey]: {
        command: 'node',
        args: [join(resolve(outDir), 'dist', 'index.js')],
        env,
      },
    },
    buildHint: 'Run `npx tsc` inside the output directory before starting the MCP server.',
  };
}

export interface WebhookPushResult {
  ok: boolean;
  status: number;
  responsePreview: string;
}

export async function pushToWebhook(options: {
  url: string;
  payload: unknown;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}): Promise<WebhookPushResult> {
  const targetUrl = String(options.url ?? '').trim();
  if (!/^https?:\/\//i.test(targetUrl)) {
    throw new Error('Destination URL must start with http:// or https://.');
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const res = await fetchImpl(targetUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(options.headers ?? {}),
    },
    body: JSON.stringify(options.payload),
  });
  const text = await res.text();
  return {
    ok: res.ok,
    status: res.status,
    responsePreview: text.slice(0, 500),
  };
}
