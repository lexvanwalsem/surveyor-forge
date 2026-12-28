import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../..');
const binPath = resolve(repoRoot, 'packages/cli/dist/src/bin.js');
const fixturePath = resolve(repoRoot, 'examples/helpdesk-rest.json');

const run = (...args: string[]) =>
  execFileSync(process.execPath, [binPath, ...args], { encoding: 'utf8' });

test('cli supports targets, analyze, inspect, and generate with override preservation', () => {
  const workDir = mkdtempSync(join(tmpdir(), 'surveyor-forge-cli-'));
  try {
    const targetsOut = run('targets');
    assert.match(targetsOut, /\bts\b/);

    const bpDir = resolve(workDir, 'bp');
    const analyzeOut = run('analyze', fixturePath, '--out', bpDir, '--name', 'helpdesk');
    assert.match(analyzeOut, /login-token-exchange/);
    assert.ok(existsSync(resolve(bpDir, 'blueprint.json')));
    assert.ok(existsSync(resolve(bpDir, 'BLUEPRINT.md')));
    assert.ok(existsSync(resolve(bpDir, 'AUTH.md')));

    const bpFile = resolve(bpDir, 'blueprint.json');
    const authInspect = run('inspect', bpFile, '--section', 'auth');
    assert.match(authInspect, /HELPDESK_USERNAME/);

    const epInspect = run('inspect', bpFile, '--endpoint', 'close', '--json');
    const ep = JSON.parse(epInspect) as { path: string };
    assert.equal(ep.path, '/api/tenants/{tenantId}/tickets/{ticketId}/close');

    const sdkDir = resolve(workDir, 'sdk');
    const genOut1 = run('generate', bpFile, '--target', 'ts', '--standalone', '--out', sdkDir);
    assert.match(genOut1, /generated\/runtime\.ts/);
    assert.ok(existsSync(resolve(sdkDir, 'generated/client.ts')));

    const overridesPath = resolve(sdkDir, 'custom/overrides.ts');
    writeFileSync(overridesPath, `${readFileSync(overridesPath, 'utf8')}\n// KEEP_ME\n`, 'utf8');

    const genOut2 = run('generate', bpFile, '--target', 'ts', '--standalone', '--out', sdkDir);
    assert.match(genOut2, /skip\s+custom\/overrides\.ts/);
    assert.ok(readFileSync(overridesPath, 'utf8').includes('// KEEP_ME'));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
