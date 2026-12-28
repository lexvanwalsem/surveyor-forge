import { createServer, type Server } from 'node:http';
import { buildBlueprint, type Blueprint, type BlueprintOverrides } from '@surveyor-forge/core';

function renderUiHtml(serviceName: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Surveyor Forge — ${serviceName}</title>
<style>
  :root { color-scheme: light dark; --bg: #0f1115; --card: #171a21; --line: #2a2f3a; --text: #eef1f6; --muted: #98a2b3; --accent: #22c55e; --warn: #f59e0b; }
  @media (prefers-color-scheme: light) { :root { --bg: #f6f8fa; --card: #ffffff; --line: #d8dee4; --text: #111827; --muted: #57606a; --accent: #15803d; --warn: #b45309; } }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); }
  header { padding: 16px 24px; border-bottom: 1px solid var(--line); display: flex; align-items: center; gap: 16px; background: var(--card); }
  header h1 { margin: 0; font-size: 18px; }
  .pill { font-size: 12px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); }
  .pill.high { border-color: var(--accent); color: var(--accent); }
  .pill.heuristic, .pill.warn { border-color: var(--warn); color: var(--warn); }
  nav { display: flex; gap: 8px; padding: 12px 24px; border-bottom: 1px solid var(--line); background: var(--card); flex-wrap: wrap; }
  nav button { background: transparent; color: var(--muted); border: 1px solid transparent; padding: 6px 12px; border-radius: 8px; cursor: pointer; font: inherit; }
  nav button.active { color: var(--text); border-color: var(--line); background: var(--bg); }
  main { max-width: 1100px; margin: 0 auto; padding: 24px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; }
  textarea { width: 100%; min-height: 260px; font: 12.5px/1.4 ui-monospace, monospace; background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 8px; padding: 12px; }
  .actions { display: flex; gap: 10px; margin-top: 12px; }
  button.primary { background: var(--accent); color: #fff; border: 0; border-radius: 8px; padding: 8px 14px; cursor: pointer; font-weight: 600; }
  button.ghost { background: transparent; color: var(--text); border: 1px solid var(--line); border-radius: 8px; padding: 8px 14px; cursor: pointer; }
  .muted { color: var(--muted); }
</style>
</head>
<body>
<header>
  <h1 id="title">Surveyor Forge</h1>
  <span class="pill" id="meta"></span>
</header>
<nav id="tabs">
  <button data-tab="overview" class="active">Overview</button>
  <button data-tab="auth">Auth Recipe</button>
  <button data-tab="endpoints">Endpoints</button>
  <button data-tab="flows">Flows</button>
  <button data-tab="warnings">Warnings</button>
  <button data-tab="overrides">Overrides</button>
</nav>
<main id="content"></main>
<script>
let blueprint = null;
let tab = 'overview';
let overridesText = '';

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, String(v));
  }
  for (const ch of children.flat()) if (ch !== null && ch !== undefined) node.append(ch);
  return node;
}

function render() {
  if (!blueprint) return;
  document.getElementById('title').textContent = 'Surveyor Forge — ' + blueprint.serviceName;
  document.getElementById('meta').textContent = blueprint.source.totalEndpoints + ' endpoints · ' + blueprint.auth.strategy;
  const main = document.getElementById('content');
  main.replaceChildren();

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
  }
}

document.querySelectorAll('#tabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    tab = btn.dataset.tab;
    render();
  });
});

fetch('/api/blueprint').then((r) => r.json()).then((bp) => {
  blueprint = bp;
  overridesText = JSON.stringify({
    serviceName: bp.serviceName,
    baseUrls: Object.fromEntries(bp.hosts.map((h) => [h.host, h.baseUrl])),
    ignoreEndpoints: [],
    endpoints: {},
  }, null, 2);
  render();
});
</script>
</body>
</html>`;
}

export function createUiServer(initialBlueprint: Blueprint, options: { rawRecording?: unknown } = {}): Server {
  let current = initialBlueprint;

  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(renderUiHtml(current.serviceName));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, serviceName: current.serviceName }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/blueprint') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(current));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/preview') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const overrides = JSON.parse(body || '{}') as BlueprintOverrides;
          if (options.rawRecording) {
            current = buildBlueprint(options.rawRecording, { overrides });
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
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(current));
        } catch (err) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        }
      });
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });
}
