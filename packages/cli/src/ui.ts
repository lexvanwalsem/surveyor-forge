import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { buildBlueprint, type Blueprint, type BlueprintOverrides, type TargetRegistry } from '@surveyor-forge/core';
import { buildOpenApiSpec } from '@surveyor-forge/target-openapi';
import { buildMcpClientConfig, pushToWebhook, writeFilesToDirectory } from './destinations.js';
import { verifyBlueprint } from './verify.js';

const FAVICON_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3fd69c"/><stop offset="1" stop-color="#1b8a56"/></linearGradient></defs><path d="M14.5 2.5 C23 2 30 8.5 29 17 C28 25 20 30 12.5 28 C5.5 26 2 19.5 3.5 12.5 C5 6 9 3 14.5 2.5Z" fill="none" stroke="url(#g)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/><path d="M17 8.5 L18 11 L20.5 12 L18 13 L17 15.5 L16 13 L13.5 12 L16 11 Z" fill="#f59e0b"/><path d="M10.5 17 H23 V19 C23 20.2 21.8 20.9 20.2 21.2 L20.8 23.2 H22.5 V25 H12.5 V23.2 H14.2 L14.8 21.2 C12.5 20.9 10.6 19.4 9.5 17.6 Z" fill="#f59e0b"/></svg>`,
);

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.setHeader('access-control-allow-headers', 'Content-Type, Authorization');
  res.setHeader('access-control-allow-private-network', 'true');
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  setCorsHeaders(res);
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function renderUiHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Surveyor Forge Studio</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${FAVICON_SVG}">
<style>
  :root { color-scheme: light dark; --bg: #0f1115; --card: #171a21; --line: #2a2f3a; --text: #eef1f6; --muted: #98a2b3; --accent: #22c55e; --accent-weak: rgba(34,197,94,.12); --warn: #f59e0b; --err: #ef4444; }
  @media (prefers-color-scheme: light) { :root { --bg: #f6f8fa; --card: #ffffff; --line: #d8dee4; --text: #111827; --muted: #57606a; --accent: #15803d; --accent-weak: rgba(21,128,61,.09); --warn: #b45309; --err: #b91c1c; } }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); }
  header { padding: 14px 24px; border-bottom: 1px solid var(--line); display: flex; align-items: center; gap: 12px; background: var(--card); }
  header h1 { margin: 0; font-size: 17px; }
  header .spacer { flex: 1; }
  .brand { display: flex; align-items: center; gap: 10px; }
  .pill { font-size: 12px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); }
  .pill.high, .pill.pass, .pill.live { border-color: var(--accent); color: var(--accent); }
  .pill.heuristic, .pill.warn, .pill.skipped { border-color: var(--warn); color: var(--warn); }
  .pill.fail { border-color: var(--err); color: var(--err); }
  nav { display: flex; gap: 6px; padding: 10px 24px; border-bottom: 1px solid var(--line); background: var(--card); flex-wrap: wrap; }
  nav button { background: transparent; color: var(--muted); border: 1px solid transparent; padding: 6px 12px; border-radius: 8px; cursor: pointer; font: inherit; }
  nav button.active { color: var(--text); border-color: var(--line); background: var(--bg); font-weight: 600; }
  nav button:disabled { opacity: .45; cursor: not-allowed; }
  main { max-width: 1120px; margin: 0 auto; padding: 24px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 18px; margin-bottom: 16px; }
  .dropzone { border: 2px dashed var(--line); border-radius: 14px; padding: 48px 24px; text-align: center; background: var(--card); transition: border-color .15s, background .15s; cursor: pointer; }
  .dropzone.drag { border-color: var(--accent); background: var(--accent-weak); }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
  code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; }
  pre { background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 12px; overflow: auto; max-height: 460px; white-space: pre; }
  textarea { width: 100%; min-height: 260px; font: 12.5px/1.4 ui-monospace, monospace; background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 8px; padding: 12px; }
  input[type="text"], input[type="password"], select { background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 8px; padding: 7px 10px; font: inherit; }
  .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .actions { display: flex; gap: 10px; margin-top: 12px; align-items: center; flex-wrap: wrap; }
  button.primary { background: var(--accent); color: #fff; border: 0; border-radius: 8px; padding: 8px 14px; cursor: pointer; font-weight: 600; }
  button.ghost { background: transparent; color: var(--text); border: 1px solid var(--line); border-radius: 8px; padding: 7px 12px; cursor: pointer; }
  .file-list { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
  .muted { color: var(--muted); }
  .err { color: var(--err); }
  .ok { color: var(--accent); }
  h3 { margin-top: 0; }
</style>
</head>
<body>
<header>
  <div class="brand">
    <img src="data:image/svg+xml,${FAVICON_SVG}" width="28" height="28" alt="Surveyor Forge">
    <h1 id="title">Surveyor Forge Studio</h1>
  </div>
  <span class="pill" id="meta">No recording loaded</span>
  <span class="pill live" id="liveBadge" hidden>Live bridge</span>
  <span class="spacer"></span>
  <label class="ghost" style="cursor:pointer;">
    Load JSON
    <input id="fileInput" type="file" accept=".json,application/json" hidden>
  </label>
</header>
<nav id="tabs">
  <button data-tab="overview" class="active">Overview</button>
  <button data-tab="auth">Auth Recipe</button>
  <button data-tab="endpoints">Endpoints</button>
  <button data-tab="flows">Flows</button>
  <button data-tab="warnings">Warnings</button>
  <button data-tab="overrides">Overrides</button>
  <button data-tab="generate">Generate &amp; Integrate</button>
  <button data-tab="verify">Verify</button>
</nav>
<main id="content"></main>
<script>
let blueprint = null;
let tab = 'overview';
let overridesText = '';
let genTarget = 'ts';
let genStandalone = true;
let genFiles = [];
let genSelected = 0;
let diskOutDir = '';
let diskForce = false;
let diskResult = null;
let diskError = '';
let webhookUrl = '';
let webhookFormat = 'blueprint';
let webhookAuth = '';
let webhookResult = null;
let webhookError = '';
let verifyReport = null;
let verifyBaseUrl = '';
let verifyLocalSession = false;
let verifyAllowMutations = false;
let loadError = '';

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'checked') node.checked = Boolean(v);
    else if (k === 'disabled') node.disabled = Boolean(v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, String(v));
  }
  for (const ch of children.flat()) if (ch !== null && ch !== undefined) node.append(ch);
  return node;
}

