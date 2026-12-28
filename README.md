<h1 align="center">Surveyor Forge</h1>

<p align="center">
  <b>Turn <a href="https://github.com/lexvanwalsem/surveyor">Surveyor</a> API recordings into transparent blueprints, auth recipes, MCP servers, OpenAPI specs, and typed SDKs.</b><br>
  Inspect how an undocumented API actually authenticates, paginates, and passes data between calls — then generate ready-to-use integrations for TypeScript, Python, OpenAPI, and AI agents.
</p>

<p align="center">
  <a href="https://github.com/lexvanwalsem/surveyor-forge/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/lexvanwalsem/surveyor-forge/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Node.js >=20" src="https://img.shields.io/badge/Node.js-%3E%3D20-17794a">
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
          ├── ui               ── local web UI for reviewing & previewing overrides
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
- **Local Blueprint review UI**: run `surveyor-forge ui` to inspect auth, endpoints, flows, warnings, and preview overrides live in the browser.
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
```

### Common commands

```sh
# List available generator targets
node packages/cli/dist/src/bin.js targets

# 1. Analyze a Surveyor recording into blueprint.json + BLUEPRINT.md + AUTH.md
node packages/cli/dist/src/bin.js analyze examples/helpdesk-rest.json --out ./tmp/helpdesk-bp --name helpdesk

# 2. Inspect details in the terminal or launch the local review UI
node packages/cli/dist/src/bin.js inspect ./tmp/helpdesk-bp/blueprint.json --section auth
node packages/cli/dist/src/bin.js inspect ./tmp/helpdesk-bp/blueprint.json --section flows
node packages/cli/dist/src/bin.js ui ./tmp/helpdesk-bp/blueprint.json --port 4177

# 3. Generate integrations for any target
node packages/cli/dist/src/bin.js generate ./tmp/helpdesk-bp/blueprint.json --target ts --standalone --out ./tmp/helpdesk-ts
node packages/cli/dist/src/bin.js generate ./tmp/helpdesk-bp/blueprint.json --target mcp --standalone --out ./tmp/helpdesk-mcp
node packages/cli/dist/src/bin.js generate ./tmp/helpdesk-bp/blueprint.json --target openapi --out ./tmp/helpdesk-openapi
node packages/cli/dist/src/bin.js generate ./tmp/helpdesk-bp/blueprint.json --target python --out ./tmp/helpdesk-python

# 4. Verify live endpoints & detect API drift between recordings
node packages/cli/dist/src/bin.js verify ./tmp/helpdesk-bp/blueprint.json --base-url https://api.example.com --env .env.local
node packages/cli/dist/src/bin.js diff old-blueprint.json new-blueprint.json --out diff.md --fail-on-breaking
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

## Working with Surveyor

Export a recording from [Surveyor](https://github.com/lexvanwalsem/surveyor) (`0.16.0+` emits `schemaVersion: 1` with query examples and optional local session/custom header capture; older pre-v1 exports are supported too):

- By default, Surveyor never stores cookie or token values.
- For local replay, `verify --local-session`, or `localSessionFileProvider`, you can opt in to **Include local session & custom headers (local testing only)** in the Surveyor popup. Never commit exports containing `localSession` data.

## Status

All planned core phases are implemented:

- **Phase 1**: Blueprint IR with provenance, Auth Recipe Engine, runtime adapters, hybrid & standalone TypeScript SDK target, CLI (`analyze`, `inspect`, `generate`, `targets`).
- **Phase 2**: `target-mcp`, `target-openapi`, live `verify`, and API drift `diff`.
- **Phase 3**: `target-python`, `browserSessionAuth` (local session file, Playwright callback, CDP browser), and local Blueprint review `ui`.

## Contributing & Security

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for the PR workflow, architecture guidelines, and how to add new adapters or targets.

To report a security issue privately, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE).
