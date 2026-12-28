<p align="center">
  <img src="icons/icon.svg" alt="Surveyor Forge logo" width="96" height="96">
</p>

<h1 align="center">Surveyor Forge</h1>

<p align="center">
  <b>Turn <a href="https://github.com/lexvanwalsem/surveyor">Surveyor</a> API recordings into transparent blueprints, auth recipes, MCP servers, OpenAPI specs, and typed SDKs.</b><br>
  Inspect how an undocumented API actually authenticates, paginates, and passes data between calls — then generate ready-to-use integrations for TypeScript, Python, OpenAPI, and AI agents.
</p>

<p align="center">
  <a href="https://github.com/lexvanwalsem/surveyor-forge/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/lexvanwalsem/surveyor-forge/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Node.js 20 or newer" src="https://img.shields.io/badge/Node.js-%3E%3D20-17794a">
  <img alt="Zero runtime dependencies" src="https://img.shields.io/badge/runtime%20dependencies-none-17794a">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-17794a">
</p>

## Why Surveyor Forge?

Most traffic-to-SDK tools jump straight from raw HTTP logs to generated code. When the generated client fails with `401 Unauthorized`, breaks on duplicate `{id}` segments, or misses a multi-step flow, you are back to reverse engineering by hand.

Surveyor Forge puts a **transparent, editable Blueprint IR** and an **Auth Recipe Engine** in between:

```text
Surveyor JSON (v1 or legacy)
          │
          ▼  Input Adapter
   Service Blueprint IR        ── confidence scores, evidence traces & honest gaps
          ├── BLUEPRINT.md     ── endpoints, schemas, pagination, rate limits & flows
          ├── AUTH.md          ── detected login/CSRF/OTP flow & required env vars
          ├── diff / verify    ── detect API drift & smoke-test live endpoints
          ├── ui               ── local Studio UI (drop, inspect, preview, generate, verify)
          └── overrides.json   ── your renames and fixes, never clobbered
          │
          ▼  Target Emitters + Runtime Adapters
   ├── TypeScript SDK (--target ts [--standalone])
   ├── MCP Server     (--target mcp [--standalone])  ── for AI agents
   ├── OpenAPI 3.1    (--target openapi)             ── with x-surveyor-* extensions
   └── Python SDK     (--target python)              ── httpx + TypedDicts
```

## What you get

- **Semantic path parameters**: resolves repeated `{id}` segments (`/api/tenants/{id}/tickets/{id}` → `/api/tenants/{tenantId}/tickets/{ticketId}`).
- **Typed schemas with presence tracking**: infers optional vs. required fields, nullability, and flags truncated samples.
- **Protocol detection**: handles REST, form-encoded requests, JSON-RPC 2.0, Odoo `call_kw`, and GraphQL.
- **Auth Recipe Engine**: detects `login-token-exchange`, `login-cookie-session`, `otp-2step`, `oauth2-token`, `cookie-csrf`, `bearer-static`, and `api-key-header` — reporting exact inputs, env vars, extractors, refresh strategy, and honest `gaps`.
- **Browser-assisted auth**: pluggable `browserSessionAuth` with built-in providers for local Surveyor `localSession` exports, Playwright `storageState()` callbacks, and live Chrome DevTools Protocol (`Network.getCookies`).
- **Auto-pagination & rate limits**: detects `page`, `offset`, `cursor`, and `Link` `rel="next"` pagination and generates async iterator / generator helpers (`*All()` / `*_all()`).
- **Multi-step flows**: turns recorded steps and data-flow chains into typed workflow functions with explicit confidence levels (`high`, `medium`, `heuristic`).
- **Live verify & API drift diff**: smoke-test read-only endpoints against a live API (with optional `--local-session` and `--allow-mutations`) and diff two recordings to catch breaking changes.
- **Local Studio UI**: run `surveyor-forge ui` with or without a file to drag-and-drop recordings, inspect auth/flows/schemas, preview overrides live, preview generated code across all 4 targets, and run live verification.
- **Safe regeneration**: user extensions live in `custom/overrides.ts` / `overrides.py`, `index.ts` / `__init__.py`, and `.env.example`, which are preserved across regenerations.
- **Zero runtime dependencies**: requires only Node.js 20+ (native `fetch`).

## Packages

| Package | Role |
|---|---|
| [`packages/core`](packages/core) (`@surveyor-forge/core`) | Input adapters, analyzers, Auth Recipe Engine, Blueprint IR with `Trace` provenance, Blueprint diff engine (`diffBlueprints`), overrides, Markdown reporters, and `TargetRegistry`. |
| [`packages/runtime`](packages/runtime) (`@surveyor-forge/runtime`) | Pluggable `FetchTransport`, `AuthAdapter` (`bearerAuth`, `apiKeyAuth`, `cookieSessionAuth`, `loginFlowAuth`, `browserSessionAuth`, `compositeAuth`), `ProtocolAdapter` (REST, Form, JSON-RPC, Odoo RPC, GraphQL), and `paginate`. |
| [`packages/target-ts`](packages/target-ts) (`@surveyor-forge/target-ts`) | TypeScript/ESM SDK target supporting **hybrid** and zero-dependency **`--standalone`** modes. |
| [`packages/target-mcp`](packages/target-mcp) (`@surveyor-forge/target-mcp`) | Zero-dependency stdio MCP server target (JSON-RPC 2.0 `2024-11-05`) with mutation safety guard (`SURVEYOR_FORGE_ALLOW_MUTATIONS`). |
| [`packages/target-openapi`](packages/target-openapi) (`@surveyor-forge/target-openapi`) | OpenAPI 3.1.0 specification target with `x-surveyor-auth-recipe`, `x-surveyor-flows`, `x-surveyor-pagination`, and confidence metadata. |
| [`packages/target-python`](packages/target-python) (`@surveyor-forge/target-python`) | Typed Python 3.10+ SDK target (`httpx`, `TypedDict`, auth/protocol/pagination runtime, and flows). |
| [`packages/cli`](packages/cli) (`@surveyor-forge/cli`) | CLI commands: `analyze`, `inspect`, `generate`, `verify`, `diff`, `ui`, and `targets`. |

