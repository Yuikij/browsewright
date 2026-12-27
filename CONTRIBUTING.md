# Contributing to Browsewright

Thank you for contributing!

## Prerequisites

- **Node.js 25+** (see `.node-version`)
- **pnpm 10.20.0**

## Local Development

```bash
pnpm install --frozen-lockfile
pnpm --filter @browsewright/server exec playwright install chromium
pnpm --filter @browsewright/server exec patchright install chromium
pnpm dev
```

`pnpm dev` builds `@browsewright/shared` and `@browsewright/runner` first, then starts both the Vite frontend (`http://127.0.0.1:5173`) and Fastify server (`http://127.0.0.1:8787`) in watch mode.

## Verification Before Opening a PR

```bash
pnpm build
pnpm check
pnpm lint
node scripts/verify-browser-mcp.mjs
```

For full end-to-end workflow, REST API, scheduling, and auth checks:

```bash
node scripts/acceptance-automation.mjs
```

## Notes

- Keep `pnpm-lock.yaml` unchanged unless your PR intentionally updates dependencies.
- Keep user-facing strings bilingual (`en` and `zh`) in `apps/web/src/i18n/messages/`.
- Run `verify-browser-mcp.mjs` after touching OAuth, `/mcp/browser`, or `/live/...`.
