import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { buildBlueprint, type Blueprint, type BlueprintOverrides, type TargetRegistry } from '@surveyor-forge/core';
import { buildOpenApiSpec } from '@surveyor-forge/target-openapi';
import { buildMcpClientConfig, pushToWebhook, writeFilesToDirectory } from './destinations.js';
import { verifyBlueprint } from './verify.js';

export const UI_VERSION = '0.4.0';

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
    --amber-ink: #8a5a00;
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
      --amber-ink: #e9bd5a;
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
    padding: 5px 12px; font-size: 13.5px; line-height: 1.35; border: 1px solid var(--line); border-radius: 9px;
    background: var(--surface); cursor: pointer; transition: border-color .12s, background .12s; white-space: nowrap;
  }
  button:hover, .btn:hover { border-color: var(--accent); background: var(--accent-weak); }
  button.primary, .btn.primary { background: var(--amber); border-color: var(--amber); color: #2b1d00; font-weight: 600; }
  button.primary:hover, .btn.primary:hover { filter: brightness(.95); background: var(--amber); }
  button:disabled { opacity: .5; cursor: default; }
  input[type=text], input[type=search], input[type=password], select {
    padding: 5px 10px; font-size: 13.5px; border: 1px solid var(--line); border-radius: 9px; background: var(--surface);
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
  .sitepill {
    display: inline-flex; align-items: center; gap: 6px; padding: 3px 11px; border-radius: 999px;
    background: var(--accent-weak); color: var(--accent);
    border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent);
    font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
    font-size: 13px; font-weight: 600; white-space: nowrap;
  }
  .sitebanner {
    display: flex; align-items: baseline; justify-content: space-between; gap: 10px;
    flex-wrap: wrap; margin: 0 0 14px;
  }
  .sitebanner h2 { margin: 0; font-size: 20px; letter-spacing: -.01em; overflow-wrap: anywhere; }
  .rolepill {
    display: inline-flex; align-items: center; padding: 2px 10px; border-radius: 999px;
    background: var(--amber-weak); color: var(--t-number);
    border: 1px solid color-mix(in srgb, var(--amber) 45%, transparent);
    font-size: 12.5px; font-weight: 700; white-space: nowrap;
  }
  .tpill {
    display: inline-block; min-width: 44px; text-align: center; padding: 1px 7px; border-radius: 6px;
    font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
    font-size: 12px; font-weight: 700; letter-spacing: .03em; line-height: 20px;
    background: var(--accent-weak); color: var(--accent); flex: none;
  }
  .tpill.amber { background: var(--amber-weak); color: var(--t-number); }
  .stepstrip { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; margin: 16px 0 6px; }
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
  .seg button { border: 0; background: none; padding: 4px 12px; border-radius: 7px; color: var(--muted); font-size: 13.5px; }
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
  .sectioncard button, .detail .title button { padding: 4px 10px; font-size: 13px; border-radius: 8px; }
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

  .wp {
    display: inline-grid; place-items: center; min-width: 26px; height: 26px; padding: 0 2px;
    border-radius: 7px; border: 0; background: color-mix(in srgb, var(--amber) 22%, var(--surface));
    color: var(--amber-ink); font: 700 12.5px/1 ui-monospace, "Cascadia Mono", Consolas, monospace;
    font-variant-numeric: tabular-nums; flex: none;
  }
  .flowstep { display: flex; gap: 12px; align-items: flex-start; position: relative; padding-bottom: 14px; }
  .flowstep:not(:last-child)::after { content: ''; position: absolute; left: 12px; top: 28px; bottom: 0; border-left: 2px dashed color-mix(in srgb, var(--amber) 75%, transparent); }
  .codebox { margin: 0; padding: 14px 16px; overflow: auto; max-height: 52vh; background: var(--panel); border-radius: 8px; line-height: 1.55; white-space: pre; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 13px; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .file-list { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
  .file-list button {
    padding: 3px 10px; font-size: 12.5px; border-radius: 7px;
    font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
  }
  .file-list button.active {
    background: var(--accent-weak); border-color: var(--accent); color: var(--accent); font-weight: 600;
  }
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
  <span class="rolepill">Integration Builder</span>
  <div id="summary"></div>
  <span class="spacer"></span>
  <div class="actions">
    <label class="btn" style="cursor:pointer;">
      Load JSON
      <input id="fileInput" type="file" accept=".json,application/json" hidden>
    </label>
    <button id="exportBpBtn" disabled>Export Blueprint</button>
    <button id="openGenBtn" class="primary" disabled>Write to Project</button>
  </div>
</header>
<main>
  <section id="left">
    <div class="modebar">
      <div class="seg" id="mode">
        <button data-mode="forge" class="active">Forge</button>
        <button data-mode="auth">Auth</button>
        <button data-mode="sdk">SDK Map</button>
        <button data-mode="flows">Flows</button>
        <button data-mode="verify">Verify</button>
      </div>
    </div>
    <div class="filters" id="filtersBox">
      <input id="q" type="search" placeholder="Search method, path, host or protocol">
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
let mode = 'forge';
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
let genLoading = false;
let genError = '';
let genSeq = 0;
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

const TARGET_META = {
  ts: { badge: 'TS', title: 'TypeScript SDK', desc: 'Typed client, flows & auto-pagination' },
  mcp: { badge: 'MCP', title: 'MCP Server', desc: 'Zero-dep stdio tools for AI agents' },
  openapi: { badge: '3.1', title: 'OpenAPI 3.1', desc: 'Standard spec + x-surveyor extensions' },
  python: { badge: 'PY', title: 'Python SDK', desc: 'httpx client + TypedDicts + flows' },
  overrides: { badge: 'CFG', title: 'Overrides JSON', desc: 'Rename resources, ignore paths, preview live', amber: true },
};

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

function appendSafe(parent, ...children) {
  for (const ch of children.flat()) {
    if (ch !== null && ch !== undefined && ch !== false) parent.append(ch);
  }
}

function toWords(input) {
  return String(input || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\\s+/)
    .filter(Boolean);
}

function toSnake(input) {
  return toWords(input).join('_') || 'item';
}

function toPascal(input) {
  return toWords(input).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('') || 'Service';
}

function toCamel(input) {
  const p = toPascal(input);
  return p.charAt(0).toLowerCase() + p.slice(1);
}

function quoteProp(key) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function copyWithFeedback(btn, text, fallbackLabel) {
  const original = fallbackLabel || btn.textContent;
  return navigator.clipboard.writeText(text).then(() => {
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = original; }, 1200);
  });
}

function formatTsCall(ep) {
  const args = [];
  if (ep.pathParams && ep.pathParams.length) {
    args.push('pathParams: { ' + ep.pathParams.map((p) => quoteProp(p.name) + ': ' + (p.type === 'number' ? '1' : JSON.stringify(p.examples && p.examples[0] ? p.examples[0] : 'value'))).join(', ') + ' }');
  }
  if (ep.queryParams && ep.queryParams.length) {
    const shown = ep.queryParams.slice(0, 3).map((q) => quoteProp(q.name) + ': ' + (q.type === 'number' ? '1' : q.type === 'boolean' ? 'true' : JSON.stringify(q.examples && q.examples[0] ? q.examples[0] : 'value')));
    if (ep.queryParams.length > 3) shown.push('...');
    args.push('query: { ' + shown.join(', ') + ' }');
  }
  if (ep.requestSchema) {
    args.push('body: { /* typed payload */ }');
  }
  const argText = args.length ? '{ ' + args.join(', ') + ' }' : '';
  return 'await client.' + ep.resource + '.' + ep.action + '(' + argText + ')';
}

function formatTsPaginationCall(ep) {
  if (!ep.pagination) return '';
  const args = [];
  if (ep.pathParams && ep.pathParams.length) {
    args.push('pathParams: { ' + ep.pathParams.map((p) => quoteProp(p.name) + ': ' + (p.type === 'number' ? '1' : "'value'")).join(', ') + ' }');
  }
  const argText = args.length ? '{ ' + args.join(', ') + ' }' : '';
  return 'for await (const item of client.' + ep.resource + '.' + ep.action + 'All(' + argText + ')) { /* ... */ }';
}

function formatMcpToolName(bp, ep) {
  if (ep.isAuthEndpoint) return '(handled internally by AuthAdapter)';
  return toSnake(bp.serviceName) + '_' + toSnake(ep.resource) + '_' + toSnake(ep.action);
}

function formatPythonCall(ep) {
  const args = [];
  if (ep.pathParams && ep.pathParams.length) {
    args.push('path_params={' + ep.pathParams.map((p) => JSON.stringify(p.name) + ': ' + (p.type === 'number' ? '1' : "'value'")).join(', ') + '}');
  }
  if (ep.queryParams && ep.queryParams.length) {
    args.push('query={...}');
  }
  if (ep.requestSchema) {
    args.push('body={...}');
  }
  return 'client.' + toSnake(ep.resource) + '.' + toSnake(ep.action) + '(' + args.join(', ') + ')';
}

function formatFlowCall(flow) {
  const fnName = toCamel(flow.name) + 'Flow';
  const inputs = (flow.inputs || []).map((i) => quoteProp(i.name) + ': ' + (i.type === 'number' ? '1' : "'value'")).join(', ');
  return 'const result = await ' + fnName + '(client, { ' + inputs + ' });';
}

function buildQuickStartSnippet(bp, target) {
  const svcPascal = toPascal(bp.serviceName);
  const svcSnake = toSnake(bp.serviceName);
  const firstEp = bp.endpoints.find((e) => !e.isAuthEndpoint) || bp.endpoints[0];
  if (target === 'ts') {
    const lines = [
      "import { create" + svcPascal + "Client, create" + svcPascal + "AuthFromEnv } from './generated-" + bp.serviceName + "-ts/index.js';",
      '',
      'const client = create' + svcPascal + 'Client({',
      '  auth: create' + svcPascal + 'AuthFromEnv(),',
      '});',
    ];
    if (firstEp) {
      lines.push('');
      lines.push('const data = ' + formatTsCall(firstEp) + ';');
      lines.push('console.log(data);');
    }
    return lines.join('\\n');
  }
  if (target === 'mcp') {
    return JSON.stringify({
      mcpServers: {
        [svcSnake]: {
          command: 'node',
          args: ['./generated-' + bp.serviceName + '-mcp/index.js'],
          env: Object.fromEntries((bp.auth.requiredInputs || []).map((i) => [i.envVar, ''])),
        },
      },
    }, null, 2);
  }
  if (target === 'openapi') {
    return [
      '# Import ./generated-' + bp.serviceName + '-openapi/openapi.json into:',
      '# - Swagger UI / Redoc / Scalar',
      '# - Postman / Insomnia / Bruno',
      '# - openapi-typescript / Orval / Kiota',
      '',
      'npx openapi-typescript ./generated-' + bp.serviceName + '-openapi/openapi.json -o ./api-schema.d.ts',
    ].join('\\n');
  }
  if (target === 'python') {
    const lines = [
      'from ' + svcSnake + ' import ' + svcPascal + 'Client',
      '',
      'with ' + svcPascal + 'Client.from_env() as client:',
    ];
    if (firstEp) {
      lines.push('    data = ' + formatPythonCall(firstEp));
      lines.push('    print(data)');
    } else {
      lines.push('    pass');
    }
    return lines.join('\\n');
  }
  return '';
}

function buildEnvTemplate(bp, hostAuth) {
  const inputs = (hostAuth && hostAuth.requiredInputs && hostAuth.requiredInputs.length)
    ? hostAuth.requiredInputs
    : (bp.auth && bp.auth.requiredInputs) || [];
  if (!inputs.length) return '# No environment variables required for strategy: ' + ((hostAuth && hostAuth.strategy) || bp.auth.strategy);
  return inputs.map((i) => i.envVar + '=').join('\\n');
}

function buildAuthSnippet(bp) {
  const svcPascal = toPascal(bp.serviceName);
  return [
    "import { create" + svcPascal + "Client, create" + svcPascal + "AuthFromEnv } from './index.js';",
    '',
    'const auth = create' + svcPascal + 'AuthFromEnv();',
    'const client = create' + svcPascal + 'Client({ auth });',
  ].join('\\n');
}

function schemaToTsInline(node, indent) {
  const lvl = indent || 0;
  if (!node) return 'unknown';
  const pad = '  '.repeat(lvl);
  const inner = '  '.repeat(lvl + 1);
  const variants = [];
  for (const t of node.types || []) {
    if (t === 'string' || t === 'number' || t === 'boolean' || t === 'null') variants.push(t);
    else if (t === 'array') {
      const itemType = node.items ? schemaToTsInline(node.items, lvl) : 'unknown';
      variants.push(itemType.includes('|') ? 'Array<' + itemType + '>' : itemType + '[]');
    } else if (t === 'object') {
      const entries = node.properties ? Object.entries(node.properties) : [];
      if (!entries.length) variants.push('Record<string, unknown>');
      else {
        const lines = ['{'];
        for (const [k, prop] of entries) {
          lines.push(inner + quoteProp(k) + (prop.required ? '' : '?') + ': ' + schemaToTsInline(prop, lvl + 1) + ';');
        }
        lines.push(pad + '}');
        variants.push(lines.join('\\n'));
      }
    } else {
      variants.push('unknown');
    }
  }
  if (node.nullable && !variants.includes('null')) variants.push('null');
  return [...new Set(variants)].join(' | ') || 'unknown';
}

function buildEndpointTsPreview(ep) {
  const prefix = toPascal(ep.resource) + toPascal(ep.action);
  const blocks = ['// Generated types for ' + ep.method + ' ' + ep.path];
  if (ep.pathParams && ep.pathParams.length) {
    blocks.push('export interface ' + prefix + 'PathParams {\\n' + ep.pathParams.map((p) => '  ' + quoteProp(p.name) + ': ' + p.type + ';').join('\\n') + '\\n}');
  }
  if (ep.queryParams && ep.queryParams.length) {
    blocks.push('export interface ' + prefix + 'Query {\\n' + ep.queryParams.map((q) => '  ' + quoteProp(q.name) + (q.required ? '' : '?') + ': ' + q.type + ';').join('\\n') + '\\n}');
  }
  if (ep.requestSchema) {
    blocks.push('export type ' + prefix + 'Body = ' + schemaToTsInline(ep.requestSchema, 0) + ';');
  }
  blocks.push('export type ' + prefix + 'Response = ' + (ep.responseSchema ? schemaToTsInline(ep.responseSchema, 0) : 'unknown') + ';');
  return blocks.join('\\n\\n');
}

function pickDefaultFileIndex(files, target) {
  if (!files || !files.length) return 0;
  let idx = -1;
  if (target === 'ts') idx = files.findIndex((f) => f.path === 'generated/client.ts');
  else if (target === 'mcp') idx = files.findIndex((f) => f.path === 'generated/server.ts');
  else if (target === 'openapi') idx = files.findIndex((f) => f.path === 'openapi.json');
  else if (target === 'python') idx = files.findIndex((f) => f.path.endsWith('/client.py'));
  return idx >= 0 ? idx : 0;
}

async function loadGeneratedPreview() {
  if (!blueprint || genTarget === 'overrides') return;
  const seq = ++genSeq;
  genLoading = true;
  genError = '';
  render();
  try {
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target: genTarget, standalone: genStandalone }),
    });
    if (seq !== genSeq) return;
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error generating preview');
    genFiles = data.files || [];
    genSelected = pickDefaultFileIndex(genFiles, genTarget);
  } catch (err) {
    if (seq !== genSeq) return;
    genFiles = [];
    genError = err && err.message ? err.message : 'Error generating preview';
  } finally {
    if (seq === genSeq) {
      genLoading = false;
      render();
    }
  }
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
    if (genTarget !== 'overrides') {
      diskOutDir = './generated-' + bp.serviceName + '-' + genTarget;
    }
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
  genError = '';
  diskResult = null;
  webhookResult = null;
  verifyReport = null;
  render();
  if (bp && genTarget !== 'overrides') {
    void loadGeneratedPreview();
  }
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
document.getElementById('openGenBtn').onclick = () => {
  mode = 'forge';
  if (genTarget === 'overrides') {
    genTarget = 'ts';
    if (blueprint) diskOutDir = './generated-' + blueprint.serviceName + '-ts';
    void loadGeneratedPreview();
  } else {
    render();
  }
  setTimeout(() => {
    const cardNode = document.getElementById('diskExportCard');
    if (cardNode) cardNode.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 50);
};
document.getElementById('q').oninput = (e) => { searchQ = e.target.value.toLowerCase(); render(); };
document.getElementById('methodFilter').onchange = (e) => { methodFilter = e.target.value; render(); };
document.getElementById('hostFilter').onchange = (e) => { hostFilter = e.target.value; render(); };
document.querySelectorAll('#mode button').forEach((btn) => {
  btn.onclick = () => {
    mode = btn.dataset.mode;
    render();
    if (mode === 'forge' && blueprint && genTarget !== 'overrides' && !genFiles.length && !genLoading) {
      void loadGeneratedPreview();
    }
  };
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
      const hay = (e.method + ' ' + e.resource + '.' + e.action + ' ' + e.path + ' ' + e.host + ' ' + e.id + ' ' + e.protocol).toLowerCase();
      if (!hay.includes(searchQ)) return false;
    }
    return true;
  });
}

