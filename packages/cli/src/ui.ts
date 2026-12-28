import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { buildBlueprint, type Blueprint, type BlueprintOverrides, type TargetRegistry } from '@surveyor-forge/core';
import { buildOpenApiSpec } from '@surveyor-forge/target-openapi';
import { buildMcpClientConfig, pushToWebhook, writeFilesToDirectory } from './destinations.js';
import { verifyBlueprint } from './verify.js';

export const UI_VERSION = '0.2.0';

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
<title>Surveyor Forge</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${FAVICON_SVG}">
<style>
  /* Exact visual twin of Surveyor's "contour" design system (styles.css + viewer.css). */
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
    --t-boolean: #c2255c;
    --t-null: #5a7062;
    --t-array: #0b6fb3;
    --t-object: #3d5a80;
    --topo: ${TOPO_LIGHT};
    --topo-soft: ${TOPO_SOFT_LIGHT};
    font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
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
      --t-boolean: #f472a8;
      --t-null: #8fa798;
      --t-array: #5bb8ee;
      --t-object: #9bb4d8;
      --topo: ${TOPO_DARK};
      --topo-soft: ${TOPO_SOFT_DARK};
    }
  }

  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body { margin: 0; background: var(--bg); color: var(--text); display: flex; flex-direction: column; overflow: hidden; }
  button, input, select, textarea { font: inherit; color: inherit; }
  button, .btn {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 7px 14px; border: 1px solid var(--line); border-radius: 10px;
    background: var(--surface); cursor: pointer; transition: border-color .12s, background .12s; white-space: nowrap;
  }
  button:hover, .btn:hover { border-color: var(--accent); background: var(--accent-weak); }
  button.primary, .btn.primary { background: var(--amber); border-color: var(--amber); color: #2b1d00; font-weight: 700; }
  button.primary:hover, .btn.primary:hover { filter: brightness(.95); background: var(--amber); }
  button:disabled { opacity: .5; cursor: default; }
  input[type=text], input[type=search], input[type=password], select {
    padding: 7px 11px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface);
  }
  input:focus, select:focus, button:focus-visible, textarea:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
  input[type=checkbox] { accent-color: var(--accent); }
  textarea {
    width: 100%; min-height: 280px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 10px;
    background: var(--panel); font: 13.5px/1.5 ui-monospace, "Cascadia Mono", Consolas, monospace;
  }
  .muted { color: var(--muted); }
  .mono { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 14.5px; }

  /* Header — exact Surveyor style */
  header {
    position: relative; overflow: hidden; flex: none;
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
  #summary { display: flex; gap: 6px; flex-wrap: wrap; min-width: 0; }
  .stat { padding: 3px 12px; border-radius: 999px; background: var(--panel); font-size: 14px; white-space: nowrap; }
  .stat b { font-variant-numeric: tabular-nums; }
  .stat.live { background: var(--ok-weak); color: var(--ok); font-weight: 600; display: inline-flex; align-items: center; gap: 7px; }
  .live-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ok); }
  .spacer { flex: 1; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }

  /* Full-bleed split pane — exact Surveyor viewer.css layout */
  main { flex: 1; display: grid; grid-template-columns: minmax(360px, 460px) 1fr; min-height: 0; }
  #left { display: flex; flex-direction: column; min-height: 0; background: var(--surface); border-right: 1px solid var(--line); }
  #right { overflow: auto; padding: 20px 24px 44px; min-width: 0; background: var(--bg); position: relative; }
  #right > * { position: relative; }
  #right::before {
    content: ''; position: absolute; top: 0; left: 0; right: 0; height: 150px;
    background: var(--topo-soft) 0 0 / 900px 360px repeat;
    -webkit-mask-image: linear-gradient(to bottom, #000, transparent);
    mask-image: linear-gradient(to bottom, #000, transparent);
    pointer-events: none;
  }

  .modebar { padding: 12px 14px 0; }
  .seg { display: inline-flex; background: var(--panel); border-radius: 9px; padding: 3px; gap: 2px; flex-wrap: wrap; }
  .seg button { border: 0; background: none; padding: 5px 12px; border-radius: 7px; color: var(--muted); font-size: 14px; }
  .seg button.active { background: var(--surface); color: var(--text); font-weight: 600; box-shadow: var(--shadow); }
  .seg button:hover { background: none; color: var(--text); }
  .seg button.active:hover { background: var(--surface); }

  .filters { padding: 14px; display: grid; gap: 10px; border-bottom: 1px solid var(--line); }
  .filters input[type=search] { width: 100%; padding-left: 12px; }
  .filters .selects { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .filters .selects select { min-width: 0; width: 100%; }

  #list { overflow: auto; flex: 1; padding: 8px; }
  .item { padding: 9px 12px; margin-bottom: 3px; border: 1px solid transparent; border-radius: var(--radius); cursor: pointer; }
  .item:hover { background: var(--panel); }
  .item.selected { background: var(--accent-weak); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
  .item .top { display: flex; gap: 8px; align-items: baseline; min-width: 0; }
  .item .path { overflow-wrap: anywhere; font-weight: 600; }
  .item .meta { font-size: 13.5px; color: var(--muted); margin-top: 2px; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; overflow-wrap: anywhere; }

  .empty { padding: 64px 24px 96px; text-align: center; color: var(--muted); background: var(--topo-soft) 50% 100% / 900px 360px repeat-x; border-radius: var(--radius); }
  .empty .big { font-size: 19px; color: var(--text); font-weight: 650; margin: 12px 0 6px; }
  .dropzone { border: 2px dashed var(--line); border-radius: 16px; cursor: pointer; transition: border-color .15s, background-color .15s; background-color: var(--surface); box-shadow: var(--shadow); max-width: 680px; margin: 36px auto 0; }
  .dropzone.drag { border-color: var(--accent); background-color: var(--accent-weak); }

  /* Detail panel — exact Surveyor cards / chips / hdrs / panel / table */
  .detail .title { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .detail h2 { margin: 0; font-size: 21px; overflow-wrap: anywhere; letter-spacing: -.01em; }
  .detail .title .spacer { flex: 1; }
  .detail .title button { padding: 5px 12px; font-size: 13.5px; }
  .detail .sub { margin: 4px 0 18px; }

  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(135px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 12px 14px; box-shadow: var(--shadow); }
  .card .label { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; }
  .card .value { font-size: 24px; font-weight: 650; font-variant-numeric: tabular-nums; margin-top: 2px; }
  .card .value.small { font-size: 15px; font-weight: 600; line-height: 1.6; }

  .sectioncard { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 16px 18px; margin-bottom: 16px; box-shadow: var(--shadow); }
  .sectioncard h2 { margin: 0 0 8px; font-size: 19px; letter-spacing: -.01em; }
  .sectioncard h3 { margin: 0 0 8px; font-size: 15.5px; }

  .chips { display: flex; gap: 6px; flex-wrap: wrap; margin: 0 0 12px; }
  .hdrs { margin: 12px 0; padding: 12px 16px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); box-shadow: var(--shadow); }
  .hdrs .label { color: var(--muted); font-size: 13.5px; margin-bottom: 8px; }
  .kv { display: grid; grid-template-columns: 160px 1fr; gap: 4px 12px; font-size: 14px; padding: 2px 0; }
  .kv .k { color: var(--muted); }

  .panel { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow); margin-top: 16px; overflow: hidden; }
  .panel-head { display: flex; gap: 12px; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
  .tablewrap { max-height: 62vh; overflow: auto; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 7px 14px; border-bottom: 1px solid var(--line); vertical-align: top; }
  tbody tr:hover { background: var(--panel); }
  tbody tr:last-child td { border-bottom: 0; }
  th { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; position: sticky; top: 0; background: var(--surface); z-index: 1; }
  td.examples { color: var(--muted); overflow-wrap: anywhere; max-width: 320px; }

  .bar { display: inline-block; width: 58px; height: 6px; background: var(--line); border-radius: 3px; vertical-align: middle; margin-right: 8px; overflow: hidden; }
  .bar > i { display: block; height: 100%; background: var(--accent); }
  .bar.partial > i { background: var(--t-number); }

  .pill { display: inline-block; padding: 0 8px; border-radius: 999px; background: var(--panel); font-size: 13px; line-height: 22px; white-space: nowrap; }
  .pill.err, .pill.fail { background: var(--danger-weak); color: var(--danger); font-weight: 600; }
  .pill.ok, .pill.high, .pill.pass { background: var(--ok-weak); color: var(--ok); font-weight: 600; }
  .pill.medium { background: var(--accent-weak); color: var(--accent); font-weight: 600; }
  .pill.heuristic, .pill.warn, .pill.skipped { background: var(--amber-weak); color: var(--t-number); font-weight: 600; }
  .pill.t { background: color-mix(in srgb, var(--c) 14%, transparent); color: var(--c); font-weight: 600; }
  .t-string { --c: var(--t-string); }
  .t-number { --c: var(--t-number); }
  .t-boolean { --c: var(--t-boolean); }
  .t-null { --c: var(--t-null); }
  .t-array { --c: var(--t-array); }
  .t-object { --c: var(--t-object); }

  .mpill {
    display: inline-block; min-width: 52px; text-align: center; padding: 1px 8px; border-radius: 6px;
    font-size: 12.5px; font-weight: 700; letter-spacing: .03em; line-height: 20px;
    background: color-mix(in srgb, var(--c) 15%, transparent); color: var(--c); --c: var(--m-get);
  }
  .mpill.POST { --c: var(--m-post); }
  .mpill.PUT, .mpill.PATCH { --c: var(--m-put); }
  .mpill.DELETE { --c: var(--m-delete); }

  .wp { display: inline-grid; place-items: center; min-width: 26px; height: 26px; border-radius: 50%; background: var(--amber); color: #2b1d00; font-weight: 800; font-size: 13px; flex: none; }
  .flowstep { display: flex; gap: 12px; align-items: flex-start; position: relative; padding-bottom: 14px; }
  .flowstep:not(:last-child)::after { content: ''; position: absolute; left: 12px; top: 28px; bottom: 0; border-left: 2px dashed color-mix(in srgb, var(--amber) 75%, transparent); }
  .codebox { margin: 0; padding: 14px 16px; overflow: auto; max-height: 52vh; background: var(--panel); border-radius: 8px; line-height: 1.55; white-space: pre; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 13px; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .file-list { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
  .ok { color: var(--ok); font-weight: 600; }
  .err { color: var(--danger); font-weight: 600; }

  @media (max-width: 900px) {
    main { grid-template-columns: 1fr; grid-template-rows: 42vh 1fr; }
    #left { border-right: 0; border-bottom: 1px solid var(--line); }
  }
</style>
</head>
<body>
<header>
  <img class="logo" src="data:image/svg+xml,${LOGO_SVG}" width="34" height="34" alt="Surveyor Forge">
  <h1>Surveyor Forge</h1>
  <div id="summary"></div>
  <span class="spacer"></span>
  <div class="actions">
    <span class="stat live" id="liveBadge" hidden><span class="live-dot"></span>Live</span>
    <label class="btn" style="cursor:pointer;">
      Load JSON
      <input id="fileInput" type="file" accept=".json,application/json" hidden>
    </label>
    <button id="exportBpBtn" disabled>Export Blueprint</button>
    <button id="openGenBtn" class="primary" disabled>Generate &amp; Integrate</button>
  </div>
</header>
<main>
  <section id="left">
    <div class="modebar">
      <div class="seg" id="mode">
        <button data-mode="endpoints" class="active">Endpoints</button>
        <button data-mode="flows">Flows</button>
        <button data-mode="auth">Auth</button>
        <button data-mode="generate">Generate</button>
        <button data-mode="verify">Verify</button>
      </div>
    </div>
    <div class="filters" id="filtersBox">
      <input id="q" type="search" placeholder="Search path, host, ID or protocol">
      <div class="selects">
        <select id="methodFilter"><option value="">All methods</option></select>
        <select id="hostFilter"><option value="">All hosts</option></select>
      </div>
    </div>
    <div id="list"></div>
  </section>
  <section id="right"></section>
</main>
<script>
let blueprint = null;
let mode = 'endpoints';
let selectedKey = null;
let selectedFlow = null;
let selectedHost = null;
let detailTab = 'res';
let searchQ = '';
let methodFilter = '';
let hostFilter = '';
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
  for (const ch of children.flat()) if (ch !== null && ch !== undefined && ch !== false) node.append(ch);
  return node;
}

function setBlueprint(bp) {
  blueprint = bp;
  verifyBaseUrl = bp && bp.hosts && bp.hosts[0] ? bp.hosts[0].baseUrl : '';
  verifyLocalSession = Boolean(bp && bp.localSession && Object.keys(bp.localSession).length > 0);
  if (bp) {
    if (!selectedKey || !bp.endpoints.some((e) => e.key === selectedKey)) {
      selectedKey = bp.endpoints[0] ? bp.endpoints[0].key : null;
    }
    selectedFlow = bp.flows[0] ? bp.flows[0].name : null;
    selectedHost = bp.auth.primaryHost || (bp.hosts[0] ? bp.hosts[0].host : null);
    diskOutDir = './generated-' + bp.serviceName + '-' + genTarget;
    overridesText = JSON.stringify({
      serviceName: bp.serviceName,
      baseUrls: Object.fromEntries(bp.hosts.map((h) => [h.host, h.baseUrl])),
      ignoreEndpoints: [],
      endpoints: {},
    }, null, 2);
    const methods = [...new Set(bp.endpoints.map((e) => e.method))].sort();
    const hosts = [...new Set(bp.endpoints.map((e) => e.host))].sort();
    document.getElementById('methodFilter').replaceChildren(
      el('option', { value: '' }, 'All methods'),
      ...methods.map((m) => el('option', { value: m }, m))
    );
    document.getElementById('hostFilter').replaceChildren(
      el('option', { value: '' }, 'All hosts'),
      ...hosts.map((h) => el('option', { value: h }, h))
    );
  } else {
    selectedKey = null;
  }
  genFiles = [];
  diskResult = null;
  webhookResult = null;
  verifyReport = null;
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
document.getElementById('exportBpBtn').onclick = () => {
  if (!blueprint) return;
  const blob = new Blob([JSON.stringify(blueprint, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = blueprint.serviceName + '-blueprint.json';
  a.click();
  URL.revokeObjectURL(a.href);
};
document.getElementById('openGenBtn').onclick = () => { mode = 'generate'; render(); };
document.getElementById('q').oninput = (e) => { searchQ = e.target.value.toLowerCase(); render(); };
document.getElementById('methodFilter').onchange = (e) => { methodFilter = e.target.value; render(); };
document.getElementById('hostFilter').onchange = (e) => { hostFilter = e.target.value; render(); };
document.querySelectorAll('#mode button').forEach((btn) => {
  btn.onclick = () => { mode = btn.dataset.mode; render(); };
});

function flattenSchema(node, path, out) {
  if (!node) return out;
  out.push({ path, node });
  if (node.properties) {
    for (const [k, child] of Object.entries(node.properties)) {
      flattenSchema(child, path + '.' + k, out);
    }
  }
  if (node.items) flattenSchema(node.items, path + '[]', out);
  return out;
}

function filteredEndpoints() {
  if (!blueprint) return [];
  return blueprint.endpoints.filter((e) => {
    if (methodFilter && e.method !== methodFilter) return false;
    if (hostFilter && e.host !== hostFilter) return false;
    if (searchQ) {
      const hay = (e.method + ' ' + e.path + ' ' + e.host + ' ' + e.id + ' ' + e.protocol).toLowerCase();
      if (!hay.includes(searchQ)) return false;
    }
    return true;
  });
}

function renderSummary() {
  const s = document.getElementById('summary');
  s.replaceChildren();
  document.getElementById('exportBpBtn').disabled = !blueprint;
  document.getElementById('openGenBtn').disabled = !blueprint;
  if (!blueprint) {
    s.append(el('span', { class: 'stat muted' }, 'No recording loaded'));
    return;
  }
  s.append(
    el('span', { class: 'stat' }, el('b', null, String(blueprint.source.totalEndpoints)), ' API endpoints'),
    blueprint.source.filteredStaticEndpoints
      ? el('span', { class: 'stat muted' }, String(blueprint.source.filteredStaticEndpoints) + ' static assets filtered')
      : null,
    el('span', { class: 'stat' }, 'auth: ', el('b', null, blueprint.auth.strategy)),
  );
}

function renderLeft() {
  document.querySelectorAll('#mode button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
    btn.disabled = !blueprint;
  });
  document.getElementById('filtersBox').style.display = blueprint && mode === 'endpoints' ? 'grid' : 'none';
  const list = document.getElementById('list');
  list.replaceChildren();

  if (!blueprint) {
    list.append(el('div', { class: 'empty' }, el('p', { class: 'muted' }, 'Waiting for a recording from Surveyor.')));
    return;
  }

  if (mode === 'endpoints') {
    const eps = filteredEndpoints();
    if (!eps.length) {
      list.append(el('div', { class: 'empty' }, 'No matching endpoints.'));
      return;
    }
    for (const ep of eps) {
      list.append(el('div', {
        class: 'item' + (ep.key === selectedKey ? ' selected' : ''),
        onclick: () => { selectedKey = ep.key; render(); },
      },
        el('div', { class: 'top' },
          el('span', { class: 'mpill ' + ep.method }, ep.method),
          el('span', { class: 'path mono' }, ep.path),
        ),
        el('div', { class: 'meta' },
          el('span', null, ep.host + ' · ' + ep.count + ' call' + (ep.count === 1 ? '' : 's') + ' · ' + ep.avgTimeMs + ' ms'),
          el('span', { class: 'pill ' + ep.trace.level }, ep.protocol),
        )
      ));
    }
  } else if (mode === 'flows') {
    if (!blueprint.flows.length) {
      list.append(el('div', { class: 'empty' }, 'No multi-step flows detected in this recording.'));
      return;
    }
    for (const f of blueprint.flows) {
      list.append(el('div', {
        class: 'item' + (f.name === selectedFlow ? ' selected' : ''),
        onclick: () => { selectedFlow = f.name; render(); },
      },
        el('div', { class: 'top' },
          el('span', { class: 'wp' }, String(f.calls.length)),
          el('span', { class: 'path' }, f.label),
        ),
        el('div', { class: 'meta' },
          f.source + ' · ',
          el('span', { class: 'pill ' + f.trace.level }, f.trace.level + ' ' + Math.round(f.trace.confidence * 100) + '%')
        )
      ));
    }
  } else if (mode === 'auth') {
    for (const h of blueprint.auth.hosts) {
      list.append(el('div', {
        class: 'item' + (h.host === selectedHost ? ' selected' : ''),
        onclick: () => { selectedHost = h.host; render(); },
      },
        el('div', { class: 'top' }, el('span', { class: 'path mono' }, h.host)),
        el('div', { class: 'meta' },
          el('span', { class: 'pill ' + h.trace.level }, h.strategy),
          h.gaps.length ? el('span', { class: 'pill warn' }, h.gaps.length + ' gap' + (h.gaps.length === 1 ? '' : 's')) : null,
        )
      ));
    }
  } else if (mode === 'generate') {
    const items = [
      { id: 'ts', title: 'TypeScript SDK', desc: 'Typed client, flows & auto-pagination' },
      { id: 'mcp', title: 'MCP Server', desc: 'Zero-dep stdio tools for AI agents' },
      { id: 'openapi', title: 'OpenAPI 3.1', desc: 'Standard spec + x-surveyor extensions' },
      { id: 'python', title: 'Python SDK', desc: 'httpx client + TypedDicts + flows' },
      { id: 'overrides', title: 'Overrides JSON', desc: 'Rename resources, ignore paths, preview live' },
    ];
    for (const it of items) {
      list.append(el('div', {
        class: 'item' + (genTarget === it.id ? ' selected' : ''),
        onclick: () => {
          genTarget = it.id;
          if (it.id !== 'overrides') diskOutDir = './generated-' + blueprint.serviceName + '-' + it.id;
          genFiles = [];
          diskResult = null;
          diskError = '';
          render();
        },
      },
        el('div', { class: 'top' }, el('span', { class: 'path' }, it.title)),
        el('div', { class: 'meta' }, it.desc)
      ));
    }
  } else if (mode === 'verify') {
    list.append(
      el('div', { class: 'item selected' },
        el('div', { class: 'top' }, el('span', { class: 'path' }, 'Live Verification')),
        el('div', { class: 'meta' }, verifyReport ? verifyReport.passed + ' pass · ' + verifyReport.failed + ' fail · ' + verifyReport.skipped + ' skip' : 'Smoke-test endpoints against target API')
      )
    );
    if (blueprint.warnings.length) {
      list.append(el('div', { class: 'muted', style: 'padding:12px 12px 4px; font-size:12px; text-transform:uppercase; letter-spacing:.05em;' }, 'Blueprint warnings (' + blueprint.warnings.length + ')'));
      for (const w of blueprint.warnings) {
        list.append(el('div', { class: 'item' },
          el('div', { class: 'top' }, el('span', { class: 'pill ' + w.severity }, w.code)),
          el('div', { class: 'meta' }, w.message)
        ));
      }
    }
  }
}

function card(label, value, small) {
  return el('div', { class: 'card' },
    el('div', { class: 'label' }, label),
    el('div', { class: 'value' + (small ? ' small' : '') }, String(value))
  );
}

function renderEndpointDetail(right, ep) {
  const pct = Math.round(ep.trace.confidence * 100);
  const statusChips = Object.entries(ep.statuses || {}).map(([code, n]) =>
    el('span', { class: 'pill ' + (code.startsWith('2') ? 'ok' : code.startsWith('4') || code.startsWith('5') ? 'err' : '') }, code + ' x' + n)
  );
  if (ep.responseMime) statusChips.push(el('span', { class: 'pill' }, ep.responseMime));
  if (ep.requestMime) statusChips.push(el('span', { class: 'pill' }, 'req: ' + ep.requestMime));

  const devRows = [
    ['Generated ID', ep.id],
    ['Trace', ep.trace.level + ' (' + pct + '%) — ' + ep.trace.reason],
    ep.pagination ? ['Pagination', ep.pagination.strategy + ' (items: ' + ep.pagination.itemsPath + ')'] : null,
    ep.rateLimit ? ['Rate limit', ep.rateLimit.trace.evidence.join(', ')] : null,
    ep.pathParams.length ? ['Path params', ep.pathParams.map((p) => p.name + ': ' + p.type).join(', ')] : null,
    ep.queryParams.length ? ['Query params', ep.queryParams.map((q) => q.name + (q.required ? '' : '?')).join(', ')] : null,
    ep.headers.length ? ['Request headers', ep.headers.map((h) => h.name).join(', ')] : null,
  ].filter(Boolean);

  const schemaRows = detailTab === 'req' ? flattenSchema(ep.requestSchema, '$', []) : flattenSchema(ep.responseSchema, '$', []);

  right.append(el('div', { class: 'detail' },
    el('div', { class: 'title' },
      el('span', { class: 'mpill ' + ep.method }, ep.method),
      el('h2', { class: 'mono' }, ep.path),
      el('span', { class: 'spacer' }),
      el('button', { onclick: async (e) => {
        await navigator.clipboard.writeText(ep.id);
        e.target.textContent = 'Copied';
        setTimeout(() => { e.target.textContent = 'Copy ID'; }, 1200);
      } }, 'Copy ID'),
      el('button', { onclick: () => { mode = 'generate'; render(); } }, 'Generate SDK'),
    ),
    el('div', { class: 'sub muted' }, ep.host + ' · ' + ep.protocol),
    el('div', { class: 'cards' },
      card('Calls', ep.count),
      card('Average', ep.avgTimeMs + ' ms'),
      card('Slowest', ep.maxTimeMs + ' ms'),
      card('Confidence', pct + '% (' + ep.trace.level + ')', true),
    ),
    el('div', { class: 'chips' }, statusChips),
    el('div', { class: 'hdrs' },
      el('div', { class: 'label' }, 'Blueprint analysis for developers'),
      ...devRows.map(([k, v]) => el('div', { class: 'kv' }, el('span', { class: 'k' }, k), el('span', null, v)))
    ),
    el('div', { class: 'panel' },
      el('div', { class: 'panel-head' },
        el('div', { class: 'seg' },
          el('button', { class: detailTab === 'res' ? 'active' : '', onclick: () => { detailTab = 'res'; render(); } }, 'Response fields'),
          el('button', { class: detailTab === 'req' ? 'active' : '', onclick: () => { detailTab = 'req'; render(); } }, 'Request fields'),
          el('button', { class: detailTab === 'sample' ? 'active' : '', onclick: () => { detailTab = 'sample'; render(); } }, 'Sample JSON'),
        )
      ),
      detailTab === 'sample'
        ? el('div', { style: 'padding:14px;' },
            el('pre', { class: 'codebox' }, JSON.stringify(ep.sampleResponse ?? ep.sampleRequest ?? { note: 'No sample captured' }, null, 2))
          )
        : schemaRows.length
          ? el('div', { class: 'tablewrap' },
              el('table', null,
                el('thead', null, el('tr', null, el('th', null, 'Field'), el('th', null, 'Type'), el('th', null, 'Present'), el('th', null, 'Examples'))),
                el('tbody', null, schemaRows.map(({ path, node }) =>
                  el('tr', null,
                    el('td', { class: 'mono' }, path),
                    el('td', null, node.types.map((t) => el('span', { class: 'pill t t-' + t, style: 'margin-right:4px;' }, t))),
                    el('td', null,
                      el('span', { class: 'bar' + (node.required ? '' : ' partial') }, el('i', { style: 'width:' + Math.round(node.presence * 100) + '%' })),
                      Math.round(node.presence * 100) + '%'
                    ),
                    el('td', { class: 'examples mono' }, (node.examples || []).join(', ') || '-')
                  )
                ))
              )
            )
          : el('div', { class: 'empty' }, 'No ' + (detailTab === 'req' ? 'request' : 'response') + ' schema recorded.')
    )
  ));
}

function renderRight() {
  const right = document.getElementById('right');
  right.replaceChildren();

  if (!blueprint) {
    right.append(el('div', {
      class: 'empty dropzone',
      onclick: () => document.getElementById('fileInput').click(),
      ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('drag'); },
      ondragleave: (e) => e.currentTarget.classList.remove('drag'),
      ondrop: async (e) => {
        e.preventDefault();
        e.currentTarget.classList.remove('drag');
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) await uploadJsonText(await file.text());
      },
    },
      el('img', { src: 'data:image/svg+xml,${LOGO_SVG}', width: 76, height: 76, alt: 'Surveyor Forge' }),
      el('div', { class: 'big' }, 'Waiting for a Surveyor recording'),
      el('p', null, 'Click "Send to Forge" in Surveyor, or drop an exported JSON / blueprint.json file here.'),
      el('div', { style: 'margin-top:16px;' }, el('span', { class: 'btn primary' }, 'Choose JSON file')),
      loadError ? el('p', { class: 'err', style: 'margin-top:12px;' }, loadError) : null
    ));
    return;
  }

  if (mode === 'endpoints') {
    const ep = blueprint.endpoints.find((e) => e.key === selectedKey) || blueprint.endpoints[0];
    if (ep) renderEndpointDetail(right, ep);
    else right.append(el('div', { class: 'empty' }, 'No API endpoints found in this recording.'));
  } else if (mode === 'flows') {
    const f = blueprint.flows.find((x) => x.name === selectedFlow) || blueprint.flows[0];
    if (!f) {
      right.append(el('div', { class: 'empty' }, 'No multi-step flows detected.'));
      return;
    }
    right.append(el('div', { class: 'sectioncard' },
      el('h2', null, f.label, ' ', el('span', { class: 'pill ' + f.trace.level }, f.trace.level + ' ' + Math.round(f.trace.confidence * 100) + '%')),
      el('p', { class: 'muted' }, f.trace.reason),
      el('div', { style: 'margin-top:16px;' },
        f.calls.map((c) => el('div', { class: 'flowstep' },
          el('span', { class: 'wp' }, String(c.index + 1)),
          el('div', null,
            el('div', { class: 'row' }, el('span', { class: 'mpill ' + c.method }, c.method), el('code', { class: 'mono' }, c.path)),
            ...c.bindings.map((b) => el('div', { class: 'muted', style: 'font-size:13.5px; margin-top:4px;' },
              'uses ', el('code', null, b.fromPath), ' from step ' + (b.fromCallIndex + 1) + ' → ', el('code', null, b.toTarget + '.' + b.toLocation), ' ', el('span', { class: 'pill ' + b.trace.level }, b.trace.level)
            ))
          )
        ))
      )
    ));
  } else if (mode === 'auth') {
    const h = blueprint.auth.hosts.find((x) => x.host === selectedHost) || blueprint.auth.hosts[0];
    if (!h) return;
    right.append(
      el('div', { class: 'sectioncard' },
        el('h2', null, 'Auth Recipe: ' + h.host),
        el('div', { class: 'chips' },
          el('span', { class: 'pill ' + h.trace.level }, h.strategy + ' (' + Math.round(h.trace.confidence * 100) + '%)'),
          h.csrfCookie ? el('span', { class: 'pill' }, 'CSRF: ' + h.csrfCookie + ' -> ' + (h.csrfHeader || '?')) : null,
          el('span', { class: 'pill' }, 'refresh: ' + h.refresh.strategy),
        ),
        el('p', { class: 'muted' }, h.trace.reason),
        h.requiredInputs.length ? el('table', null,
          el('thead', null, el('tr', null, el('th', null, 'Input'), el('th', null, 'Env variable'), el('th', null, 'Target'), el('th', null, 'Description'))),
          el('tbody', null, h.requiredInputs.map((i) => el('tr', null,
            el('td', { class: 'mono' }, i.name),
            el('td', { class: 'mono' }, i.envVar),
            el('td', { class: 'mono' }, i.target + ':' + i.location),
            el('td', null, i.description)
          )))
        ) : el('p', { class: 'muted' }, 'No required inputs detected.')
      ),
      h.gaps.length ? el('div', { class: 'sectioncard' },
        el('h3', null, 'Gaps & warnings'),
        el('ul', null, h.gaps.map((g) => el('li', null, g)))
      ) : null
    );
  } else if (mode === 'generate') {
    if (genTarget === 'overrides') {
      const ta = el('textarea', null, overridesText);
      ta.addEventListener('input', () => { overridesText = ta.value; });
      const status = el('span', { class: 'muted' });
      right.append(el('div', { class: 'sectioncard' },
        el('h2', null, 'Blueprint Overrides'),
        el('p', { class: 'muted' }, 'Rename endpoints, override base URLs, or ignore paths without losing changes when re-recording.'),
        ta,
        el('div', { class: 'row', style: 'margin-top:12px;' },
          el('button', { class: 'primary', onclick: async () => {
            try {
              const res = await fetch('/api/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: overridesText });
              if (!res.ok) throw new Error(await res.text());
              blueprint = await res.json();
              status.textContent = 'Preview updated.';
              render();
            } catch (err) { status.textContent = 'Error: ' + err.message; }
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
      return;
    }

    const status = el('span', { class: 'muted' });
    const previewCard = el('div', { class: 'sectioncard' },
      el('h2', null, 'Generate & Integrate — ' + genTarget.toUpperCase()),
      el('div', { class: 'row' },
        el('label', { class: 'row', style: 'gap:6px;' },
          el('input', { type: 'checkbox', checked: genStandalone, onchange: (e) => { genStandalone = e.target.checked; } }),
          'Standalone (zero deps)'
        ),
        el('button', { class: 'primary', onclick: async () => {
          status.textContent = 'Generating...';
          const res = await fetch('/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target: genTarget, standalone: genStandalone }) });
          if (!res.ok) { status.textContent = 'Error generating'; return; }
          genFiles = (await res.json()).files || [];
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
      genFiles.length ? el('div', null,
        el('div', { class: 'file-list' },
          genFiles.map((f, idx) => el('button', { class: idx === genSelected ? 'primary' : '', onclick: () => { genSelected = idx; render(); } }, f.path))
        ),
        el('div', { class: 'row', style: 'margin-bottom:8px;' },
          el('code', null, genFiles[genSelected].path),
          el('button', { onclick: async (e) => {
            await navigator.clipboard.writeText(genFiles[genSelected].content);
            e.target.textContent = 'Copied';
            setTimeout(() => { e.target.textContent = 'Copy file'; }, 1200);
          } }, 'Copy file')
        ),
        el('pre', { class: 'codebox' }, genFiles[genSelected].content)
      ) : null
    );

    const diskCard = el('div', { class: 'sectioncard' },
      el('h3', null, 'Write directly to project folder'),
      el('div', { class: 'row' },
        el('input', { type: 'text', value: diskOutDir, style: 'min-width:280px; flex:1;', oninput: (e) => { diskOutDir = e.target.value; } }),
        el('label', { class: 'row', style: 'gap:6px;' },
          el('input', { type: 'checkbox', checked: diskForce, onchange: (e) => { diskForce = e.target.checked; } }),
          'Force overwrite'
        ),
        el('button', { class: 'primary', onclick: async () => {
          diskError = ''; diskResult = null;
          const res = await fetch('/api/export/disk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target: genTarget, standalone: genStandalone, outDir: diskOutDir, force: diskForce }) });
          const data = await res.json();
          if (!res.ok) diskError = data.error || 'Write failed'; else diskResult = data;
          render();
        } }, 'Write to folder')
      ),
      diskError ? el('p', { class: 'err' }, diskError) : null,
      diskResult ? el('div', { style: 'margin-top:10px;' },
        el('p', { class: 'ok' }, 'Written ' + diskResult.written.length + ' file(s) to ', el('code', null, diskResult.outDir)),
        diskResult.mcpConfig ? el('pre', { class: 'codebox' }, JSON.stringify(diskResult.mcpConfig, null, 2)) : null
      ) : null
    );

    const whCard = el('div', { class: 'sectioncard' },
      el('h3', null, 'Send to Webhook / Integration URL'),
      el('div', { class: 'row' },
        el('input', { type: 'text', value: webhookUrl, placeholder: 'https://your-platform.example/api/import', style: 'min-width:260px; flex:1;', oninput: (e) => { webhookUrl = e.target.value; } }),
        el('select', { onchange: (e) => { webhookFormat = e.target.value; } },
          el('option', { value: 'blueprint', ...(webhookFormat === 'blueprint' ? { selected: 'selected' } : {}) }, 'Blueprint JSON'),
          el('option', { value: 'openapi', ...(webhookFormat === 'openapi' ? { selected: 'selected' } : {}) }, 'OpenAPI 3.1 JSON'),
          el('option', { value: 'bundle', ...(webhookFormat === 'bundle' ? { selected: 'selected' } : {}) }, 'Files Bundle'),
        ),
        el('input', { type: 'password', value: webhookAuth, placeholder: 'Optional Authorization', style: 'min-width:190px;', oninput: (e) => { webhookAuth = e.target.value; } }),
        el('button', { class: 'primary', onclick: async () => {
          webhookError = ''; webhookResult = null;
          const headers = webhookAuth.trim() ? { authorization: webhookAuth.trim() } : {};
          const res = await fetch('/api/export/webhook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: webhookUrl, format: webhookFormat, target: genTarget, standalone: genStandalone, headers }) });
          const data = await res.json();
          if (!res.ok) webhookError = data.error || 'Push failed'; else webhookResult = data;
          render();
        } }, 'Push')
      ),
      webhookError ? el('p', { class: 'err' }, webhookError) : null,
      webhookResult ? el('p', { class: webhookResult.ok ? 'ok' : 'err' }, 'HTTP ' + webhookResult.status + (webhookResult.ok ? ' — delivered' : ' — rejected')) : null
    );

    right.append(previewCard, diskCard, whCard);
  } else if (mode === 'verify') {
    const status = el('span', { class: 'muted' });
    right.append(el('div', { class: 'sectioncard' },
      el('h2', null, 'Live Endpoint Verification'),
      el('div', { class: 'row' },
        el('input', { type: 'text', value: verifyBaseUrl, style: 'min-width:260px; flex:1;', oninput: (e) => { verifyBaseUrl = e.target.value; } }),
        el('label', { class: 'row', style: 'gap:6px;' }, el('input', { type: 'checkbox', checked: verifyLocalSession, onchange: (e) => { verifyLocalSession = e.target.checked; } }), 'Use localSession'),
        el('label', { class: 'row', style: 'gap:6px;' }, el('input', { type: 'checkbox', checked: verifyAllowMutations, onchange: (e) => { verifyAllowMutations = e.target.checked; } }), 'Allow mutations'),
        el('button', { class: 'primary', onclick: async () => {
          status.textContent = 'Running...';
          const res = await fetch('/api/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseUrl: verifyBaseUrl, useLocalSession: verifyLocalSession, allowMutations: verifyAllowMutations }) });
          if (!res.ok) { status.textContent = 'Verify failed'; return; }
          verifyReport = await res.json();
          render();
        } }, 'Run verification'),
        status
      ),
      verifyReport ? el('div', { style: 'margin-top:16px;' },
        el('div', { class: 'cards' },
          card('Passed', verifyReport.passed),
          card('Failed', verifyReport.failed),
          card('Skipped', verifyReport.skipped),
        ),
        el('div', { class: 'panel' },
          el('table', null,
            el('thead', null, el('tr', null, el('th', null, 'Status'), el('th', null, 'Method'), el('th', null, 'Path'), el('th', null, 'Detail'))),
            el('tbody', null, verifyReport.results.map((r) => el('tr', null,
              el('td', null, el('span', { class: 'pill ' + r.status }, r.status.toUpperCase())),
              el('td', null, el('span', { class: 'mpill ' + r.method }, r.method)),
              el('td', { class: 'mono' }, r.path),
              el('td', null, (r.httpStatus ? 'HTTP ' + r.httpStatus + ' (' + (r.durationMs || 0) + ' ms)' : (r.reason || '')),
                r.schemaIssues && r.schemaIssues.length ? el('div', { class: 'muted' }, r.schemaIssues.join('; ')) : null
              )
            )))
          )
        )
      ) : null
    ));
  }
}

function render() {
  renderSummary();
  renderLeft();
  renderRight();
}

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
      sendJson(res, 200, { ok: true, uiVersion: UI_VERSION, serviceName: current?.serviceName ?? null });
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
