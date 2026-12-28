# Contributing

Thanks for wanting to contribute to Surveyor Forge. Pull requests are welcome.

## How changes are accepted

- The `main` branch is protected. Nobody pushes to it directly.
- Every change goes through a pull request reviewed and approved by the maintainer (`CODEOWNERS`).
- CI (`npm run build`, `npm test`, and the CLI smoke test) must pass on Ubuntu and Windows.

## Development workflow

1. Open an issue first for anything larger than a small fix so we align on the direction.
2. Fork the repository and create a branch using a clear prefix: `feat/...`, `fix/...`, or `docs/...`.
3. Install dev dependencies (Node.js 20 or newer):
   ```sh
   npm install
   ```
4. Make your change, add or update tests, and run:
   ```sh
   npm run build
   npm test
   ```
5. Open a pull request using the PR template.

## Architecture guidelines

Surveyor Forge is organized as npm workspaces with **zero runtime dependencies**:

- `packages/core` (`@surveyor-forge/core`) — Input adapters (`InputAdapter`), analyzers, Blueprint IR with provenance (`Trace`), overrides, and Markdown reporters.
- `packages/runtime` (`@surveyor-forge/runtime`) — Pluggable runtime adapters (`AuthAdapter`, `ProtocolAdapter`, `TransportAdapter`, and `paginate`).
- `packages/target-ts` (`@surveyor-forge/target-ts`) — Reference `GeneratorTarget` emitting hybrid and `--standalone` TypeScript SDKs.
- `packages/cli` (`@surveyor-forge/cli`) — CLI entrypoint wired to `TargetRegistry`.

### Adding a new adapter or target

- **Input adapter**: Implement `InputAdapter` (`name`, `canParse`, `parse -> NormalizedRecording`) in `packages/core`.
- **Auth / Protocol / Transport adapter**: Implement the corresponding interface in `packages/runtime` and add unit tests in `packages/runtime/test/`.
- **Generator target**: Create a workspace package implementing `GeneratorTarget` (`name`, `description`, `generate(blueprint, options) -> GeneratedFile[]`), register it in `packages/cli/src/index.ts`, and include tests that verify the generated output.

## Standards

- English only for code, comments, commit messages, and documentation.
- Keep zero runtime dependencies across all packages (`typescript` and `@types/node` are root `devDependencies` only).
- Relative imports in TypeScript (`NodeNext`) must use `.js` extensions.
- Never commit personal data, real API tokens, cookies, `.env` files, or opt-in `localSession` exports.