function setBlueprint(bp) {
  blueprint = bp;
  verifyBaseUrl = bp && bp.hosts && bp.hosts[0] ? bp.hosts[0].baseUrl : '';
  verifyLocalSession = Boolean(bp && bp.localSession && Object.keys(bp.localSession).length > 0);
  if (bp && !diskOutDir) diskOutDir = './generated-' + bp.serviceName + '-' + genTarget;
  genFiles = [];
  genSelected = 0;
  diskResult = null;
  diskError = '';
  webhookResult = null;
  webhookError = '';
  verifyReport = null;
  if (bp) {
    overridesText = JSON.stringify({
      serviceName: bp.serviceName,
      baseUrls: Object.fromEntries(bp.hosts.map((h) => [h.host, h.baseUrl])),
      ignoreEndpoints: [],
      endpoints: {},
    }, null, 2);
  }
  render();
}

async function uploadJsonText(text) {
  loadError = '';
  try {
    const parsed = JSON.parse(text);
    const res = await fetch('/api/load', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(parsed) });
    if (!res.ok) throw new Error((await res.json()).error || 'Failed to load JSON');
    setBlueprint(await res.json());
  } catch (err) {
    loadError = err.message;
    render();
  }
}

document.getElementById('fileInput').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  await uploadJsonText(await file.text());
  e.target.value = '';
});

