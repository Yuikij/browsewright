# Security Policy

## Local-First Security Model

Browsewright runs locally on your machine or self-hosted server and stores scripts, run history, and encrypted credentials in SQLite under `DATA_DIR`.

Key protections built in:

- **Default loopback binding & CSRF/CORS protection**: The Runner binds to `127.0.0.1:8787` by default. Cross-origin browser requests to admin `/api/*` endpoints and unauthenticated `/mcp` are blocked (`403`). Public cross-origin access is limited to OAuth discovery/token routes and Bearer-protected `/mcp/browser` / published `/invoke` endpoints.
- **Tunnel & proxy protection**: Even when `BROWSEWRIGHT_AUTH_ENABLED=false`, any request arriving over a reverse proxy or tunnel (e.g., Cloudflare Tunnel) is denied access to admin `/api/*` and `/mcp` unless authenticated (`401`). Exposing `/mcp/browser` over HTTPS uses OAuth 2.1 + PKCE S256 with rotating refresh tokens and one-time pairing codes.
- **Secrets encrypted at rest**: Stored browser sessions (`storageStateJson`), API keys, and sensitive settings are encrypted with AES-256-GCM using `BROWSEWRIGHT_SECRET_KEY`. If unset, Browsewright automatically generates a local `0600` key file at `DATA_DIR/.secret.key`. Decrypted `storageStateJson` is never returned over HTTP APIs.
- **Scoped agent credentials**: Project credentials (`inspect`, `propose`, `operate`, `published`, `workspace`) are stored as SHA-256 hashes and strictly enforced server-side.
- **Shell execution opt-in**: `bw_shell` and `bw.shell()` are **disabled by default**. Only enable `BROWSEWRIGHT_SHELL_ENABLED=true` for trusted workspaces.
- **Hardened browser defaults**: Private Network Access bypass (`LOCAL_NETWORK_ACCESS=1`) and TLS error bypass (`BROWSEWRIGHT_IGNORE_HTTPS_ERRORS=true`) are disabled by default.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately through [GitHub Security Advisories](https://github.com/Yuikij/browsewright/security/advisories/new) with reproduction steps and impact details. We aim to acknowledge reports within 48 hours.
