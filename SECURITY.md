# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private vulnerability reporting:
https://github.com/lexvanwalsem/surveyor-forge/security/advisories/new

Include what you found, steps to reproduce, and the potential impact. You will receive a reply as soon as possible.

## Security and privacy notes

- Surveyor Forge runs locally and sends no telemetry or analytics.
- Generated SDKs only communicate with the target API URL you configure.
- Opt-in Surveyor exports containing `localSession` data hold raw credentials/cookies intended strictly for local replay and testing. Never commit them to version control or attach them to issues/PRs.
- Generated `.env.example` files list variable names only; keep real credentials in `.env` or `.env.local` (both are gitignored).