function renderDropScreen(main) {
  const zone = el('div', {
    class: 'dropzone',
    onclick: () => document.getElementById('fileInput').click(),
    ondragover: (e) => { e.preventDefault(); zone.classList.add('drag'); },
    ondragleave: () => zone.classList.remove('drag'),
    ondrop: async (e) => {
      e.preventDefault();
      zone.classList.remove('drag');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) await uploadJsonText(await file.text());
    },
  },
    el('h2', null, 'Waiting for a Surveyor recording'),
    el('p', { class: 'muted' }, 'Click "Send to Forge" in the Surveyor Chrome extension, or drop a Surveyor JSON export / blueprint.json here.'),
    el('div', { class: 'actions', style: 'justify-content:center; margin-top:16px;' },
      el('span', { class: 'primary' }, 'Choose JSON file'),
    ),
    loadError ? el('p', { class: 'err', style: 'margin-top:14px;' }, loadError) : null
  );
  main.append(zone);
}

function render() {
  document.querySelectorAll('#tabs button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
    btn.disabled = !blueprint && btn.dataset.tab !== 'overview';
  });

  const main = document.getElementById('content');
  main.replaceChildren();

  if (!blueprint) {
    document.getElementById('title').textContent = 'Surveyor Forge Studio';
    document.getElementById('meta').textContent = 'No recording loaded';
    renderDropScreen(main);
    return;
  }

  document.getElementById('title').textContent = 'Surveyor Forge — ' + blueprint.serviceName;
  document.getElementById('meta').textContent = blueprint.source.totalEndpoints + ' endpoints · ' + blueprint.auth.strategy;

  if (tab === 'overview') {
    main.append(
      el('div', { class: 'card' },
        el('h2', null, 'Service Summary'),
        el('p', null, 'Source: ', el('code', null, blueprint.source.adapter + ' schema v' + blueprint.source.schemaVersion), ' — ' + blueprint.source.totalCalls + ' recorded calls.'),
        el('p', null, 'Auth strategy: ', el('code', null, blueprint.auth.strategy), ' ', el('span', { class: 'pill ' + blueprint.auth.trace.level }, blueprint.auth.trace.level + ' ' + Math.round(blueprint.auth.trace.confidence * 100) + '%')),
        el('p', { class: 'muted' }, blueprint.auth.trace.reason),
      ),
      el('div', { class: 'card' },
        el('h2', null, 'Hosts'),
        el('ul', null, blueprint.hosts.map((h) => el('li', null, el('code', null, h.baseUrl), ' (' + h.endpointCount + ' endpoints, ' + h.protocols.join(', ') + ')')))
      )
    );
  } else if (tab === 'auth') {
    main.append(
      el('div', { class: 'card' },
        el('h2', null, 'Auth Recipe: ' + blueprint.auth.strategy),
        el('p', null, blueprint.auth.trace.reason),
        blueprint.auth.requiredInputs.length
          ? el('table', null,
              el('thead', null, el('tr', null, el('th', null, 'Input'), el('th', null, 'Env var'), el('th', null, 'Target'), el('th', null, 'Description'))),
              el('tbody', null, blueprint.auth.requiredInputs.map((i) => el('tr', null, el('td', null, el('code', null, i.name)), el('td', null, el('code', null, i.envVar)), el('td', null, el('code', null, i.target + ':' + i.location)), el('td', null, i.description))))
            )
          : el('p', { class: 'muted' }, 'No required credentials detected.')
      ),
      blueprint.auth.gaps.length
        ? el('div', { class: 'card' }, el('h3', null, 'Gaps'), el('ul', null, blueprint.auth.gaps.map((g) => el('li', null, g))))
        : null
    );
  } else if (tab === 'endpoints') {
    main.append(
      el('div', { class: 'card' },
        el('h2', null, 'Endpoints (' + blueprint.endpoints.length + ')'),
        el('table', null,
          el('thead', null, el('tr', null, el('th', null, 'Method'), el('th', null, 'Path'), el('th', null, 'ID'), el('th', null, 'Protocol'), el('th', null, 'Confidence'))),
          el('tbody', null, blueprint.endpoints.map((e) =>
            el('tr', null,
              el('td', null, el('code', null, e.method)),
              el('td', null, el('code', null, e.path)),
              el('td', null, el('code', null, e.id)),
              el('td', null, e.protocol),
              el('td', null, el('span', { class: 'pill ' + e.trace.level }, e.trace.level + ' ' + Math.round(e.trace.confidence * 100) + '%'))
            )
          ))
        )
      )
    );
  } else if (tab === 'flows') {
    if (!blueprint.flows.length) main.append(el('div', { class: 'card' }, el('p', { class: 'muted' }, 'No multi-step flows detected.')));
    for (const f of blueprint.flows) {
      main.append(el('div', { class: 'card' },
        el('h3', null, f.name, ' ', el('span', { class: 'pill ' + f.trace.level }, f.trace.level + ' ' + Math.round(f.trace.confidence * 100) + '%')),
        el('ol', null, f.calls.map((c) => el('li', null, el('code', null, c.method + ' ' + c.path),
          c.bindings.length ? el('ul', null, c.bindings.map((b) => el('li', { class: 'muted' }, 'binds ', el('code', null, b.toTarget + '.' + b.toLocation), ' <- call #' + (b.fromCallIndex + 1) + ' ' + b.fromPath + ' (' + b.trace.level + ')'))) : null
        )))
      ));
    }
  } else if (tab === 'warnings') {
    main.append(el('div', { class: 'card' },
      el('h2', null, 'Warnings (' + blueprint.warnings.length + ')'),
      blueprint.warnings.length
        ? el('ul', null, blueprint.warnings.map((w) => el('li', null, el('span', { class: 'pill ' + w.severity }, w.code), ' ', w.endpointKey ? el('code', null, w.endpointKey + ': ') : '', w.message)))
        : el('p', { class: 'muted' }, 'No warnings.')
    ));
  } else if (tab === 'overrides') {
    const ta = el('textarea', null, overridesText);
    ta.addEventListener('input', () => { overridesText = ta.value; });
    const status = el('span', { class: 'muted' });
    main.append(el('div', { class: 'card' },
      el('h2', null, 'Blueprint Overrides'),
      el('p', { class: 'muted' }, 'Edit overrides JSON and preview live, then download blueprint.overrides.json.'),
      ta,
      el('div', { class: 'actions' },
        el('button', { class: 'primary', onclick: async () => {
          try {
            const parsed = JSON.parse(overridesText);
            const res = await fetch('/api/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(parsed) });
            if (!res.ok) throw new Error(await res.text());
            blueprint = await res.json();
            status.textContent = 'Preview updated.';
            render();
          } catch (err) {
            status.textContent = 'Error: ' + err.message;
          }
        } }, 'Preview Overrides'),
        el('button', { class: 'ghost', onclick: () => {
          const blob = new Blob([overridesText], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'blueprint.overrides.json';
          a.click();
          URL.revokeObjectURL(a.href);
        } }, 'Download overrides.json'),
        status
      )
    ));
  } else if (tab === 'generate') {
    const select = el('select', { onchange: (e) => {
      genTarget = e.target.value;
      diskOutDir = './generated-' + blueprint.serviceName + '-' + genTarget;
      diskResult = null;
      diskError = '';
      render();
    } },
      el('option', { value: 'ts', ...(genTarget === 'ts' ? { selected: 'selected' } : {}) }, 'TypeScript SDK (ts)'),
      el('option', { value: 'mcp', ...(genTarget === 'mcp' ? { selected: 'selected' } : {}) }, 'MCP Server (mcp)'),
      el('option', { value: 'openapi', ...(genTarget === 'openapi' ? { selected: 'selected' } : {}) }, 'OpenAPI 3.1 (openapi)'),
      el('option', { value: 'python', ...(genTarget === 'python' ? { selected: 'selected' } : {}) }, 'Python SDK (python)'),
    );
    const standaloneCb = el('input', { type: 'checkbox', checked: genStandalone, onchange: (e) => { genStandalone = e.target.checked; } });
    const status = el('span', { class: 'muted' });
    const previewCard = el('div', { class: 'card' },
      el('h3', null, '1. Preview & Download'),
      el('div', { class: 'row' },
        select,
        el('label', { class: 'row', style: 'gap:6px;' }, standaloneCb, 'Standalone (zero deps)'),
        el('button', { class: 'primary', onclick: async () => {
          status.textContent = 'Generating...';
          const res = await fetch('/api/generate', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ target: genTarget, standalone: genStandalone }),
          });
          if (!res.ok) { status.textContent = 'Error generating'; return; }
          const data = await res.json();
          genFiles = data.files || [];
          genSelected = 0;
          render();
        } }, 'Preview files'),
        genFiles.length ? el('button', { class: 'ghost', onclick: () => {
          const blob = new Blob([JSON.stringify({ serviceName: blueprint.serviceName, target: genTarget, standalone: genStandalone, files: genFiles }, null, 2)], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = blueprint.serviceName + '-' + genTarget + '-bundle.json';
          a.click();
          URL.revokeObjectURL(a.href);
        } }, 'Download bundle JSON') : null,
        status
      ),
    );
    if (genFiles.length > 0) {
      const current = genFiles[genSelected] || genFiles[0];
      previewCard.append(
        el('div', { class: 'file-list' },
          genFiles.map((f, idx) => el('button', {
            class: idx === genSelected ? 'primary' : 'ghost',
            onclick: () => { genSelected = idx; render(); },
          }, f.path))
        ),
        el('div', { class: 'actions', style: 'margin-bottom:8px;' },
          el('code', null, current.path),
          el('button', { class: 'ghost', onclick: async (e) => {
            await navigator.clipboard.writeText(current.content);
            e.target.textContent = 'Copied';
            setTimeout(() => { e.target.textContent = 'Copy file'; }, 1200);
          } }, 'Copy file'),
        ),
        el('pre', null, current.content),
      );
    }

    const diskInput = el('input', { type: 'text', value: diskOutDir, placeholder: 'C:\\projects\\my-app\\src\\api', style: 'min-width:320px; flex:1;', oninput: (e) => { diskOutDir = e.target.value; } });
    const forceCb = el('input', { type: 'checkbox', checked: diskForce, onchange: (e) => { diskForce = e.target.checked; } });
    const diskCard = el('div', { class: 'card' },
      el('h3', null, '2. Write Directly to Project Folder'),
      el('p', { class: 'muted' }, 'Writes the generated integration directly into your repository while preserving custom override files.'),
      el('div', { class: 'row' },
        diskInput,
        el('label', { class: 'row', style: 'gap:6px;' }, forceCb, 'Force overwrite custom files'),
        el('button', { class: 'primary', onclick: async () => {
          diskError = '';
          diskResult = null;
          const res = await fetch('/api/export/disk', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ target: genTarget, standalone: genStandalone, outDir: diskOutDir, force: diskForce }),
          });
          const data = await res.json();
          if (!res.ok) diskError = data.error || 'Write failed';
          else diskResult = data;
          render();
        } }, 'Write to folder'),
      ),
      diskError ? el('p', { class: 'err' }, diskError) : null,
      diskResult ? el('div', { style: 'margin-top:12px;' },
        el('p', { class: 'ok' }, 'Written ' + diskResult.written.length + ' file(s) to ', el('code', null, diskResult.outDir), diskResult.skipped.length ? ' (preserved ' + diskResult.skipped.length + ')' : ''),
        diskResult.mcpConfig ? el('div', null,
          el('div', { class: 'actions', style: 'margin-bottom:6px;' },
            el('strong', null, 'MCP Client Config (copy into your agent settings):'),
            el('button', { class: 'ghost', onclick: async (e) => {
              await navigator.clipboard.writeText(JSON.stringify(diskResult.mcpConfig, null, 2));
              e.target.textContent = 'Copied';
              setTimeout(() => { e.target.textContent = 'Copy MCP config'; }, 1200);
            } }, 'Copy MCP config')
          ),
          el('pre', null, JSON.stringify(diskResult.mcpConfig, null, 2))
        ) : null
      ) : null
    );

    const whInput = el('input', { type: 'text', value: webhookUrl, placeholder: 'https://your-platform.example/api/import', style: 'min-width:280px; flex:1;', oninput: (e) => { webhookUrl = e.target.value; } });
    const whFormat = el('select', { onchange: (e) => { webhookFormat = e.target.value; } },
      el('option', { value: 'blueprint', ...(webhookFormat === 'blueprint' ? { selected: 'selected' } : {}) }, 'Blueprint JSON'),
      el('option', { value: 'openapi', ...(webhookFormat === 'openapi' ? { selected: 'selected' } : {}) }, 'OpenAPI 3.1 JSON'),
      el('option', { value: 'bundle', ...(webhookFormat === 'bundle' ? { selected: 'selected' } : {}) }, 'Generated Files Bundle'),
    );
    const whAuth = el('input', { type: 'password', value: webhookAuth, placeholder: 'Optional Authorization header', style: 'min-width:220px;', oninput: (e) => { webhookAuth = e.target.value; } });
    const whCard = el('div', { class: 'card' },
      el('h3', null, '3. Send to Webhook / Integration Endpoint'),
      el('p', { class: 'muted' }, 'POST the Blueprint, OpenAPI spec, or full generated file bundle directly to an internal service, CI endpoint, or automation webhook (e.g. n8n, Zapier, Make).'),
      el('div', { class: 'row' },
        whInput,
        whFormat,
        whAuth,
        el('button', { class: 'primary', onclick: async () => {
          webhookError = '';
          webhookResult = null;
          const headers = webhookAuth.trim() ? { authorization: webhookAuth.trim() } : {};
          const res = await fetch('/api/export/webhook', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url: webhookUrl, format: webhookFormat, target: genTarget, standalone: genStandalone, headers }),
          });
          const data = await res.json();
          if (!res.ok) webhookError = data.error || 'Push failed';
          else webhookResult = data;
          render();
        } }, 'Push'),
      ),
      webhookError ? el('p', { class: 'err' }, webhookError) : null,
      webhookResult ? el('div', { style: 'margin-top:10px;' },
        el('p', { class: webhookResult.ok ? 'ok' : 'err' }, 'HTTP ' + webhookResult.status + (webhookResult.ok ? ' — delivered' : ' — rejected')),
        webhookResult.responsePreview ? el('pre', null, webhookResult.responsePreview) : null
      ) : null
    );

    main.append(previewCard, diskCard, whCard);
  } else if (tab === 'verify') {
    const urlInput = el('input', { type: 'text', value: verifyBaseUrl, style: 'min-width:280px;', oninput: (e) => { verifyBaseUrl = e.target.value; } });
    const sessionCb = el('input', { type: 'checkbox', checked: verifyLocalSession, onchange: (e) => { verifyLocalSession = e.target.checked; } });
    const mutCb = el('input', { type: 'checkbox', checked: verifyAllowMutations, onchange: (e) => { verifyAllowMutations = e.target.checked; } });
    const status = el('span', { class: 'muted' });
    const card = el('div', { class: 'card' },
      el('h2', null, 'Live Endpoint Verification'),
      el('div', { class: 'row' },
        urlInput,
        el('label', { class: 'row', style: 'gap:6px;' }, sessionCb, 'Use localSession'),
        el('label', { class: 'row', style: 'gap:6px;' }, mutCb, 'Allow mutations'),
        el('button', { class: 'primary', onclick: async () => {
          status.textContent = 'Running...';
          const res = await fetch('/api/verify', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ baseUrl: verifyBaseUrl, useLocalSession: verifyLocalSession, allowMutations: verifyAllowMutations }),
          });
          if (!res.ok) { status.textContent = 'Error running verify'; return; }
          verifyReport = await res.json();
          render();
        } }, 'Run verification'),
        status
      ),
    );
    if (verifyReport) {
      card.append(
        el('p', null, 'Passed: ' + verifyReport.passed + ' · Failed: ' + verifyReport.failed + ' · Skipped: ' + verifyReport.skipped),
        el('table', null,
          el('thead', null, el('tr', null, el('th', null, 'Status'), el('th', null, 'Method'), el('th', null, 'Path'), el('th', null, 'Detail'))),
          el('tbody', null, verifyReport.results.map((r) => el('tr', null,
            el('td', null, el('span', { class: 'pill ' + r.status }, r.status.toUpperCase())),
            el('td', null, el('code', null, r.method)),
            el('td', null, el('code', null, r.path)),
            el('td', null, (r.httpStatus ? 'HTTP ' + r.httpStatus + ' (' + (r.durationMs || 0) + ' ms)' : (r.reason || '')),
              r.schemaIssues && r.schemaIssues.length ? el('div', { class: 'muted' }, r.schemaIssues.join('; ')) : null
            )
          )))
        )
      );
    }
    main.append(card);
  }
}