function primarySiteHost(bp) {
  if (!bp) return '';
  return (bp.auth && bp.auth.primaryHost) || (bp.hosts && bp.hosts[0] && bp.hosts[0].host) || bp.serviceName;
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
  const siteHost = primarySiteHost(blueprint);
  const allHosts = (blueprint.hosts || []).map((h) => h.host);
  const extraCount = allHosts.length > 1 ? allHosts.length - 1 : 0;
  appendSafe(s,
    el('span', { class: 'sitepill', title: 'Target API host(s): ' + allHosts.join(', ') },
      siteHost,
      extraCount ? el('span', { class: 'muted', style: 'font-family:system-ui,sans-serif; font-weight:500;' }, '+' + extraCount) : null,
    ),
    el('span', { class: 'stat' }, el('b', null, String(blueprint.source.totalEndpoints)), ' SDK methods'),
    blueprint.source.filteredStaticEndpoints
      ? el('span', { class: 'stat muted' }, String(blueprint.source.filteredStaticEndpoints) + ' static filtered')
      : null,
    el('span', { class: 'stat' }, 'auth: ', el('b', null, blueprint.auth.strategy)),
    blueprint.flows.length
      ? el('span', { class: 'stat' }, el('b', null, String(blueprint.flows.length)), ' flow' + (blueprint.flows.length === 1 ? '' : 's'))
      : null,
  );
}

