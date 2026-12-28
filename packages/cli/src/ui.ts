import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { buildBlueprint, type Blueprint, type BlueprintOverrides, type TargetRegistry } from '@surveyor-forge/core';
import { buildOpenApiSpec } from '@surveyor-forge/target-openapi';
import { buildMcpClientConfig, pushToWebhook, writeFilesToDirectory } from './destinations.js';
import { verifyBlueprint } from './verify.js';

const LOGO_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3fd69c"/><stop offset="1" stop-color="#1b8a56"/></linearGradient><linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbbf24"/><stop offset="1" stop-color="#d97706"/></linearGradient></defs><g fill="none" stroke="url(#g)" stroke-width="9" stroke-linejoin="round" stroke-linecap="round"><path d="M58 10 C92 8 120 34 116 68 C112 100 80 120 50 112 C22 104 8 78 14 50 C20 24 36 12 58 10Z"/><path d="M72 28 C94 28 106 48 102 68 C98 88 78 100 58 94 C38 88 30 68 38 52 C44 38 56 28 72 28Z"/></g><path d="M71 42 L73.6 48.4 L80 51 L73.6 53.6 L71 60 L68.4 53.6 L62 51 L68.4 48.4 Z" fill="#f59e0b"/><path d="M50 64 H88 V70 C88 74 84 76 79 77 L81 84 H87 V89 H55 V84 H61 L63 77 C56 76 50 71 46 66 C48 64.6 49 64 50 64 Z" fill="url(#f)"/></svg>`,
);

const FAVICON_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3fd69c"/><stop offset="1" stop-color="#1b8a56"/></linearGradient></defs><path d="M14.5 2.5 C23 2 30 8.5 29 17 C28 25 20 30 12.5 28 C5.5 26 2 19.5 3.5 12.5 C5 6 9 3 14.5 2.5Z" fill="none" stroke="url(#g)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/><path d="M17 8.5 L18 11 L20.5 12 L18 13 L17 15.5 L16 13 L13.5 12 L16 11 Z" fill="#f59e0b"/><path d="M10.5 17 H23 V19 C23 20.2 21.8 20.9 20.2 21.2 L20.8 23.2 H22.5 V25 H12.5 V23.2 H14.2 L14.8 21.2 C12.5 20.9 10.6 19.4 9.5 17.6 Z" fill="#f59e0b"/></svg>`,
);

