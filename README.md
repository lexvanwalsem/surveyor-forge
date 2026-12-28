# Surveyor Forge

Turn [Surveyor](https://github.com/lexvanwalsem/surveyor) API recordings into transparent **Service Blueprints**, actionable **Auth Recipes**, and typed **API clients**.

## Packages

- **`@surveyor-forge/core`** — Input adapters, Path/Schema/Endpoint/Pagination/Flow analyzers, Auth Recipe Engine, Blueprint IR with provenance (`trace`), overrides, and Markdown reporters (`BLUEPRINT.md`, `AUTH.md`).
- **`@surveyor-forge/runtime`** — Zero-dependency runtime adapters: `FetchTransport` (retry/backoff), `AuthAdapter` (`bearerAuth`, `apiKeyAuth`, `cookieSessionAuth`, `loginFlowAuth` with OTP & 401 auto-reauth, `compositeAuth`), `ProtocolAdapter` (REST, JSON-RPC, Odoo `call_kw`, GraphQL, Form), and `paginate` async generator.
- **`@surveyor-forge/target-ts`** — Generates typed TypeScript/ESM SDKs in **hybrid** mode (using `@surveyor-forge/runtime`) or **`--standalone`** mode (zero external dependencies). Preserves user edits in `custom/overrides.ts`.
- **`@surveyor-forge/cli`** — CLI to `analyze`, `inspect`, and `generate`.

## Quick Start

```sh
npm install
npm run build
npm test

# 1. Analyze a Surveyor JSON recording into blueprint.json + BLUEPRINT.md + AUTH.md
node packages/cli/dist/src/bin.js analyze examples/helpdesk-rest.json --out ./tmp/helpdesk-bp

# 2. Inspect auth recipe, endpoints, flows, or warnings in detail
node packages/cli/dist/src/bin.js inspect ./tmp/helpdesk-bp/blueprint.json --section auth
node packages/cli/dist/src/bin.js inspect ./tmp/helpdesk-bp/blueprint.json --section flows

# 3. Generate a standalone typed TypeScript client
node packages/cli/dist/src/bin.js generate ./tmp/helpdesk-bp/blueprint.json --target ts --standalone --out ./tmp/helpdesk-sdk
```