function renderLeft() {
  document.querySelectorAll('#mode button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
    btn.disabled = !blueprint;
  });
  document.getElementById('filtersBox').style.display = blueprint && mode === 'sdk' ? 'grid' : 'none';
  const list = document.getElementById('list');
  list.replaceChildren();

  if (!blueprint) {
    list.append(el('div', { class: 'empty' }, el('p', { class: 'muted' }, 'Send a recording from Surveyor to generate integrations.')));
    return;
  }

  if (mode === 'forge') {
    for (const [id, meta] of Object.entries(TARGET_META)) {
      list.append(el('div', {
        class: 'item' + (genTarget === id ? ' selected' : ''),
        onclick: () => {
          genTarget = id;
          if (id !== 'overrides') diskOutDir = './generated-' + blueprint.serviceName + '-' + id;
          genFiles = [];
          genError = '';
          diskResult = null;
          diskError = '';
          if (id !== 'overrides') {
            void loadGeneratedPreview();
          } else {
            render();
          }
        },
      },
        el('div', { class: 'top' },
          el('span', { class: 'tpill' + (meta.amber ? ' amber' : '') }, meta.badge),
          el('span', { class: 'path' }, meta.title),
        ),
        el('div', { class: 'meta' }, meta.desc)
      ));
    }
  } else if (mode === 'sdk') {
    const eps = filteredEndpoints();
    if (!eps.length) {
      list.append(el('div', { class: 'empty' }, 'No matching SDK methods.'));
      return;
    }
    for (const ep of eps) {
      list.append(el('div', {
        class: 'item' + (ep.key === selectedKey ? ' selected' : ''),
        onclick: () => { selectedKey = ep.key; render(); },
      },
        el('div', { class: 'top' },
          el('span', { class: 'mpill ' + ep.method }, ep.method),
          el('span', { class: 'path mono' }, ep.resource + '.' + ep.action),
        ),
        el('div', { class: 'meta' },
          el('span', { class: 'mono', style: 'font-size:12.5px;' }, ep.path),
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
  const tsCall = formatTsCall(ep);
  const tsPag = formatTsPaginationCall(ep);
  const statusChips = Object.entries(ep.statuses || {}).map(([code, n]) =>
    el('span', { class: 'pill ' + (code.startsWith('2') ? 'ok' : code.startsWith('4') || code.startsWith('5') ? 'err' : '') }, code + ' x' + n)
  );
  if (ep.responseMime) statusChips.push(el('span', { class: 'pill' }, ep.responseMime));
  if (ep.requestMime) statusChips.push(el('span', { class: 'pill' }, 'req: ' + ep.requestMime));

  const devRows = [
    ['TypeScript', el('code', { class: 'mono' }, tsCall)],
    tsPag ? ['TS Auto-paginate', el('code', { class: 'mono' }, tsPag)] : null,
    ['MCP Tool', el('code', { class: 'mono' }, formatMcpToolName(blueprint, ep))],
    ['Python', el('code', { class: 'mono' }, formatPythonCall(ep))],
    ep.pathParams.length ? ['Path params', ep.pathParams.map((p) => p.name + ': ' + p.type + ' (' + p.trace.reason + ')').join(' · ')] : null,
    ep.queryParams.length ? ['Query params', ep.queryParams.map((q) => q.name + (q.required ? '' : '?')).join(', ')] : null,
    ['Inference trace', ep.trace.level + ' (' + pct + '%) — ' + ep.trace.reason],
  ].filter(Boolean);

  const schemaRows = detailTab === 'req' ? flattenSchema(ep.requestSchema, '$', []) : flattenSchema(ep.responseSchema, '$', []);

  right.append(el('div', { class: 'detail' },
    el('div', { class: 'title' },
      el('span', { class: 'mpill ' + ep.method }, ep.method),
      el('h2', { class: 'mono' }, 'client.' + ep.resource + '.' + ep.action + '()'),
      el('span', { class: 'spacer' }),
      el('button', { onclick: (e) => copyWithFeedback(e.currentTarget, tsCall, 'Copy TS call') }, 'Copy TS call'),
      el('button', { class: 'primary', onclick: () => {
        mode = 'forge';
        render();
        if (genTarget !== 'overrides' && !genFiles.length && !genLoading) void loadGeneratedPreview();
      } }, 'Open in Forge'),
    ),
    el('div', { class: 'sub muted mono' }, ep.host + ep.path),
    el('div', { class: 'cards' },
      card('SDK Method', ep.resource + '.' + ep.action, true),
      card('Protocol', ep.protocol, true),
      card('Pagination', ep.pagination ? ep.pagination.strategy : 'none', true),
      card('Confidence', pct + '% (' + ep.trace.level + ')', true),
    ),
    el('div', { class: 'chips' }, statusChips),
    el('div', { class: 'hdrs' },
      el('div', { class: 'label' }, 'Generated integrations & Forge decisions'),
      ...devRows.map(([k, v]) => el('div', { class: 'kv' }, el('span', { class: 'k' }, k), el('span', null, v)))
    ),
    el('div', { class: 'panel' },
      el('div', { class: 'panel-head' },
        el('div', { class: 'seg' },
          el('button', { class: detailTab === 'res' ? 'active' : '', onclick: () => { detailTab = 'res'; render(); } }, 'Response fields'),
          el('button', { class: detailTab === 'req' ? 'active' : '', onclick: () => { detailTab = 'req'; render(); } }, 'Request fields'),
          el('button', { class: detailTab === 'types' ? 'active' : '', onclick: () => { detailTab = 'types'; render(); } }, 'TS Types'),
          el('button', { class: detailTab === 'sample' ? 'active' : '', onclick: () => { detailTab = 'sample'; render(); } }, 'Sample JSON'),
        )
      ),
      detailTab === 'types'
        ? el('div', { style: 'padding:14px;' },
            el('div', { class: 'row', style: 'margin-bottom:8px; justify-content:space-between;' },
              el('span', { class: 'muted', style: 'font-size:13.5px;' }, 'Generated TypeScript contract'),
              el('button', { onclick: (e) => copyWithFeedback(e.currentTarget, buildEndpointTsPreview(ep), 'Copy types') }, 'Copy types')
            ),
            el('pre', { class: 'codebox' }, buildEndpointTsPreview(ep))
          )
        : detailTab === 'sample'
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
      el('div', { class: 'big' }, 'Turn Surveyor traffic into working integrations'),
      el('p', { style: 'max-width:520px; margin:0 auto;' }, 'Surveyor records & documents traffic. Surveyor Forge generates Auth Recipes, typed TypeScript/Python SDKs, MCP servers, and OpenAPI 3.1 specs.'),
      el('div', { class: 'stepstrip' },
        el('span', { class: 'stat' }, '1. Send from Surveyor'),
        el('span', { class: 'stat' }, '2. Inspect Auth & SDK Map'),
        el('span', { class: 'stat' }, '3. Write to project or MCP'),
      ),
      el('div', { style: 'margin-top:16px;' }, el('span', { class: 'btn primary' }, 'Choose JSON file')),
      loadError ? el('p', { class: 'err', style: 'margin-top:12px;' }, loadError) : null
    ));
    return;
  }

  if (mode === 'forge') {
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
              genFiles = [];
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

    const meta = TARGET_META[genTarget] || TARGET_META.ts;
    const quickStart = buildQuickStartSnippet(blueprint, genTarget);
    const primaryHost = primarySiteHost(blueprint);
    const primaryHostInfo = (blueprint.hosts || []).find((h) => h.host === primaryHost) || (blueprint.hosts && blueprint.hosts[0]);
    const otherHosts = (blueprint.hosts || []).filter((h) => h.host !== primaryHost);

    const siteBanner = el('div', { class: 'sitebanner' },
      el('div', null,
        el('h2', null, 'API Integration — ', el('span', { class: 'mono' }, primaryHost)),
        el('div', { class: 'muted mono', style: 'font-size:13px; margin-top:2px;' },
          (primaryHostInfo && primaryHostInfo.baseUrl ? primaryHostInfo.baseUrl + ' · ' : '') + 'service: ' + blueprint.serviceName
        ),
      ),
      otherHosts.length
        ? el('div', { class: 'chips', style: 'margin:0;' },
            otherHosts.map((h) => el('span', { class: 'pill mono', style: 'font-size:12px;' }, '+ ' + h.host))
          )
        : null,
    );

    const cardsRow = el('div', { class: 'cards' },
      card('Auth Recipe', blueprint.auth.strategy, true),
      card('SDK Methods', blueprint.endpoints.length),
      card('Flows', blueprint.flows.length),
      card('Generated Files', genLoading ? '...' : genFiles.length),
    );

    const quickCard = el('div', { class: 'sectioncard' },
      el('div', { class: 'row', style: 'justify-content:space-between; margin-bottom:10px;' },
        el('h3', { style: 'margin:0;' }, 'Quick Start — ' + meta.title),
        el('button', { onclick: (e) => copyWithFeedback(e.currentTarget, quickStart, 'Copy snippet') }, 'Copy snippet'),
      ),
      el('pre', { class: 'codebox' }, quickStart),
    );

    const previewCard = el('div', { class: 'sectioncard' },
      el('div', { class: 'row', style: 'justify-content:space-between; margin-bottom:10px;' },
        el('h3', { style: 'margin:0;' }, 'Live Generated Files — ' + meta.title),
        el('div', { class: 'row' },
          el('label', { class: 'row', style: 'gap:6px;' },
            el('input', { type: 'checkbox', checked: genStandalone, onchange: (e) => {
              genStandalone = e.target.checked;
              void loadGeneratedPreview();
            } }),
            'Standalone (zero deps)'
          ),
          genFiles.length ? el('button', { onclick: () => {
            const blob = new Blob([JSON.stringify({ serviceName: blueprint.serviceName, target: genTarget, standalone: genStandalone, files: genFiles }, null, 2)], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = blueprint.serviceName + '-' + genTarget + '-bundle.json';
            a.click();
            URL.revokeObjectURL(a.href);
          } }, 'Download bundle JSON') : null,
          genFiles.length ? el('button', { onclick: (e) => copyWithFeedback(e.currentTarget, genFiles[genSelected].content, 'Copy file') }, 'Copy file') : null,
        )
      ),
      genLoading
        ? el('p', { class: 'muted' }, 'Generating preview...')
        : genError
          ? el('p', { class: 'err' }, genError)
          : genFiles.length
            ? el('div', null,
                el('div', { class: 'file-list' },
                  genFiles.map((f, idx) => el('button', { class: idx === genSelected ? 'active' : '', onclick: () => { genSelected = idx; render(); } }, f.path))
                ),
                el('div', { class: 'row', style: 'margin-bottom:8px;' },
                  el('code', { class: 'mono' }, genFiles[genSelected].path),
                ),
                el('pre', { class: 'codebox' }, genFiles[genSelected].content)
              )
            : el('p', { class: 'muted' }, 'No files generated yet.')
    );

    const diskCard = el('div', { class: 'sectioncard', id: 'diskExportCard' },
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
        diskResult.mcpConfig ? el('div', null,
          el('div', { class: 'row', style: 'margin-bottom:8px; justify-content:space-between;' },
            el('span', { class: 'muted', style: 'font-size:13.5px;' }, 'Add to your MCP client config:'),
            el('button', { onclick: (e) => copyWithFeedback(e.currentTarget, JSON.stringify(diskResult.mcpConfig, null, 2), 'Copy mcpServers') }, 'Copy mcpServers')
          ),
          el('pre', { class: 'codebox' }, JSON.stringify(diskResult.mcpConfig, null, 2))
        ) : null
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

    appendSafe(right, siteBanner, cardsRow, quickCard, previewCard, diskCard, whCard);
  } else if (mode === 'sdk') {
    const ep = blueprint.endpoints.find((e) => e.key === selectedKey) || blueprint.endpoints[0];
    if (ep) renderEndpointDetail(right, ep);
    else right.append(el('div', { class: 'empty' }, 'No SDK methods found in this recording.'));
  } else if (mode === 'flows') {
    const f = blueprint.flows.find((x) => x.name === selectedFlow) || blueprint.flows[0];
    if (!f) {
      right.append(el('div', { class: 'empty' }, 'No multi-step flows detected.'));
      return;
    }
    const flowSnippet = formatFlowCall(f);
    right.append(el('div', { class: 'sectioncard' },
      el('div', { class: 'row', style: 'justify-content:space-between; margin-bottom:8px;' },
        el('h2', { style: 'margin:0;' }, f.label, ' ', el('span', { class: 'pill ' + f.trace.level }, f.trace.level + ' ' + Math.round(f.trace.confidence * 100) + '%')),
        el('button', { onclick: (e) => copyWithFeedback(e.currentTarget, flowSnippet, 'Copy TS flow call') }, 'Copy TS flow call'),
      ),
      el('p', { class: 'muted', style: 'margin-top:0;' }, f.trace.reason),
      el('pre', { class: 'codebox', style: 'margin-bottom:18px;' }, flowSnippet),
      el('div', { style: 'margin-top:12px;' },
        f.calls.map((c) => el('div', { class: 'flowstep' },
          el('span', { class: 'wp' }, String(c.index + 1)),
          el('div', null,
            el('div', { class: 'row' },
              el('span', { class: 'mpill ' + c.method }, c.method),
              el('strong', { class: 'mono' }, c.resource + '.' + c.action),
              el('code', { class: 'mono muted' }, c.path),
            ),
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
    const envBlock = buildEnvTemplate(blueprint, h);
    const authSnippet = buildAuthSnippet(blueprint);
    appendSafe(right,
      el('div', { class: 'sectioncard' },
        el('div', { class: 'row', style: 'justify-content:space-between; margin-bottom:10px;' },
          el('h2', { style: 'margin:0;' }, 'Auth Recipe: ' + h.host),
          el('div', { class: 'row' },
            el('button', { onclick: (e) => copyWithFeedback(e.currentTarget, envBlock, 'Copy .env template') }, 'Copy .env template'),
            el('button', { onclick: (e) => copyWithFeedback(e.currentTarget, authSnippet, 'Copy TS auth snippet') }, 'Copy TS auth snippet'),
          )
        ),
        el('div', { class: 'chips' },
          el('span', { class: 'pill ' + h.trace.level }, h.strategy + ' (' + Math.round(h.trace.confidence * 100) + '%)'),
          h.csrfCookie ? el('span', { class: 'pill' }, 'CSRF: ' + h.csrfCookie + ' -> ' + (h.csrfHeader || '?')) : null,
          el('span', { class: 'pill' }, 'refresh: ' + h.refresh.strategy),
          h.hasLocalSession ? el('span', { class: 'pill ok' }, 'localSession attached') : null,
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
      h.steps && h.steps.length ? el('div', { class: 'sectioncard' },
        el('h3', null, 'Auth steps (' + h.steps.length + ')'),
        el('div', { style: 'margin-top:12px;' },
          h.steps.map((step, idx) => el('div', { class: 'flowstep' },
            el('span', { class: 'wp' }, String(idx + 1)),
            el('div', null,
              el('div', { class: 'row' },
                el('span', { class: 'pill medium' }, step.role),
                el('span', { class: 'mpill ' + step.method }, step.method),
                el('code', { class: 'mono' }, step.path),
              ),
              step.inputBindings && step.inputBindings.length
                ? el('div', { class: 'muted', style: 'font-size:13.5px; margin-top:4px;' },
                    'sends: ', step.inputBindings.map((b) => b.inputName + ' → ' + b.target + '.' + b.location).join(', ')
                  )
                : null,
              step.extractors && step.extractors.length
                ? el('div', { class: 'muted', style: 'font-size:13.5px; margin-top:4px;' },
                    'extracts: ', step.extractors.map((ex) => ex.source + ': ' + ex.from + ' → ' + ex.target + (ex.targetName ? ' (' + ex.targetName + ')' : '')).join(', ')
                  )
                : null,
            )
          ))
        )
      ) : null,
      h.gaps.length ? el('div', { class: 'sectioncard' },
        el('h3', null, 'Gaps & warnings'),
        el('ul', null, h.gaps.map((g) => el('li', null, g)))
      ) : null
    );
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
          void syncIfStale();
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

let lastRevision = -1;

async function syncIfStale() {
  try {
    const hRes = await fetch('/api/health');
    if (!hRes.ok) return;
    const h = await hRes.json();
    if (typeof h.blueprintRevision === 'number' && h.blueprintRevision !== lastRevision) {
      lastRevision = h.blueprintRevision;
      if (h.endpointCount > 0 || h.serviceName) {
        const bpRes = await fetch('/api/blueprint');
        if (bpRes.ok) setBlueprint(await bpRes.json());
      }
    }
  } catch { /* ignore transient disconnect */ }
}

if (typeof EventSource !== 'undefined') {
  const es = new EventSource('/api/events');
  es.addEventListener('blueprint', async (ev) => {
    try {
      const info = JSON.parse(ev.data || '{}');
      if (typeof info.revision === 'number') lastRevision = info.revision;
    } catch { /* ignore */ }
    const res = await fetch('/api/blueprint');
    if (res.ok) setBlueprint(await res.json());
  });
  es.addEventListener('open', () => { void syncIfStale(); });
}

window.addEventListener('focus', () => { void syncIfStale(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) void syncIfStale(); });

fetch('/api/health').then((r) => r.ok ? r.json() : null).then((h) => {
  if (h && typeof h.blueprintRevision === 'number') lastRevision = h.blueprintRevision;
});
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
  let blueprintRevision = initialBlueprint ? 1 : 0;
  const sseClients = new Set<ServerResponse>();

  const broadcastBlueprint = (bp: Blueprint) => {
    const msg = `event: blueprint\ndata: ${JSON.stringify({ serviceName: bp.serviceName, endpoints: bp.endpoints.length, revision: blueprintRevision })}\n\n`;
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
      sendJson(res, 200, {
        ok: true,
        uiVersion: UI_VERSION,
        serviceName: current?.serviceName ?? null,
        blueprintRevision,
        endpointCount: current?.endpoints.length ?? 0,
      });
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
          blueprintRevision++;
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
          blueprintRevision++;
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
