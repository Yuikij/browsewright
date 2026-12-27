<div align="center">

<img src="docs/assets/logo.png" alt="Browsewright logo" width="96" />

# Browsewright

**Turn any webpage into a typed REST API, Cron workflow, or multi-account Browser MCP — with Live View & human Take Over, 100% local.**

[![Latest release](https://img.shields.io/github/v/release/Yuikij/browsewright)](https://github.com/Yuikij/browsewright/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Docker](https://img.shields.io/docker/v/yuimax/browsewright-runner?label=docker&logo=docker)](https://hub.docker.com/r/yuimax/browsewright-runner)
[![browsewright MCP server](https://glama.ai/mcp/servers/Yuikij/browsewright/badges/score.svg)](https://glama.ai/mcp/servers/Yuikij/browsewright)
![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-6366f1)

English | [简体中文](README.zh-CN.md) · [Demos](#demo-showcase) · [Why Browsewright](#why-browsewright) · [Quick Start](#quick-start) · [Live View & MCP](#browser-mcp--live-view-chatgpt--remote-agents)

</div>

```text
Browsewright (Local Playwright + Multi-Account Isolated Sessions)
│
├── Mode 1 · Build & Pin Reusable Workflows
│   Prompt via MCP ──▶ Explore & refine pages ──▶ Pin Playwright script (multi-site, multi-account)
│   ├── Typed REST API        · Schema-validated endpoints for Postman / n8n / curl
│   ├── Cron Schedules        · Recurring runs reusing saved local logins
│   └── Shareable Run URL     · 1-click copyable link to trigger the workflow anywhere
│
└── Mode 2 · Live Interactive Browser MCP
    Give any Agent or custom-MCP chatbot (ChatGPT, Claude, Cursor…) real browser control anytime
    ├── Free-form Exploration · Navigate & act on live pages without pre-written scripts
    ├── Multi-Account Swap    · Switch isolated saved profiles cleanly (zero re-login)
    └── Live View + Take Over · Watch /live/... in real time and grab manual control anytime
```

## Demo Showcase

Three real end-to-end workflows recorded on a local Browsewright instance — click play directly below (hosted via GitHub attachments, full 1080p MP4 downloads also available on the [`demo-media` release](https://github.com/Yuikij/browsewright/releases/tag/demo-media)).

### Case 1 (Mode 1) · Website → Typed REST API

Prompt an agent to build & verify a parameterized live gold-price workflow, publish it as a REST endpoint, and invoke it live from Hoppscotch/Postman.

https://github.com/user-attachments/assets/a35d98d0-cda8-47ed-bbd6-670b9c572462

Watch on [YouTube](https://youtu.be/VJkiz53dg8w) · [中文版视频 (Chinese)](https://github.com/user-attachments/assets/36aac693-97b3-47eb-a01d-38e94f993e8c) · [Download 1080p MP4](https://github.com/Yuikij/browsewright/releases/download/demo-media/case1-web-to-api-en.mp4)

### Case 2 (Mode 1) · Multi-Site → Notion + Cron

Scan Show HN → GitHub → write directly into a Notion form using your saved browser session (zero Notion API keys), scheduled daily at 09:00.

https://github.com/user-attachments/assets/d9ca9f8d-839e-4f2d-aebd-908651b1dc50

Watch on [YouTube](https://youtu.be/f_ubzkWaAc4) · [中文版视频 (Chinese)](https://github.com/user-attachments/assets/7aef8532-458c-49a5-bb4f-2459dcb8b741) · [Download 1080p MP4](https://github.com/Yuikij/browsewright/releases/download/demo-media/case2-cross-web-notion-en.mp4)

### Case 3 (Mode 2) · ChatGPT Live Multi-Account MCP + Take Over

Create a GitHub issue as Account A, switch live to Account B on the same `/live/...` stream to react & comment, and click **Take Over** anytime for manual control.

https://github.com/user-attachments/assets/be215ef4-a3b1-4812-8260-646607bc6421

Watch on [YouTube](https://youtu.be/Uvk7RpQrhRw) · [中文版视频 (Chinese)](https://github.com/user-attachments/assets/bcdecdaa-2b7c-47df-9d0a-bdcd7fe7b8cd) · [Download 1080p MP4](https://github.com/Yuikij/browsewright/releases/download/demo-media/case3-chatgpt-multi-account-mcp-en.mp4)

## Why Browsewright?

Most browser automation tools either force an LLM to click step-by-step on every run (slow, flaky, expensive) or assume a single local browser session. Browsewright bridges the gap between **AI exploration** and **production-grade deterministic execution**:

| Capability | Browsewright | Playwright / DevTools MCP | Browser Use / Stagehand | n8n / Zapier |
| --- | --- | --- | --- | --- |
| **Turn any webpage into a typed REST API** (Schema + `Idempotency-Key`) | ✅ Built-in | ❌ No | ❌ Code yourself | ⚠️ HTTP calls only |
| **Multi-account isolated sessions** (`list_auth_profiles` / `use_auth_profile`) | ✅ Hot-swap, zero re-login | ⚠️ Single browser profile | ⚠️ Manual context wiring | ❌ No browser profiles |
| **Deterministic replay** (zero per-step LLM cost after authoring) | ✅ Agent explores & verifies → pinned script | ❌ LLM drives every step | ⚠️ Per-step LLM / partial cache | ✅ Deterministic nodes |
| **Real-time Live View + 1-click Human `Take Over`** (2FA / login) | ✅ Built-in `/live/...` | ❌ No | ⚠️ External VNC / cloud | ❌ No |
| **Remote MCP over HTTPS (OAuth 2.1)** for ChatGPT / remote agents | ✅ Built-in `/mcp/browser` + stdio | ⚠️ Mostly local stdio | ❌ SDK / library | ⚠️ Partial |
| **Cron scheduling, artifacts & 100% local self-hosting** | ✅ SQLite + 1-line install / Docker | ❌ No scheduler | ❌ Build your own | ✅ Self-hosted |

## Quick start

| Method | Platforms | Service / autostart |
| --- | --- | --- |
| Install script | macOS, Linux, Windows | launchd / systemd / Windows Service |
| Docker | any Docker host | `--restart unless-stopped` |
| From source | any | optional, via the install scripts |

The install scripts download the latest release, install dependencies and
browsers, register a system service that starts on boot/login and restarts on
crash, and start the runner. If Node.js 25+ is not already on the machine, a
bundled Node runtime is downloaded automatically into the install directory.
The web UI is served at `http://localhost:8787` once the runner is up.

### macOS

```shell
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright/main/install.sh | bash
```

Installs to `~/.browsewright-runner`, config in `~/.browsewright/runner.env`, and
registers a launchd agent (`com.browsewright.runner`) that starts at login and
restarts on crash.

### Linux

```shell
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright/main/install.sh | sudo bash
```

Installs to `/opt/browsewright-runner`, config in `/etc/browsewright/runner.env`, and
registers a systemd service (`browsewright-runner`) that starts on boot.

### Windows (PowerShell, run as Administrator)

```powershell
irm https://raw.githubusercontent.com/Yuikij/browsewright/main/install.ps1 -OutFile install.ps1
powershell -ExecutionPolicy Bypass -File install.ps1
```

Installs to `C:\browsewright-runner` and registers a native Windows Service
(`BrowsewrightRunner`) via [WinSW](https://github.com/winsw/winsw) that starts on
boot, restarts on crash, and rotates logs.

### Docker

With Docker Compose (see `docker-compose.yml` in this repo):

```shell
docker compose up -d
```

Or with plain `docker run`:

```shell
docker run -d \
  --name browsewright-runner \
  --restart unless-stopped \
  --shm-size=2g \
  -p 127.0.0.1:8787:8787 \
  -v browsewright-data:/var/lib/browsewright \
  -e BROWSEWRIGHT_CONFIG_DIR=/var/lib/browsewright/config \
  yuimax/browsewright-runner:latest
```

> For remote VPS or LAN access, bind to `0.0.0.0:8787:8787` (or set `BROWSEWRIGHT_BIND_HOST=0.0.0.0` in Compose) and **enable authentication** (`BROWSEWRIGHT_AUTH_ENABLED=true`, `BROWSEWRIGHT_ADMIN_PASSWORD=<strong-password>`). Bare-metal installs bind to `127.0.0.1` by default; set `HOST=0.0.0.0` in `runner.env` only when authentication is enabled.

### Install script options

```shell
# Pin a specific release (drop sudo on macOS):
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright/main/install.sh | sudo bash -s -- --version 0.12.1

# Build and install from a source checkout:
./install.sh --from-source

# Install files only, no service registration:
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright/main/install.sh | sudo bash -s -- --no-service
```

```powershell
# Windows equivalents:
powershell -ExecutionPolicy Bypass -File install.ps1 -Version 0.12.1
powershell -ExecutionPolicy Bypass -File install.ps1 -FromSource
powershell -ExecutionPolicy Bypass -File install.ps1 -InstallDir D:\my-browsewright
powershell -ExecutionPolicy Bypass -File install.ps1 -SkipService
```

## Browser MCP & Live View (ChatGPT / Remote Agents)

Expose `/mcp/browser` over HTTPS (e.g., via Cloudflare Tunnel) with built-in OAuth 2.1 pairing to connect ChatGPT or any remote MCP client directly to your local Runner:

> [!IMPORTANT]
> Requests arriving through a reverse proxy or tunnel are automatically denied access to admin `/api/*` and `/mcp` when `BROWSEWRIGHT_AUTH_ENABLED=false`. Still, always enable `BROWSEWRIGHT_AUTH_ENABLED=true` with a strong `BROWSEWRIGHT_ADMIN_PASSWORD` if you want to manage the Web UI remotely over HTTPS.

- **Isolated browser profiles** — call `list_auth_profiles` and `use_auth_profile` to switch between saved sessions cleanly without sharing credentials.
- **Same-stream Live View (`/live/...`)** — watch every click, form fill, and profile switch alongside the real-time **Agent Activity** panel.
- **Human-in-the-loop `Take Over`** — grab interactive mouse and keyboard control at any moment for logins, 2FA, or manual verification.

<div align="center">
  <img src="docs/assets/screenshot-live-view.png" alt="Browsewright dark Live View with Take Over and Agent Activity" width="880" />
  <br />
  <sub>Real-time <code>/live/...</code> viewer showing dual-account GitHub Issue collaboration, <code>Takeover Active</code> control, and the 16-step MCP activity log.</sub>
</div>

<br />

<div align="center">
  <img src="docs/assets/screenshot-browser-mcp.png" alt="Browsewright Browser MCP OAuth 2.1 settings" width="880" />
  <br />
  <sub>Settings → <strong>Browser MCP &amp; Live View (OAuth 2.1)</strong> with 41 tools, header redaction, managed Chromium, and a paired ChatGPT client.</sub>
</div>

### Glama MCP Server Listing

Browsewright is listed on the [Glama MCP Server Directory](https://glama.ai/mcp/servers/Yuikij/browsewright), where you can:

- browse the server's tools and check its quality score
- test MCP servers online using [MCP Inspector](https://glama.ai/mcp/inspector)

## Features & UI

Browsewright is a self-hosted, local-first browser automation platform powered by
[Playwright](https://playwright.dev). It runs entirely on your own machine or server,
keeps login state and data local, and exposes a web UI, REST APIs, Cron scheduler,
and MCP endpoints to manage everything.

- **Agent access** — Call published tools, inspect failures and manage schedules via MCP.
- **Optional AI script generation** — describe a test case, and an LLM agent explores the
  real page step by step, then produces a replayable automation script. Works
  with any OpenAI-compatible API.
- **Local web UI** — projects, test cases, tasks, live runs, and artifacts, all
  managed from the browser. Bilingual interface (English / 简体中文), switchable
  from the top bar.
- **Login state management** — capture cookies + localStorage from a real
  browser session (via the built-in sandbox, local Chrome CDP, or the included
  [Chrome Session Importer extension](extensions/storagestate-importer/)) and
  re-inject them into automation runs without exposing raw cookies over HTTP APIs.
- **Tasks & scheduling** — organize cases into tasks, trigger them on a
  schedule, and track every run with full history.
- **Data tables & knowledge base** — parameterize runs with tabular data and
  feed domain knowledge to the agent.
- **Runs & artifacts** — screenshots, HTML reports, and live browser streaming
  while a run is in progress.
- **Self-host friendly** — optional authentication, multiple users, and at-rest
  encryption for stored secrets.

<div align="center">
  <img src="docs/assets/screenshot-dashboard-en.png" alt="Browsewright dashboard" width="880" />
</div>

Execution center with run history, live progress, and artifacts:

<div align="center">
  <img src="docs/assets/screenshot-runs-en.png" alt="Browsewright execution center" width="880" />
</div>

## Architecture

```mermaid
flowchart LR
  subgraph runner["Your machine / server"]
    UI["Web UI<br/>(React + Vite)"] --- API["Runner server<br/>(API + SQLite)"]
    API --> EX["Script executor<br/>(Playwright)"]
    EX --> BR["Chromium"]
  end
  BR --> SITES["Target sites"]
```

Everything — scripts, run history, login state, LLM configuration — is stored
locally in SQLite. No cloud account or external relay required.

## Service management

The installer links the `browsewright-runner` command into your PATH
(`/opt/homebrew/bin`, `/usr/local/bin`, or `~/.local/bin`). It manages the
service on macOS and Linux:

```shell
browsewright-runner status     # service status
browsewright-runner restart    # restart the service
browsewright-runner stop       # stop the service
browsewright-runner logs       # follow logs
browsewright-runner enable     # enable autostart on boot/login
browsewright-runner disable    # disable the service
browsewright-runner start      # run in the foreground (no service)
```

The native tools also work directly:

```shell
# Linux (systemd)
sudo systemctl status browsewright-runner
sudo journalctl -u browsewright-runner -f

# macOS (launchd)
launchctl print gui/$(id -u)/com.browsewright.runner
tail -f ~/.browsewright-runner/logs/runner.log
```

```powershell
# Windows (WinSW service)
Get-Service BrowsewrightRunner
C:\browsewright-runner\winsw\browsewright-service.exe status
Get-Content C:\browsewright-runner\logs\browsewright-service.out.log -Wait
```

## Upgrade

Re-run the install script. Config (`runner.env`) and data are preserved; the
application files are replaced and the service is restarted:

```shell
# macOS
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright/main/install.sh | bash

# Linux
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright/main/install.sh | sudo bash
```

```powershell
# Windows
powershell -ExecutionPolicy Bypass -File install.ps1
```

## Uninstall

```shell
# macOS / Linux: remove service + files, keep config and data
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright/main/install.sh | sudo bash -s -- --uninstall

# Also remove config and data
curl -fsSL https://raw.githubusercontent.com/Yuikij/browsewright/main/install.sh | sudo bash -s -- --uninstall --purge
```

On macOS, run without `sudo`.

```powershell
# Windows: remove service + application files, keep config and data
powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall

# Also remove config and data
powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall -Purge
```

## Try the development build with an agent

In an empty workspace, choose **Run example**. A browser checks three local orders, publishes `demo_orders`, and produces two separate files in Results, a CSV and an HTML report. The schedule starts paused. With authentication enabled, sign in to view artifacts.

Open **Connect agent** to copy a stdio configuration. The Runner does not need an LLM key for this workflow. For a source build, keep the server running and choose one command below from the repository root. Use absolute script paths in your MCP client and replace the ID placeholders.

```bash
node apps/server/dist/mcp/index.js
node apps/server/dist/mcp/index.js --project PROJECT_ID
node apps/server/dist/mcp/index.js --inspect PROJECT_ID
node apps/server/dist/mcp/index.js --operate PROJECT_ID
node apps/server/dist/mcp/cli.js PROJECT_ID list
node apps/server/dist/mcp/cli.js PROJECT_ID diagnose '{"runId":"RUN_ID"}'
```

- No arguments exposes published business tools across all projects. Calls can trigger real actions.
- `--project PROJECT_ID` (alias `--workspace PROJECT_ID`) connects the full project authoring loop (`bw_sdk`, `bw_save`, `bw_run`, `bw_runs`, `bw_diagnose`, `bw_playwright`, `bw_schedule`, `bw_config`, `bw_collection`, `bw_link`, plus published business tools).
- `--inspect` offers `bw_status`, `bw_list`, and `bw_diagnose` for one project. Ask your agent which automations need attention and which step failed.
- `--operate` adds `bw_schedule`. Take the ID and timestamp from `bw_list` and preview with `{"id":"…","expectedUpdatedAt":"…","action":"preview","dailyAt":"09:00"}`. Check the Runner time zone before using `reschedule` to replace the recurring schedule with a daily time. Omit `dailyAt` for `pause` or `resume`. Review the latest schedule after a conflict.
- With this build’s packaged Bash launcher, use `browsewright-runner mcp` or `browsewright-runner ops` in place of Node and the script path. Management requires a local Runner. Override the default `http://127.0.0.1:8787` via `BROWSEWRIGHT_BASE_URL`. For authenticated servers set `BROWSEWRIGHT_TOKEN` separately to a valid session value. Use trusted clients only. Modes limit the tools offered by the client. A process holding the session can access the existing HTTP API.

**Optional OCR** — Install Tesseract and the language pack, set `BROWSEWRIGHT_TESSERACT_BIN` to its absolute executable path, and restart the Runner. Use `const { value } = await ai.readText({selector:"#total",format:"integer",language:"eng"})` for a selected region. The limit is eight calls per script invocation, two million pixels per region, and five seconds per recognition process. Without a provider the call fails with `OCR_DISABLED`. No cloud fallback is made. Prefer DOM text and cross-check amounts independently.

**Optional Shell** — Set `BROWSEWRIGHT_SHELL_ENABLED=true` on the Runner and restart. Workspace agents can probe with `bw_shell`; saved scripts use `bw.shell(command, { host?, cwd?, timeoutMs? })`. Omit `host` to run locally (cmd on Windows, sh otherwise), or supply an OpenSSH alias/destination configured for the Runner service user. `cwd` is local; use `cd` in remote commands. The default timeout is 30 seconds, and stdout/stderr are limited to 64 KiB each. Results include the exit code, target, output and duration. Grant workspace access only to trusted clients when enabled.

For a reusable service check, use script URL `about:blank` and no auth profile, then add the script as a workflow step:

```ts
const check = await bw.shell("systemctl is-active frpc", { host: "prod-web" })
expect(check.exitCode).toBe(0)
expect(check.stdout.trim()).toBe("active")
```

Use a separate `when: "always"` workflow step to collect service logs. Command results are recorded in the existing run logs.

In Settings → SSH host connections, enter the Linux/Unix host, username and password once. The Runner generates a dedicated key, installs its public key and verifies key-based login. The Runner does not persist passwords; profiles, keys and first-seen host keys live under `DATA_DIR/ssh-hosts`. The Docker image includes OpenSSH and sshpass; install them on Linux/macOS for initialization from a source installation. Existing OpenSSH aliases still work. Agents can initialize a connection with `bw_config(target: "ssh_hosts", action: "upsert", sshHost: { name, host, port, username, password })`, or use `action: "list"` to discover initialized names and pass them to `bw_shell` or `bw.shell`.

### Releases and scoped access

Run the latest script individually and check the result in Releases before publishing. Tasks, login refreshes and API calls use the pinned version. Restoring an earlier version preserves history. Unpublished cases keep following the latest script.

Use Connect agent to issue a revocable 30-day credential. Set `BROWSEWRIGHT_AGENT_TOKEN` in your client. Prefer scoped credentials. Additional modes include `--propose PROJECT_ID` for inert script suggestions and `--published PROJECT_ID` for API-enabled pinned tools. The server checks project and permission for these credentials. With login disabled, other local programs still have direct HTTP access.

Missed schedules require review and do not replay automatically. HTTP calls can supply `Idempotency-Key` to retrieve the original successful result for an identical request and caller. Check the original operation before retrying a 409.

## Authentication & security

Authentication is disabled by default. To protect a self-hosted runner, set:

```shell
BROWSEWRIGHT_AUTH_ENABLED=true
BROWSEWRIGHT_ADMIN_USER=admin
BROWSEWRIGHT_ADMIN_PASSWORD=<strong-password>
```

In production, the runner refuses to start without authentication when
`APP_ORIGIN` is not localhost unless you explicitly set:

```shell
BROWSEWRIGHT_ALLOW_INSECURE_NO_AUTH=true
```

LLM account storage can be shared by every login or separated per user:

```shell
BROWSEWRIGHT_LLM_SCOPE=shared    # default
BROWSEWRIGHT_LLM_SCOPE=per_user  # each login has its own LLM configs and secrets
```

To pin a custom encryption key for stored API keys, Git credentials, and
browser login state at rest, set:

```shell
BROWSEWRIGHT_SECRET_KEY=<strong-random-secret>
```

When unset, Browsewright automatically generates and persists a `0600` local key
file at `DATA_DIR/.secret.key` so newly stored secrets remain encrypted at rest.
Keep the same key (or back up `.secret.key`) across restarts. Existing
plaintext rows stay readable, while encrypted rows require the same key to
decrypt.

Multiple users can be seeded with:

```shell
BROWSEWRIGHT_USERS=alice:password:admin,bob:password:user
```

## Development

Requires Node.js 25+ and pnpm 10:

```shell
pnpm install --frozen-lockfile
pnpm --filter @browsewright/server exec playwright install chromium
pnpm --filter @browsewright/server exec patchright install chromium
pnpm dev        # builds shared/runner, then runs web UI + server in watch mode
pnpm build      # build all workspaces
pnpm start      # run the built server
```

## Release

This repository contains the Browsewright source. Release artifacts
are packaged as `browsewright-runner-<version>.tar.gz`.

## License

[MIT](LICENSE)