const TOPO_LIGHT = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 600 240' width='600' height='240'%3E%3Cg fill='none' stroke='%2317794a' stroke-opacity='0.22' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='M0 18 Q150 4 300 10 T600 18'/%3E%3Cpath d='M0 53 Q150 66 300 40 T600 53'/%3E%3Cpath d='M0 81 Q150 64 300 70 T600 81'/%3E%3Cpath d='M0 108 Q150 122 300 100 T600 108'/%3E%3Cpath d='M0 138 Q150 120 300 134 T600 138'/%3E%3Cpath d='M0 163 Q150 176 300 160 T600 163'/%3E%3Cpath d='M0 186 Q150 170 300 194 T600 186'/%3E%3Cpath d='M0 218 Q150 232 300 216 T600 218'/%3E%3C/g%3E%3C/svg%3E")`;
const TOPO_SOFT_LIGHT = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 600 240' width='600' height='240'%3E%3Cg fill='none' stroke='%2317794a' stroke-opacity='0.1' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='M0 18 Q150 4 300 10 T600 18'/%3E%3Cpath d='M0 53 Q150 66 300 40 T600 53'/%3E%3Cpath d='M0 81 Q150 64 300 70 T600 81'/%3E%3Cpath d='M0 108 Q150 122 300 100 T600 108'/%3E%3Cpath d='M0 138 Q150 120 300 134 T600 138'/%3E%3Cpath d='M0 163 Q150 176 300 160 T600 163'/%3E%3Cpath d='M0 186 Q150 170 300 194 T600 186'/%3E%3Cpath d='M0 218 Q150 232 300 216 T600 218'/%3E%3C/g%3E%3C/svg%3E")`;
const TOPO_DARK = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 600 240' width='600' height='240'%3E%3Cg fill='none' stroke='%2346d192' stroke-opacity='0.26' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='M0 18 Q150 4 300 10 T600 18'/%3E%3Cpath d='M0 53 Q150 66 300 40 T600 53'/%3E%3Cpath d='M0 81 Q150 64 300 70 T600 81'/%3E%3Cpath d='M0 108 Q150 122 300 100 T600 108'/%3E%3Cpath d='M0 138 Q150 120 300 134 T600 138'/%3E%3Cpath d='M0 163 Q150 176 300 160 T600 163'/%3E%3Cpath d='M0 186 Q150 170 300 194 T600 186'/%3E%3Cpath d='M0 218 Q150 232 300 216 T600 218'/%3E%3C/g%3E%3C/svg%3E")`;
const TOPO_SOFT_DARK = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 600 240' width='600' height='240'%3E%3Cg fill='none' stroke='%2346d192' stroke-opacity='0.11' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='M0 18 Q150 4 300 10 T600 18'/%3E%3Cpath d='M0 53 Q150 66 300 40 T600 53'/%3E%3Cpath d='M0 81 Q150 64 300 70 T600 81'/%3E%3Cpath d='M0 108 Q150 122 300 100 T600 108'/%3E%3Cpath d='M0 138 Q150 120 300 134 T600 138'/%3E%3Cpath d='M0 163 Q150 176 300 160 T600 163'/%3E%3Cpath d='M0 186 Q150 170 300 194 T600 186'/%3E%3Cpath d='M0 218 Q150 232 300 216 T600 218'/%3E%3C/g%3E%3C/svg%3E")`;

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
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Surveyor Forge Studio</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${FAVICON_SVG}">
<style>
  /* Matches Surveyor's "contour" design system: forest green on soft sage, amber markers, red only for errors. */
  :root {
    color-scheme: light dark;
    --bg: #f6f7f5;
    --surface: #ffffff;
    --panel: #eceeeb;
    --text: #17231c;
    --muted: #5f6e65;
    --line: #dde1dc;
    --accent: #17794a;
    --accent-weak: #e7f2ec;
    --amber: #f59e0b;
    --amber-weak: #fff1d0;
    --danger: #d6402b;
    --danger-weak: #fde9e5;
    --ok: #17803d;
    --ok-weak: #dff3e6;
    --shadow: 0 1px 2px rgba(15, 50, 30, .06), 0 3px 10px rgba(15, 50, 30, .06);
    --radius: 12px;
    --m-get: #0b6fb3;
    --m-post: #17803d;
    --m-put: #b45f06;
    --m-delete: #d6402b;
    --t-string: #17794a;
    --t-number: #b45f06;
    --t-object: #3d5a80;
    --topo: ${TOPO_LIGHT};
    --topo-soft: ${TOPO_SOFT_LIGHT};
    font: 15.5px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0f1311;
      --surface: #151a17;
      --panel: #1c221e;
      --text: #e3eee6;
      --muted: #8fa798;
      --line: #29312c;
      --accent: #46d192;
      --accent-weak: #14291f;
      --amber: #fbbf24;
      --amber-weak: #3a2c0a;
      --danger: #ff7a66;
      --danger-weak: #3a1f1b;
      --ok: #5fd08a;
      --ok-weak: #123122;
      --shadow: 0 1px 2px rgba(0, 0, 0, .45);
      --m-get: #5bb8ee;
      --m-post: #5fd08a;
      --m-put: #f2b25c;
      --m-delete: #ff7a66;
      --t-string: #46d192;
      --t-number: #f2b25c;
      --t-object: #9bb4d8;
      --topo: ${TOPO_DARK};
      --topo-soft: ${TOPO_SOFT_DARK};
    }
  }

  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); min-height: 100vh; display: flex; flex-direction: column; }
  button, input, select, textarea { font: inherit; color: inherit; }

  header {
    position: relative; overflow: hidden;
    display: flex; align-items: center; gap: 12px; padding: 12px 20px;
    background: var(--surface); border-bottom: 1px solid var(--line); flex-wrap: wrap; row-gap: 8px;
  }
  header > * { position: relative; }
  header::before {
    content: ''; position: absolute; top: 0; right: 0; bottom: 0; left: 35%;
    background: var(--topo) 0 0 / 900px 360px repeat;
    -webkit-mask-image: linear-gradient(to left, #000 0%, transparent 100%);
    mask-image: linear-gradient(to left, #000 0%, transparent 100%);
    pointer-events: none;
  }
  .logo { display: block; border-radius: 8px; }
  header h1 { font-size: 19px; margin: 0; letter-spacing: -.01em; white-space: nowrap; }
  .spacer { flex: 1; }
  .stat { padding: 3px 12px; border-radius: 999px; background: var(--panel); font-size: 13.5px; white-space: nowrap; }
  .stat.live { background: var(--ok-weak); color: var(--ok); font-weight: 600; display: inline-flex; align-items: center; gap: 7px; }
  .live-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ok); }

  nav.navwrap { padding: 12px 20px 0; background: var(--bg); }
  .seg { display: inline-flex; background: var(--panel); border-radius: 10px; padding: 3px; gap: 2px; flex-wrap: wrap; }
  .seg button { border: 0; background: none; padding: 6px 14px; border-radius: 8px; color: var(--muted); cursor: pointer; font-size: 14px; transition: color .12s, background .12s; }
  .seg button:hover:not(:disabled) { color: var(--text); background: color-mix(in srgb, var(--surface) 50%, transparent); }
  .seg button.active { background: var(--surface); color: var(--text); font-weight: 600; box-shadow: var(--shadow); }
  .seg button:disabled { opacity: .45; cursor: not-allowed; }

  main { position: relative; flex: 1; width: 100%; max-width: 1180px; margin: 0 auto; padding: 20px 20px 44px; }
  main::before {
    content: ''; position: fixed; top: 58px; left: 0; right: 0; height: 150px; z-index: 0;
    background: var(--topo-soft) 0 0 / 900px 360px repeat;
    -webkit-mask-image: linear-gradient(to bottom, #000, transparent);
    mask-image: linear-gradient(to bottom, #000, transparent);
    pointer-events: none;
  }
  main > * { position: relative; z-index: 1; }

  button, .btn {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 7px 14px; border: 1px solid var(--line); border-radius: 10px;
    background: var(--surface); cursor: pointer; transition: border-color .12s, background .12s; white-space: nowrap;
  }
  button:hover, .btn:hover { border-color: var(--accent); background: var(--accent-weak); }
  button.primary, .btn.primary { background: var(--amber); border-color: var(--amber); color: #2b1d00; font-weight: 700; }
  button.primary:hover, .btn.primary:hover { filter: brightness(.95); background: var(--amber); }
  button:focus-visible, input:focus, select:focus, textarea:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
  input[type="text"], input[type="password"], select {
    padding: 7px 11px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface);
  }
  input[type="checkbox"] { accent-color: var(--accent); }
  textarea {
    width: 100%; min-height: 260px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 10px;
    background: var(--panel); font: 13px/1.5 ui-monospace, "Cascadia Mono", Consolas, monospace;
  }

  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .metric { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 13px 16px; box-shadow: var(--shadow); }
  .metric .label { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; }
  .metric .value { font-size: 26px; font-weight: 650; font-variant-numeric: tabular-nums; margin-top: 2px; }
  .metric .value.small { font-size: 16px; line-height: 1.8; }

  .card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 18px 20px; margin-bottom: 16px; box-shadow: var(--shadow); }
  .card h2 { margin: 0 0 8px; font-size: 19px; letter-spacing: -.01em; }
  .card h3 { margin: 0 0 8px; font-size: 16px; }

  .dropzone {
    border: 2px dashed var(--line); border-radius: 16px; padding: 64px 24px 96px; text-align: center;
    background: var(--surface) var(--topo-soft) 50% 100% / 900px 360px repeat-x;
    box-shadow: var(--shadow); cursor: pointer; transition: border-color .15s, background-color .15s;
  }
  .dropzone.drag { border-color: var(--accent); background-color: var(--accent-weak); }
  .dropzone h2 { margin: 14px 0 6px; font-size: 21px; }

  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
  tbody tr:hover { background: var(--panel); }
  tbody tr:last-child td { border-bottom: 0; }
  th { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; }

  code, pre { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 13.5px; }
  pre { background: var(--panel); border-radius: 10px; padding: 14px 16px; overflow: auto; max-height: 460px; white-space: pre; line-height: 1.55; margin: 0; }

  .pill { display: inline-block; padding: 0 9px; border-radius: 999px; background: var(--panel); font-size: 12.5px; line-height: 22px; white-space: nowrap; }
  .pill.high, .pill.pass, .pill.ok { background: var(--ok-weak); color: var(--ok); font-weight: 600; }
  .pill.medium { background: var(--accent-weak); color: var(--accent); font-weight: 600; }
  .pill.heuristic, .pill.warn, .pill.skipped { background: var(--amber-weak); color: var(--t-number); font-weight: 600; }
  .pill.fail, .pill.err { background: var(--danger-weak); color: var(--danger); font-weight: 600; }

  .mpill {
    display: inline-block; min-width: 56px; text-align: center; padding: 1px 8px; border-radius: 6px;
    font-size: 12px; font-weight: 700; letter-spacing: .03em; line-height: 21px;
    background: color-mix(in srgb, var(--c) 15%, transparent); color: var(--c); --c: var(--m-get);
  }
  .mpill.POST { --c: var(--m-post); }
  .mpill.PUT, .mpill.PATCH { --c: var(--m-put); }
  .mpill.DELETE { --c: var(--m-delete); }

  .bar { display: inline-block; width: 58px; height: 6px; background: var(--line); border-radius: 3px; vertical-align: middle; margin-right: 8px; overflow: hidden; }
  .bar > i { display: block; height: 100%; background: var(--accent); }
  .bar.heuristic > i { background: var(--t-number); }

  .flowlist { display: grid; gap: 12px; }
  .flowstep { display: flex; gap: 12px; align-items: flex-start; position: relative; padding-bottom: 12px; }
  .flowstep:not(:last-child)::after {
    content: ''; position: absolute; left: 12px; top: 28px; bottom: 0;
    border-left: 2px dashed color-mix(in srgb, var(--amber) 75%, transparent);
  }
  .wp { display: inline-grid; place-items: center; min-width: 26px; height: 26px; border-radius: 50%; background: var(--amber); color: #2b1d00; font-weight: 800; font-size: 13px; flex: none; position: relative; z-index: 1; }
  .flowbody { flex: 1; min-width: 0; }
  .binding { font-size: 13px; color: var(--muted); margin-top: 3px; }
  .binding code { background: var(--panel); border-radius: 5px; padding: 1px 6px; color: var(--t-object); }

  .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .actions { display: flex; gap: 10px; margin-top: 12px; align-items: center; flex-wrap: wrap; }
  .file-list { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
  .hint { padding: 9px 13px; border-radius: 10px; background: var(--panel); color: var(--muted); border: 1px dashed var(--line); font-size: 13.5px; margin-top: 10px; }
  .muted { color: var(--muted); }
  .err { color: var(--danger); font-weight: 600; }
  .ok { color: var(--ok); font-weight: 600; }
</style>
</head>
<body>
<header>
  <img class="logo" src="data:image/svg+xml,${LOGO_SVG}" width="34" height="34" alt="Surveyor Forge">
  <h1 id="title">Surveyor Forge</h1>
  <span class="stat" id="meta">No recording loaded</span>
  <span class="stat live" id="liveBadge" hidden><span class="live-dot"></span>Live bridge</span>
  <span class="spacer"></span>
  <label class="btn" style="cursor:pointer;">
    Load JSON
    <input id="fileInput" type="file" accept=".json,application/json" hidden>
  </label>
</header>
<nav class="navwrap">
  <div class="seg" id="tabs">
    <button data-tab="overview" class="active">Overview</button>
    <button data-tab="auth">Auth Recipe</button>
    <button data-tab="endpoints">Endpoints</button>
    <button data-tab="flows">Flows</button>
    <button data-tab="warnings">Warnings</button>
    <button data-tab="overrides">Overrides</button>
    <button data-tab="generate">Generate &amp; Integrate</button>
    <button data-tab="verify">Verify</button>
  </div>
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
    el('img', { src: 'data:image/svg+xml,${LOGO_SVG}', width: 76, height: 76, alt: 'Surveyor Forge' }),
    el('h2', null, 'Waiting for a Surveyor recording'),
    el('p', { class: 'muted' }, 'Click "Send to Forge" in the Surveyor Chrome extension, or drop a Surveyor JSON export or blueprint.json here.'),
    el('div', { class: 'actions', style: 'justify-content:center; margin-top:18px;' },
      el('span', { class: 'btn primary' }, 'Choose JSON file'),
    ),
    loadError ? el('p', { class: 'err', style: 'margin-top:14px;' }, loadError) : null
  );
  main.append(zone);
}

function metricCard(label, value, small) {
  return el('div', { class: 'metric' },
    el('div', { class: 'label' }, label),
    el('div', { class: 'value' + (small ? ' small' : '') }, String(value))
  );
}

function confBar(level, score) {
  const pct = Math.round(score * 100);
  return el('span', null,
    el('span', { class: 'bar' + (level === 'heuristic' ? ' heuristic' : '') }, el('i', { style: 'width:' + pct + '%' })),
    el('span', { class: 'pill ' + level }, level + ' ' + pct + '%')
  );
}

function render() {
  document.querySelectorAll('#tabs button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
    btn.disabled = !blueprint && btn.dataset.tab !== 'overview';
  });

  const main = document.getElementById('content');
  main.replaceChildren();

  if (!blueprint) {
    document.getElementById('title').textContent = 'Surveyor Forge';
    document.getElementById('meta').textContent = 'No recording loaded';
    renderDropScreen(main);
    return;
  }

  document.getElementById('title').textContent = 'Surveyor Forge — ' + blueprint.serviceName;
  document.getElementById('meta').textContent = blueprint.source.totalEndpoints + ' endpoints · ' + blueprint.source.totalCalls + ' calls';

  if (tab === 'overview') {
    main.append(
      el('div', { class: 'cards' },
        metricCard('Endpoints', blueprint.source.totalEndpoints),
        metricCard('Recorded calls', blueprint.source.totalCalls),
        metricCard('Flows', blueprint.flows.length),
        metricCard('Warnings', blueprint.warnings.length),
        metricCard('Auth', blueprint.auth.strategy, true),
      ),
      el('div', { class: 'card' },
        el('h2', null, 'Service Summary'),
        el('p', null, 'Source: ', el('code', null, blueprint.source.adapter + ' schema v' + blueprint.source.schemaVersion)),
        el('p', null, 'Auth confidence: ', confBar(blueprint.auth.trace.level, blueprint.auth.trace.confidence)),
        el('p', { class: 'muted' }, blueprint.auth.trace.reason),
      ),
      el('div', { class: 'card' },
        el('h2', null, 'Hosts'),
        el('table', null,
          el('thead', null, el('tr', null, el('th', null, 'Base URL'), el('th', null, 'Endpoints'), el('th', null, 'Protocols'), el('th', null, 'Constant Headers'))),
          el('tbody', null, blueprint.hosts.map((h) =>
            el('tr', null,
              el('td', null, el('code', null, h.baseUrl)),
              el('td', null, String(h.endpointCount)),
              el('td', null, h.protocols.map((p) => el('span', { class: 'pill', style: 'margin-right:4px;' }, p))),
              el('td', { class: 'muted' }, Object.keys(h.constantHeaders || {}).join(', ') || '-')
            )
          ))
        )
      )
    );
  } else if (tab === 'auth') {
    main.append(
      el('div', { class: 'card' },
        el('h2', null, 'Auth Recipe: ' + blueprint.auth.strategy),
        el('p', null, blueprint.auth.trace.reason),
        blueprint.auth.requiredInputs.length
          ? el('table', null,
              el('thead', null, el('tr', null, el('th', null, 'Input'), el('th', null, 'Env variable'), el('th', null, 'Target'), el('th', null, 'Description'))),
              el('tbody', null, blueprint.auth.requiredInputs.map((i) => el('tr', null, el('td', null, el('code', null, i.name)), el('td', null, el('code', null, i.envVar)), el('td', null, el('code', null, i.target + ':' + i.location)), el('td', null, i.description))))
            )
          : el('p', { class: 'muted' }, 'No required credentials detected.')
      ),
      blueprint.auth.gaps.length
        ? el('div', { class: 'card' }, el('h3', null, 'Gaps & Warnings'), el('ul', null, blueprint.auth.gaps.map((g) => el('li', null, g))))
        : null
    );
  } else if (tab === 'endpoints') {
    main.append(
      el('div', { class: 'card' },
        el('h2', null, 'Endpoints (' + blueprint.endpoints.length + ')'),
        el('table', null,
          el('thead', null, el('tr', null, el('th', null, 'Method'), el('th', null, 'Path'), el('th', null, 'Generated ID'), el('th', null, 'Protocol'), el('th', null, 'Confidence'))),
          el('tbody', null, blueprint.endpoints.map((e) =>
            el('tr', null,
              el('td', null, el('span', { class: 'mpill ' + e.method }, e.method)),
              el('td', null, el('code', null, e.path)),
              el('td', null, el('code', null, e.id)),
              el('td', null, el('span', { class: 'pill' }, e.protocol)),
              el('td', null, confBar(e.trace.level, e.trace.confidence))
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
        el('div', { class: 'flowlist', style: 'margin-top:12px;' },
          f.calls.map((c) => el('div', { class: 'flowstep' },
            el('span', { class: 'wp' }, String(c.index + 1)),
            el('div', { class: 'flowbody' },
              el('div', { class: 'row' }, el('span', { class: 'mpill ' + c.method }, c.method), el('code', null, c.path)),
              c.bindings.map((b) => el('div', { class: 'binding' },
                'uses ', el('code', null, b.fromPath), ' from step ' + (b.fromCallIndex + 1) + ' → ',
                el('code', null, b.toTarget + '.' + b.toLocation), ' ',
                el('span', { class: 'pill ' + b.trace.level }, b.trace.level)
              ))
            )
          ))
        )
      ));
    }
  } else if (tab === 'warnings') {
    main.append(el('div', { class: 'card' },
      el('h2', null, 'Warnings (' + blueprint.warnings.length + ')'),
      blueprint.warnings.length
        ? el('ul', null, blueprint.warnings.map((w) => el('li', { style: 'margin-bottom:6px;' }, el('span', { class: 'pill ' + w.severity }, w.code), ' ', w.endpointKey ? el('code', null, w.endpointKey + ': ') : '', w.message)))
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
        el('button', { onclick: () => {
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
        genFiles.length ? el('button', { onclick: () => {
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
            class: idx === genSelected ? 'primary' : '',
            onclick: () => { genSelected = idx; render(); },
          }, f.path))
        ),
        el('div', { class: 'actions', style: 'margin-bottom:8px;' },
          el('code', null, current.path),
          el('button', { onclick: async (e) => {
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
      el('p', { class: 'muted' }, 'Writes the generated integration straight into your repository while preserving custom override files.'),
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
            el('button', { onclick: async (e) => {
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
    const urlInput = el('input', { type: 'text', value: verifyBaseUrl, style: 'min-width:280px; flex:1;', oninput: (e) => { verifyBaseUrl = e.target.value; } });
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
        el('div', { class: 'cards', style: 'margin-top:14px;' },
          metricCard('Passed', verifyReport.passed),
          metricCard('Failed', verifyReport.failed),
          metricCard('Skipped', verifyReport.skipped),
        ),
        el('table', null,
          el('thead', null, el('tr', null, el('th', null, 'Status'), el('th', null, 'Method'), el('th', null, 'Path'), el('th', null, 'Detail'))),
          el('tbody', null, verifyReport.results.map((r) => el('tr', null,
            el('td', null, el('span', { class: 'pill ' + r.status }, r.status.toUpperCase())),
            el('td', null, el('span', { class: 'mpill ' + r.method }, r.method)),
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