## Quick Start

Requires **Node.js 20 or newer**.

```sh
git clone https://github.com/lexvanwalsem/surveyor-forge.git
cd surveyor-forge
npm install
npm run build
npm test
# Optional: make `surveyor-forge` available globally
npm link
```

## Workflow with Surveyor (End-to-End)

1. **Start Surveyor Forge Studio (1 click)**
   - **Windows desktop/Start Menu app icon**: run once to install shortcuts + `surveyor-forge://` auto-launch protocol (no admin rights needed):
     ```powershell
     powershell -ExecutionPolicy Bypass -File install-windows-app.ps1
     ```
     Then launch **Surveyor Forge** from your Desktop/Start Menu — or let Surveyor start it automatically on click! (To remove later, run `uninstall-windows-app.ps1`.)
   - **Or from anywhere**: double-click [`start-studio.cmd`](start-studio.cmd), run `./start-studio.sh`, or type `surveyor-forge` (after `npm link`).
   - It automatically opens `http://127.0.0.1:4177` (or focuses the already-running instance without crashing).
2. **Record in Chrome with [Surveyor](https://github.com/lexvanwalsem/surveyor) (`0.17.0+`)**
   - Open your target web app, click **Surveyor → Record this tab**, and perform the actions you want (login, list, detail, update, etc.).
   - *(Optional for local replay/testing)*: enable **Include local session & custom headers (local testing only)** in Surveyor's Options panel so Surveyor Forge can also capture constant headers and test against your active session. Never commit exports containing `localSession`.
3. **Send directly to Studio (1 click)**
   - Click **Send to Forge** in Surveyor's popup or full view — it pushes directly to `http://127.0.0.1:4177/api/load` and Studio updates live via SSE. (You can still drag-and-drop an exported JSON file too.)
4. **Integrate directly from Studio or CLI**
   - Inside Studio's **Generate & Integrate** tab: preview files, **Write directly to project folder** (with copy-ready **MCP client config** for `mcp`), **Download bundle JSON**, or **Send to Webhook / Service URL** (`blueprint`, `openapi`, or `bundle`).
   - Or run via CLI:
   ```sh
   # Analyze into blueprint.json + BLUEPRINT.md + AUTH.md
   surveyor-forge analyze endpoints.json --out ./my-service --name myService

   # Inspect auth & flows
   surveyor-forge inspect ./my-service/blueprint.json --section auth
   surveyor-forge inspect ./my-service/blueprint.json --section flows

   # Generate integrations for any target
   surveyor-forge generate ./my-service/blueprint.json --target ts --standalone --out ./my-ts-sdk
   surveyor-forge generate ./my-service/blueprint.json --target mcp --standalone --out ./my-mcp
   surveyor-forge generate ./my-service/blueprint.json --target openapi --out ./my-openapi
   surveyor-forge generate ./my-service/blueprint.json --target python --out ./my-python-sdk

   # Push Blueprint, OpenAPI spec, or generated bundle to any HTTP endpoint / webhook
   surveyor-forge push ./my-service/blueprint.json --to https://your-platform.example/import --format openapi

   # Verify live endpoints & detect API drift between recordings
   surveyor-forge verify ./my-service/blueprint.json --base-url https://api.example.com --local-session
   surveyor-forge diff old-blueprint.json new-blueprint.json --out diff.md --fail-on-breaking
   ```

### Using a generated TypeScript client

```ts
import { createHelpdeskClient, createHelpdeskAuthFromEnv, loginAndCloseTicketFlow } from './tmp/helpdesk-ts/index.js';

const client = createHelpdeskClient({
  auth: createHelpdeskAuthFromEnv(process.env),
});

for await (const ticket of client.tickets.listAll({ pathParams: { tenantId: 12 } })) {
  console.log(ticket);
}

const closed = await loginAndCloseTicketFlow(client, { tenantId: 12 });
console.log(closed);
```

## Status

All planned core phases are implemented:

- **Phase 1**: Blueprint IR with provenance, Auth Recipe Engine, runtime adapters, hybrid & standalone TypeScript SDK target, CLI (`analyze`, `inspect`, `generate`, `targets`).
- **Phase 2**: `target-mcp`, `target-openapi`, live `verify`, and API drift `diff`.
- **Phase 3**: `target-python`, `browserSessionAuth` (local session file, Playwright callback, CDP browser), and local Studio `ui` (drag-and-drop load, live overrides, generate preview, live verify).

## Contributing & Security

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for the PR workflow, architecture guidelines, and how to add new adapters or targets.

To report a security issue privately, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE).
