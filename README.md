<h1 align="center">Surveyor Forge</h1>

<p align="center">
  <b>Turn <a href="https://github.com/lexvanwalsem/surveyor">Surveyor</a> API recordings into transparent blueprints, auth recipes, and typed API clients.</b><br>
  Inspect how an undocumented API actually authenticates, paginates, and passes data between calls — then generate a ready-to-use SDK.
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
          └── overrides.json   ── your renames and fixes, never clobbered
          │
          ▼  Target Emitter + Runtime Adapters
   Typed API Client            ── hybrid (@surveyor-forge/runtime) or --standalone
```

## What you get

- **Semantic path parameters**: resolves repeated `{id}` segments (`/api/tenants/{id}/tickets/{id}` → `/api/tenants/{tenantId}/tickets/{ticketId}`).
- **Typed schemas with presence tracking**: infers optional vs. required fields, nullability, and flags truncated samples.
- **Protocol detection**: handles REST, form-encoded requests, JSON-RPC 2.0, Odoo `call_kw`, and GraphQL.
- **Auth Recipe Engine**: detects `login-token-exchange`, `login-cookie-session`, `otp-2step`, `oauth2-token`, `cookie-csrf`, `bearer-static`, and `api-key-header` — reporting exact inputs, env vars, extractors, refresh strategy, and any missing pieces (`gaps`).
- **Auto-pagination & rate limits**: detects `page`, `offset`, `cursor`, and `Link` `rel="next"` pagination and generates async iterator helpers (`*All()`).
- **Multi-step flows**: turns recorded steps and data-flow chains into typed workflow functions with explicit confidence levels (`high`, `medium`, `heuristic`).
- **Safe regeneration**: user extensions live in `custom/overrides.ts`, `index.ts`, and `.env.example`, which are preserved when regenerating from a newer recording.
- **Zero runtime dependencies**: requires only Node.js 20+ (native `fetch`).

## Packages

| Package | Role |
|---|---|
| [`packages/core`](packages/core) (`@surveyor-forge/core`) | Input adapters, analyzers, Auth Recipe Engine, Blueprint IR with `Trace` provenance, overrides, Markdown reporters (`BLUEPRINT.md`, `AUTH.md`), and `TargetRegistry`. |
| [`packages/runtime`](packages/runtime) (`@surveyor-forge/runtime`) | Pluggable `FetchTransport` (timeouts, `429`/`503` retry with `Retry-After`), `AuthAdapter` (`bearerAuth`, `apiKeyAuth`, `cookieSessionAuth`, `loginFlowAuth`, `compositeAuth`), `ProtocolAdapter` (REST, Form, JSON-RPC, Odoo RPC, GraphQL), and `paginate`. |
| [`packages/target-ts`](packages/target-ts) (`@surveyor-forge/target-ts`) | TypeScript/ESM SDK target supporting both **hybrid** mode and zero-dependency **`--standalone`** mode. |
| [`packages/cli`](packages/cli) (`@surveyor-forge/cli`) | CLI commands: `analyze`, `inspect`, `generate`, and `targets`. |

## Quick Start

Requires **Node.js 20 or newer**.

```sh
git clone https://github.com/lexvanwalsem/surveyor-forge.git
cd surveyor-forge
npm install
npm run build
npm test
```

### 1. Analyze a Surveyor recording

```sh
node packages/cli/dist/src/bin.js analyze examples/helpdesk-rest.json --out ./tmp/helpdesk-bp --name helpdesk
```

This writes `blueprint.json`, `BLUEPRINT.md`, `AUTH.md`, and `blueprint.overrides.example.json`.

### 2. Inspect details

```sh
# See the detected authentication flow, required env vars, and gaps
node packages/cli/dist/src/bin.js inspect ./tmp/helpdesk-bp/blueprint.json --section auth

# Inspect inferred endpoints, flows, or warnings
node packages/cli/dist/src/bin.js inspect ./tmp/helpdesk-bp/blueprint.json --section endpoints
node packages/cli/dist/src/bin.js inspect ./tmp/helpdesk-bp/blueprint.json --section flows
node packages/cli/dist/src/bin.js inspect ./tmp/helpdesk-bp/blueprint.json --endpoint close --json
```

### 3. Generate a typed TypeScript SDK

```sh
# Standalone (zero external dependencies, drop straight into any project)
node packages/cli/dist/src/bin.js generate ./tmp/helpdesk-bp/blueprint.json --target ts --standalone --out ./tmp/helpdesk-sdk

# Hybrid (thin generated layer on top of @surveyor-forge/runtime)
node packages/cli/dist/src/bin.js generate ./tmp/helpdesk-bp/blueprint.json --target ts --out ./tmp/helpdesk-hybrid
```

### 4. Use the generated client

```ts
import { createHelpdeskClient, createHelpdeskAuthFromEnv, loginAndCloseTicketFlow } from './tmp/helpdesk-sdk/index.js';

// Option A: pass credentials directly (executes login, extracts JWT + CSRF cookie, retries on 401)
const client = createHelpdeskClient({
  credentials: {
    username: 'agent@helpdesk.example.com',
    password: process.env.HELPDESK_PASSWORD,
  },
});

// Option B: read everything from environment variables listed in AUTH.md
const envClient = createHelpdeskClient({
  auth: createHelpdeskAuthFromEnv(process.env),
});

// Auto-paginate across all pages
for await (const ticket of client.tickets.listAll({ pathParams: { tenantId: 12 } })) {
  console.log(ticket);
}

// Run a generated multi-step workflow
const closed = await loginAndCloseTicketFlow(client, { tenantId: 12 });
console.log(closed);
```

## Working with Surveyor

Export a recording from [Surveyor](https://github.com/lexvanwalsem/surveyor) (`0.16.0+` emits `schemaVersion: 1` with query examples and optional local session/custom header capture; older pre-v1 exports are supported too):

- By default, Surveyor never stores cookie or token values.
- For local replay or testing, you can opt in to **Include local session & custom headers (local testing only)** in the Surveyor popup. Never commit exports containing `localSession` data.

## Roadmap

- **Phase 1 (shipped)**: Blueprint IR with provenance, Auth Recipe Engine, runtime adapters, hybrid & standalone TypeScript SDK target, CLI (`analyze`, `inspect`, `generate`, `targets`).
- **Phase 2 (planned)**: `target-mcp` (generate an MCP server per service for AI agents), `target-openapi` (OpenAPI 3.1 export), `verify` (live smoke tests against recorded endpoints), and `diff` (detect API drift between recordings).
- **Phase 3 (planned)**: `target-python` (`httpx` SDK), browser-assisted auth adapter (Playwright/CDP for SSO/MFA), and an optional local Blueprint review UI.

## Contributing & Security

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for the PR workflow, architecture guidelines, and how to add new adapters or targets.

To report a security issue privately, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE).
