import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBlueprint } from '@surveyor-forge/core';
import { PythonTarget } from '../src/index.js';

const examplesDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../examples');
const load = (name: string) => JSON.parse(readFileSync(resolve(examplesDir, name), 'utf8'));

function findPython(): string | null {
  for (const cmd of ['python', 'python3']) {
    try {
      execFileSync(cmd, ['--version'], { stdio: 'pipe' });
      return cmd;
    } catch {
      // try next
    }
  }
  return null;
}

test('PythonTarget generates valid Python SDK files for REST, Odoo RPC, and GraphQL', () => {
  const target = new PythonTarget();
  const python = findPython();

  for (const [fixture, name] of [
    ['helpdesk-rest.json', 'helpdesk'],
    ['odoo-jsonrpc.json', 'odoo'],
    ['shop-graphql.json', 'shop'],
  ] as const) {
    const bp = buildBlueprint(load(fixture), { serviceName: name });
    const files = target.generate(bp);
    assert.ok(files.some((f) => f.path === `${name}/client.py`));
    assert.ok(files.some((f) => f.path === `${name}/runtime.py`));
    assert.ok(files.some((f) => f.path === `${name}/types.py`));
    assert.ok(files.some((f) => f.path === `${name}/flows.py`));
    assert.ok(files.some((f) => f.path === `${name}/overrides.py` && f.overwrite === false));
    assert.ok(files.some((f) => f.path === 'pyproject.toml' && f.overwrite === false));

    if (python) {
      const workDir = mkdtempSync(join(tmpdir(), `sf-py-${name}-`));
      try {
        const pyFiles: string[] = [];
        for (const f of files) {
          const full = resolve(workDir, f.path);
          mkdirSync(dirname(full), { recursive: true });
          writeFileSync(full, f.content, 'utf8');
          if (f.path.endsWith('.py')) pyFiles.push(full);
        }
        execFileSync(python, ['-m', 'py_compile', ...pyFiles], { stdio: 'pipe' });
      } finally {
        rmSync(workDir, { recursive: true, force: true });
      }
    }
  }
});