document.querySelectorAll('#tabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    tab = btn.dataset.tab;
    render();
  });
});

// Live bridge: auto-reload when Surveyor pushes a new recording into /api/load
if (typeof EventSource !== 'undefined') {
  const es = new EventSource('/api/events');
  es.addEventListener('open', () => { document.getElementById('liveBadge').hidden = false; });
  es.addEventListener('blueprint', async () => {
    const res = await fetch('/api/blueprint');
    if (res.ok) setBlueprint(await res.json());
  });
  es.addEventListener('error', () => { document.getElementById('liveBadge').hidden = true; });
}

fetch('/api/blueprint').then((r) => r.ok ? r.json() : null).then((bp) => setBlueprint(bp));
</script>
</body>
</html>`;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

export function createUiServer(
  initialBlueprint: Blueprint | null = null,
  options: { rawRecording?: unknown; registry?: TargetRegistry } = {},
): Server {
  let current: Blueprint | null = initialBlueprint;
  let rawRecording: unknown = options.rawRecording;
  const sseClients = new Set<ServerResponse>();

  const broadcastBlueprint = (bp: Blueprint) => {
    const msg = `event: blueprint\ndata: ${JSON.stringify({ serviceName: bp.serviceName, endpoints: bp.endpoints.length })}\n\n`;
    for (const client of sseClients) {
      try { client.write(msg); } catch { sseClients.delete(client); }
    }
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (req.method === 'OPTIONS') {
      setCorsHeaders(res);
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/') {
      setCorsHeaders(res);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(renderUiHtml());
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      setCorsHeaders(res);
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      sseClients.add(res);
      req.on('close', () => { sseClients.delete(res); });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/health') {
      sendJson(res, 200, { ok: true, serviceName: current?.serviceName ?? null });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/blueprint') {
      if (!current) {
        setCorsHeaders(res);
        res.writeHead(204);
        res.end();
        return;
      }
      sendJson(res, 200, current);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/load') {
      void readBody(req).then((body) => {
        try {
          const parsed = JSON.parse(body || '{}') as Record<string, unknown>;
          if (parsed.blueprintVersion === 1) {
            current = parsed as unknown as Blueprint;
            rawRecording = undefined;
          } else {
            rawRecording = parsed;
            current = buildBlueprint(parsed);
          }
          broadcastBlueprint(current);
          sendJson(res, 200, current);
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/preview') {
      void readBody(req).then((body) => {
        if (!current) {
          sendJson(res, 400, { error: 'No blueprint loaded' });
          return;
        }
        try {
          const overrides = JSON.parse(body || '{}') as BlueprintOverrides;
          if (rawRecording) {
            current = buildBlueprint(rawRecording, { overrides });
          } else {
            const next: Blueprint = structuredClone(current);
            if (overrides.serviceName) next.serviceName = overrides.serviceName;
            if (overrides.baseUrls) {
              for (const h of next.hosts) if (overrides.baseUrls[h.host]) h.baseUrl = overrides.baseUrls[h.host];
            }
            if (overrides.ignoreEndpoints?.length) {
              const ignore = new Set(overrides.ignoreEndpoints);
              next.endpoints = next.endpoints.filter((e) => !ignore.has(e.key));
              next.source.totalEndpoints = next.endpoints.length;
            }
            current = next;
          }
          sendJson(res, 200, current);
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/generate') {
      void readBody(req).then((body) => {
        if (!current || !options.registry) {
          sendJson(res, 400, { error: !current ? 'No blueprint loaded' : 'No target registry configured' });
          return;
        }
        try {
          const reqData = JSON.parse(body || '{}') as { target?: string; standalone?: boolean };
          const target = options.registry.get(reqData.target ?? 'ts');
          if (!target) {
            sendJson(res, 400, { error: `Unknown target "${reqData.target}"` });
            return;
          }
          const files = target.generate(current, { standalone: Boolean(reqData.standalone) });
          sendJson(res, 200, { files });
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/export/disk') {
      void readBody(req).then((body) => {
        if (!current || !options.registry) {
          sendJson(res, 400, { error: !current ? 'No blueprint loaded' : 'No target registry configured' });
          return;
        }
        try {
          const reqData = JSON.parse(body || '{}') as { target?: string; standalone?: boolean; outDir?: string; force?: boolean };
          const targetName = reqData.target ?? 'ts';
          const target = options.registry.get(targetName);
          if (!target) {
            sendJson(res, 400, { error: `Unknown target "${targetName}"` });
            return;
          }
          const files = target.generate(current, { standalone: Boolean(reqData.standalone) });
          const result = writeFilesToDirectory(files, reqData.outDir ?? '', { force: reqData.force });
          sendJson(res, 200, {
            ...result,
            ...(targetName === 'mcp' ? { mcpConfig: buildMcpClientConfig(current, result.outDir) } : {}),
          });
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/export/webhook') {
      void readBody(req).then(async (body) => {
        if (!current) {
          sendJson(res, 400, { error: 'No blueprint loaded' });
          return;
        }
        try {
          const reqData = JSON.parse(body || '{}') as {
            url?: string;
            format?: 'blueprint' | 'openapi' | 'bundle';
            target?: string;
            standalone?: boolean;
            headers?: Record<string, string>;
          };
          const format = reqData.format ?? 'blueprint';
          let payload: unknown = current;
          if (format === 'openapi') {
            payload = buildOpenApiSpec(current);
          } else if (format === 'bundle') {
            if (!options.registry) {
              sendJson(res, 400, { error: 'No target registry configured' });
              return;
            }
            const targetName = reqData.target ?? 'ts';
            const target = options.registry.get(targetName);
            if (!target) {
              sendJson(res, 400, { error: `Unknown target "${targetName}"` });
              return;
            }
            payload = {
              serviceName: current.serviceName,
              target: targetName,
              blueprint: current,
              files: target.generate(current, { standalone: Boolean(reqData.standalone) }),
            };
          }
          const result = await pushToWebhook({ url: reqData.url ?? '', payload, headers: reqData.headers });
          sendJson(res, 200, result);
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/verify') {
      void readBody(req).then(async (body) => {
        if (!current) {
          sendJson(res, 400, { error: 'No blueprint loaded' });
          return;
        }
        try {
          const reqData = JSON.parse(body || '{}') as {
            baseUrl?: string;
            useLocalSession?: boolean;
            allowMutations?: boolean;
            env?: Record<string, string>;
          };
          const report = await verifyBlueprint(current, {
            baseUrl: reqData.baseUrl,
            useLocalSession: reqData.useLocalSession,
            allowMutations: reqData.allowMutations,
            env: reqData.env,
          });
          sendJson(res, 200, report);
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  server.on('close', () => {
    for (const client of sseClients) {
      try { client.end(); } catch { /* ignore */ }
    }
    sseClients.clear();
  });

  return server;
}
