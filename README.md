# SimpleMDM MCP Server

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A518-brightgreen.svg)](package.json)
[![MCP](https://img.shields.io/badge/MCP-compatible-6E56CF.svg)](https://modelcontextprotocol.io)

An MCP (Model Context Protocol) server for [SimpleMDM](https://simplemdm.com) that lets you query and manage your fleet using natural language through Claude Desktop, Claude Code, or any MCP-compatible client.


## What's new

- **Run it remotely.** Serve the server from Fly.io with per-person, revocable bearer tokens, so several people can connect from Claude Code, Claude Desktop or Codex without local Docker. See [Run it remotely on Fly.io](#run-it-remotely-on-flyio).
- **Read-only by default for remote callers.** Write tools stay hidden and refused over HTTP unless the operator also sets `MCP_HTTP_ALLOW_WRITES=true`. See [Write safety](#write-safety).
- **Report tools over Fly.** The audit, inventory, diff and backup tools run remotely and save to a Fly volume.
- **Local admin page.** `scripts/admin-ui.mjs` manages people and tokens, tool lists, limits, report storage and automatic report deletion from a browser. See [Run it remotely on Fly.io](#run-it-remotely-on-flyio).

Full history: [CHANGELOG.md](CHANGELOG.md).

## Contents

- [What this lets you do](#what-this-lets-you-do)
- [Requirements](#requirements)
- [Quick Start](#quick-start)
- [Run it remotely on Fly.io](#run-it-remotely-on-flyio)
- [Install](#install)
- [Connect a client](#connect-a-client)
- [Enable write actions](#enable-write-actions)
- [Write safety](#write-safety)
- [Examples](#examples)
- [Fleet Audit (/audit)](#fleet-audit-audit)
- [Device Logs Audit (/logs-audit)](#device-logs-audit-logs-audit)
- [Fleet Inventory Reports (/inventory)](#fleet-inventory-reports-inventory)
- [Findings auto-publish middleware](#findings-auto-publish-middleware)
- [Tools](#tools)
- [Resources](#resources)
- [Prompts](#prompts)
- [API key permissions](#api-key-permissions)
- [Environment variables](#environment-variables)
- [Claude Code permissions (settings.json)](#claude-code-permissions-settingsjson)
- [Security](#security)
- [Rate limits and error behavior](#rate-limits-and-error-behavior)
- [Troubleshooting](#troubleshooting)
- [Changelog](#changelog)
- [License](#license)

---


## What this lets you do

Once connected, you can ask Claude things like:

- *"Which devices haven't checked in for 7 days?"*
- *"Show me all supervised Macs not running macOS 15.4"*
- *"Which devices in the Finance group are missing the VPN profile?"*
- *"Give me a fleet posture summary — supervised, DEP enrolled, FileVault"*
- *"How many devices are enrolled vs unenrolled?"*
- *"What apps are installed on the device with serial ABC123XYZ?"*
- *"Lock device 1234 with the message 'Contact IT at x4400'"*
- *"Run the 'rotate FileVault keys' script on every Mac in the Finance assignment group"*
- *"Set the `department` custom attribute to 'Sales' on all devices in the Sales device group"*
- *"Show me which DDM declarations are assigned to serial ABC123XYZ and which are pending"*
- *"List every managed app config pushed in the last 24 hours and the devices that received them"*

Claude decides which tools to call and in what combination. You just ask the question.

For a one-shot, exportable fleet security report (OS currency, CVEs, FileVault/SIP/Firewall/XProtect),
see the [`/audit` command](#fleet-audit-audit) — it joins your live fleet against the
[SOFA](https://sofa.macadmins.io) feed and writes CSV / Markdown / Word files. For a
targeted, legal/forensic export of a device's **activity logs** (optionally combined with
its security posture and software inventory), see [`/logs-audit`](#device-logs-audit-logs-audit).
For a **searchable inventory** of devices, installed/assigned apps and profiles, and
security posture — with a query language like `'type:laptop os:<15 filevault:off'` — see
[`/inventory`](#fleet-inventory-reports-inventory).

---

## Requirements

- **Node.js 18 or later** — check with `node --version` (developed and tested on Node 22/26). macOS: `brew install node`; the server itself is OS-agnostic (macOS/Linux)
- **A SimpleMDM API key** — get one from SimpleMDM > Settings > API Keys
- **Claude Desktop** or **Claude Code** (or any MCP-compatible client)

**Optional — for report exports** (everything degrades gracefully without them; missing
renderers are listed as skipped with a reason, and md/CSV always work):
- `pandoc` — required for the HTML and Word (`.docx`) report outputs (and therefore PDF)
- WeasyPrint (`brew install weasyprint`) **or** a headless Chrome/Chromium/Edge — PDF rendering
- `python3` — the `report-table.xlsx` workbook and `<dir>.zip` bundle

The Docker image bundles all of these already.

> **How `.env` is consumed:** the server process itself reads only real environment
> variables — it does not load `.env`. The file exists for (a) Docker via
> `--env-file .env` and (b) the report CLI, which reads only `SIMPLEMDM_API_KEY`
> from it when run from the repo root. When launching `node dist/index.js` via a
> client config, put variables in the client's `env` block.

---

## Quick Start

Fastest path with Claude Code + Docker:

```bash
git clone https://github.com/hov172/SimpleMDM-MCP
cd SimpleMDM-MCP
docker build -t simplemdm-mcp .
claude mcp add simplemdm \
  -e SIMPLEMDM_API_KEY=your-api-key-here \
  -- docker run --rm -i -e SIMPLEMDM_API_KEY -v "$PWD/reports:/app/reports" -v "$PWD/audit_log:/app/audit_log" simplemdm-mcp
```

(The bare `-e SIMPLEMDM_API_KEY` inside `docker run` is required: it forwards the
variable from the launcher's environment into the container. Without it the key
never reaches the server and startup fails.)

(The `-v` mounts keep container-written files on your disk after the `--rm`
container exits: `reports/` for the report tools' output and `audit_log/` for the
write-safety audit trail — both folders are gitignored, and the mounts are
harmless no-ops on read-only deployments.)

Replace `your-api-key-here` with a key from **SimpleMDM > Settings > API Keys**. Use a read-only key unless you plan to enable writes.

If you don't want Docker, see the source install under [Install](#install) below.
Sharing with several people, or no local Docker? See [Run it remotely on Fly.io](#run-it-remotely-on-flyio).

---

## Run it remotely on Fly.io

The server can also run as a bearer-token-protected remote service, so several people can
connect from Claude Code, Claude Desktop, Codex or any client that supports remote MCP. One
command sets everything up (needs a Fly account and a read-only SimpleMDM key):

```bash
scripts/fly-setup.sh --app <your-unique-app-name>          # macOS / Linux
.\scripts\fly-setup.ps1 -App <your-unique-app-name>        # Windows PowerShell
```

See [`docs/fly-deploy.md`](docs/fly-deploy.md) (one-command, manual and GitHub Actions paths)
and [`docs/fly-connect.md`](docs/fly-connect.md) (client setup for every platform).
Remote callers cannot request device secrets, and tokens are per person and revocable.
Remote callers are **read-only** unless the operator also sets `MCP_HTTP_ALLOW_WRITES=true`,
requests are rate limited (`MCP_HTTP_RATE_LIMIT`, default 120/min per token), wrong bearer
attempts are throttled (`MCP_HTTP_AUTH_FAIL_LIMIT`, default 10/min per source address, plus a
global budget of 10x that), and `GET /healthz` is the unauthenticated health check. To manage
people, tool lists and limits from a browser, run `FLY_APP=<your-app> node scripts/admin-ui.mjs`
on your own computer (see [`docs/fly-deploy.md`](docs/fly-deploy.md)); it asks for a terminal PIN
before the page opens.

---

## Install

### Option A — From source (recommended)
```bash
git clone https://github.com/hov172/SimpleMDM-MCP
cd SimpleMDM-MCP
cp .env.example .env
npm install
npm run build
```

### Option B — Docker container
```bash
git clone https://github.com/hov172/SimpleMDM-MCP
cd SimpleMDM-MCP
cp .env.example .env
docker build -t simplemdm-mcp .
```

> **Note:** the package is not yet published to npm — `npm install -g simplemdm-mcp`
> will not work. Install from source or Docker.
>
> **Upgrading a clone from v0.30.3 or earlier:** the repository history was
> rewritten at v0.30.4 (a committed log file containing tenant data was purged).
> A plain `git pull` will fail — run
> `git fetch origin && git reset --hard origin/main` or re-clone.

Edit `.env` and set your required values before running the container.

Run it with your env file (the `-v` mount persists generated reports — recommended):
```bash
docker run --rm -i --env-file .env -v "$PWD/reports:/app/reports" simplemdm-mcp
```

Or pass vars directly:
```bash
docker run --rm -i \
  -e SIMPLEMDM_API_KEY=your-api-key-here \
  simplemdm-mcp
```

**Optional — persist generated reports and the write audit trail.** The report
tools (`run_fleet_audit`, `run_device_logs_audit`, `run_inventory_report`) write
under `/app/reports`, and the write-safety gate logs to `/app/audit_log` — both
inside the container, which vanishes when the `--rm` container exits (the tool
response still includes the summary and report preview). Mount host directories
to keep the files:
```bash
docker run --rm -i --env-file .env -v "$PWD/reports:/app/reports" -v "$PWD/audit_log:/app/audit_log" simplemdm-mcp
```

**Optional — bake the version into the image label** for `docker inspect` traceability:

```bash
docker build --build-arg VERSION=$(node -p "require('./package.json').version") \
  -t simplemdm-mcp:$(node -p "require('./package.json').version") .
docker inspect simplemdm-mcp:$(node -p "require('./package.json').version") | grep version
```

The `VERSION` build-arg defaults to `dev` when omitted, so the basic `docker build` above is fine for local-only use.

Notes:
- Use `-i` so the MCP server can stay attached to stdio.

## Connect a client

Pick your client below — all use the same `simplemdm` MCP server over stdio; only the config location differs.

### Claude Desktop

**1. Find or create the config file**

Open Finder, press `Cmd + Shift + G`, and paste this path:
```
~/Library/Application Support/Claude/
```

Open `claude_desktop_config.json` in a text editor. If the file does not exist, create it.

**2. Add the SimpleMDM server**

```json
{
  "mcpServers": {
    "simplemdm": {
      "command": "node",
      "args": ["/path/to/SimpleMDM-MCP/dist/index.js"],
      "env": {
        "SIMPLEMDM_API_KEY": "your-api-key-here"
      }
    }
  }
}
```

If you want Claude Desktop to launch the Docker container instead:
```json
{
  "mcpServers": {
    "simplemdm": {
      "command": "docker",
      "args": ["run", "--rm", "-i", "--env-file", "/absolute/path/to/SimpleMDM-MCP/.env", "-v", "/absolute/path/to/SimpleMDM-MCP/reports:/app/reports", "simplemdm-mcp"]
    }
  }
}
```

(The `-v …/reports:/app/reports` mount is optional but recommended: it persists the files
generated by `run_fleet_audit` / `run_device_logs_audit` / `run_inventory_report` after the
`--rm` container exits.)

Build the image first:
```bash
docker build -t simplemdm-mcp /absolute/path/to/SimpleMDM-MCP
```

**3. Restart Claude Desktop**

Quit and reopen the app. You should see a tools icon in the chat input bar — click it to confirm SimpleMDM tools are listed.

---
### Claude Code (CLI)

The `claude` CLI has a built-in `mcp add` subcommand. Pick whichever transport matches how you installed the server:

**Docker:**
```bash
claude mcp add simplemdm \
  -e SIMPLEMDM_API_KEY=your-api-key-here \
  -- docker run --rm -i -e SIMPLEMDM_API_KEY -v /absolute/path/to/SimpleMDM-MCP/reports:/app/reports -v /absolute/path/to/SimpleMDM-MCP/audit_log:/app/audit_log simplemdm-mcp
```

**From source:**
```bash
claude mcp add simplemdm \
  -e SIMPLEMDM_API_KEY=your-api-key-here \
  -- node /path/to/SimpleMDM-MCP/dist/index.js
```

To keep secrets in a file instead of repeating `-e` flags, point Docker at an env-file —
and mount `reports/` (report-tool output) and `audit_log/` (write-safety audit
trail) so container-written files survive the `--rm` container:
```bash
claude mcp add simplemdm \
  -- docker run --rm -i --env-file /absolute/path/to/SimpleMDM-MCP/.env \
     -v /absolute/path/to/SimpleMDM-MCP/reports:/app/reports \
     -v /absolute/path/to/SimpleMDM-MCP/audit_log:/app/audit_log simplemdm-mcp
```

Verify the server is connected:
```bash
claude mcp list
```

Remove it later with:
```bash
claude mcp remove simplemdm
```

---
### Codex, OpenCode, ChatGPT, and other MCP clients

This is a standard stdio MCP server — any MCP-capable client can use it. Setup walkthroughs
for **Codex CLI**, **OpenCode + Ollama** (fully local LLM), **ChatGPT** (via an HTTPS bridge), and generic stdio clients live in
[`examples/README.md`](examples/README.md), alongside drop-in config files for every client.

---

## Enable write actions

By default the server is **read-only** — all query tools work, but lock/sync/restart/assign/script actions are blocked even if your API key has write permissions. This is intentional.

To enable write actions, add `SIMPLEMDM_ALLOW_WRITES=true` to your config:

```json
"env": {
  "SIMPLEMDM_API_KEY": "your-api-key-here",
  "SIMPLEMDM_ALLOW_WRITES": "true"
}
```

See [API key permissions](#api-key-permissions) below for what each action requires.

---

## Write safety

All 87 write tools are classified into **risk tiers** (low/medium/high/critical) to prevent accidents. Tiers are enforced through two independent gates: a **dry-run mode** for planning, and a **confirm-token flow** for high/critical actions when confirm mode is on.

**Risk tiers** classify the impact of each write action:

| Tier | Impact | Requires confirm | Examples |
|---|---|---|---|
| low | Idempotent; no device state change | — | `sync_device`, `push_message`, `request_munkireport_sync` |
| medium | Changes management state; reversible via another call | — | `assign_device_to_group`, `create_app`, `set_device_attribute_value` |
| high | User-visible device impact or security-state change | ✓ (if confirm mode on) | `lock_device`, `restart_device`, `update_os`, `rotate_filevault_recovery_key` |
| critical | Irreversible or destructive | ✓ (if confirm mode on) | `wipe_device`, `disable_activation_lock`, `delete_device`, `clear_passcode` |

The tier definitions live in [`src/safety/tiers.ts`](src/safety/tiers.ts).

**Dry-run mode** — pass `dry_run: true` on any write tool to preview the action without executing it. The response includes `write_gate: "dry_run"`, a description of what would happen, and `executed: false`. No API call is made. When the write names a device (`device_id`/`device_ids`), `targets` is resolved to the matching device record(s); for non-device writes (e.g. profile or group operations), `targets` is an empty array and `args` remains the source of truth for what will be affected.

**Confirm-token flow** — when `SIMPLEMDM_CONFIRM_MODE=on` (the default when writes are enabled) and you call a high/critical tool, the server returns a plan instead of executing:

1. **First call** (planning) — call the tool with normal arguments:
   ```json
   POST /tool/wipe_device
   { "device_id": "42" }
   ```
   
   Response (does not execute):
   ```json
   {
     "write_gate": "confirmation_required",
     "tier": "critical",
     "tool": "wipe_device",
     "args": { "device_id": "42" },
     "targets": [
       { "id": "42", "name": "iPhone-42", "serial": "F2LW1234ABCD" }
     ],
     "would_execute": "Remote wipe. Erases all data on the device. Irreversible. Supports iOS 17+ Return-to-Service and eSIM/data-plan preservation.",
     "executed": false,
     "confirm_token": "a1b2c3d4e5f6...",
     "expires_at": "2026-07-28T12:45:00Z",
     "instructions": "Re-call this tool with the same arguments plus confirm_token to execute."
   }
   ```
   
   The `confirm_token` is single-use and bound to your exact arguments (device IDs, resource names, etc.). It expires after 120 seconds (configurable via `SIMPLEMDM_CONFIRM_TTL_SECONDS`). The `targets` array contains resolved device records (id, name, serial; if a device cannot be looked up, `unresolved: true` is set). The `would_execute` field contains the tool's static description and does not vary per device or argument.

2. **Second call** (execution) — re-call with the identical arguments plus the token:
   ```json
   POST /tool/wipe_device
   { "device_id": "42", "confirm_token": "a1b2c3d4e5f6..." }
   ```
   
   The gate consumes the token and lets the call through to the real SimpleMDM API — the response is the raw result from that API call (e.g. SimpleMDM's job/status payload for `wipe_device`), not a gate-shaped object. There is no `executed` field on execute responses; that field only appears in `plan`/`dry_run` responses. The absence of a `write_gate` field in the response is what indicates the write actually executed.

Low and medium-tier tools execute directly (no token required). **Confirm mode can be disabled** by setting `SIMPLEMDM_CONFIRM_MODE=off`, which restores the prior behavior of immediate execution for high/critical tools — useful for headless/scriptable deployments. Disabling it logs a one-line stderr warning at startup so the weakened posture is visible. Read tools are always unaffected.

**Audit log** — every write invocation (plan, dry_run, execute, blocked) is logged to a JSONL file under `audit_log/` (default location `audit_log/audit-YYYYMMDD.jsonl`). Each entry includes the tool name, timestamp, tier, phase, arguments (redacted), outcome, and any error. Query the audit log via the `get_write_audit_log` tool:

```json
GET /tool/get_write_audit_log
{ "since": "2026-07-28T00:00:00Z", "tool": "wipe_device", "tier": "critical", "limit": 100 }
```

Returns: array of audit entries with paging support.

**Environment variables**:

- `SIMPLEMDM_CONFIRM_MODE` (default `on` when `SIMPLEMDM_ALLOW_WRITES=true`) — set `off` to execute high/critical tools directly without a token. Read per-call (no restart needed to change it), and `off` logs a one-line stderr warning at startup.
- `SIMPLEMDM_CONFIRM_TTL_SECONDS` (default `120`) — token expiration window in seconds. Malformed values (e.g. `"120s"`) fail closed to the default with a stderr warning.
- `MCP_WRITE_AUDIT_DIR` (default `audit_log/`, resolved against the install root) — directory for JSONL audit logs. **Docker:** the default resolves inside the `--rm` container, so mount it (`-v "$PWD/audit_log:/app/audit_log"`) to keep the audit trail across sessions.

**No action if writes are disabled** — when `SIMPLEMDM_ALLOW_WRITES` is unset (default), nothing changes: all write tools refuse to run with "Write actions are disabled," regardless of the confirm-mode or tier settings. The confirm layer only activates once writes are explicitly enabled.

---

## Examples

The [`examples/`](examples/) directory ships drop-in client configs and a starter query cookbook:

- [`claude-desktop.json`](examples/claude-desktop.json) — read-only Claude Desktop block
- [`claude-desktop-with-writes.json`](examples/claude-desktop-with-writes.json) — same with `SIMPLEMDM_ALLOW_WRITES=true`
- [`claude-desktop-with-munkireport.json`](examples/claude-desktop-with-munkireport.json) — Claude Desktop + MunkiReport enrichment
- [`claude-code-add.sh`](examples/claude-code-add.sh) — one-line Claude Code registration
- [`codex.toml`](examples/codex.toml) — Codex CLI config snippet
- [`opencode.json`](examples/opencode.json) — OpenCode + Ollama (local model) config
- [`docker-run.sh`](examples/docker-run.sh) — versioned `docker build` + run
- [`query-cookbook.md`](examples/query-cookbook.md) — 30+ natural-language queries grouped by intent

## MunkiReport Setup

Use this when you want the `get_munkireport_*` tools or `push_munkireport_findings` to talk to a MunkiReport instance.

1. Install the [SimpleMDM-MunkiReport module](https://github.com/hov172/SimpleMDM-MunkiReport) in your MunkiReport instance.
2. Set `MUNKIREPORT_BASE_URL=https://your-munkireport.example.com`.
3. Set `MUNKIREPORT_AUTH_HEADER_NAME=X-SIMPLEMDM-API-KEY` and `MUNKIREPORT_AUTH_HEADER_VALUE` to the same SimpleMDM API key the module stores.
4. Keep `MUNKIREPORT_COOKIE` handy for the two admin actions, `request_munkireport_sync` and `refresh_munkireport_supplemental`.
5. Test with `get_munkireport_sync_health`.

If a tool returns MunkiReport's `Authenticate first.` page, the auth header or cookie is wrong. On older module builds, cookie auth may be required for more routes.

---

## Two report surfaces

All four report types (audit / inventory / logs / executive-summary) share a unified engine (`dist/reports/cli.js`):

- **`run_fleet_audit` / `run_device_logs_audit` / `run_inventory_report` MCP tools** — spawn the unified CLI as a **host-side subprocess**. Files are written to disk under `reports/` and the tool response returns a text summary + report preview. Relative output paths resolve under the installed package root, not the MCP client's current working directory. Use these when you want on-disk output (CSVs, dossier PDFs, manifests).
- **`generate_report` MCP tool** — runs the same engine **in-process**, returns only `WriteResult` metadata (out_dir, file list with sha256). Also supports **declarative dynamic specs** for ad-hoc tables without writing a spec file. Relative output paths resolve under the installed package root. Use this for metadata-only generation, scripted pipelines, and custom one-off reports.
- **`executive-summary` report** — a leadership-facing one-pager (fleet KPIs, risk summary, top recommendations) rendered by the same engine to md/csv/docx/pdf via `generate_report` with `report: "executive-summary"` or `dist/reports/cli.js executive-summary`. Its recommendations come from the **`recommend_fixes`** tool, which merges the certificate, DEP-token, compliance, and stale-device audits into one prioritized action list — each item naming the gated workflow prompt or manual step that fixes it — and auto-publishes to MunkiReport like the other audit tools. Known limitation: the report path cannot fetch APNs-certificate or DEP-token status, so those Risk Summary rows show "unknown" with an in-document caveat pointing to `get_certificate_expiration_audit` / `get_dep_token_audit` for authoritative status.

The skills (`/audit`, `/logs-audit`, `/inventory`) invoke the run_* tools under the hood, so they also write on-disk output. Note the skills live in this repo's `.claude/skills/`, so they are available only when Claude Code runs inside the SimpleMDM-MCP directory — from any other directory, ask for the underlying `run_*` tools directly (they work from anywhere the server is registered).

---

## Fleet Audit (/audit)

A one-shot macOS fleet **security audit**: joins your live SimpleMDM inventory with the
[SOFA](https://sofa.macadmins.io) feed and reports OS currency, unfixed CVEs (including
actively-exploited ones), upgrade paths, and FileVault / SIP / Firewall / XProtect posture —
exported as CSVs plus a combined md/html/docx/pdf report. Read-only against the API.

Ask Claude — *"run a fleet security audit"*, *"audit the Faculty group, CSV only"* — or run it directly:

```bash
node dist/reports/cli.js audit --format all          # whole fleet, every format
node dist/reports/cli.js audit --group "Faculty"     # scope to a device/assignment group
```

> 📖 **Full reference:** [`docs/fleet-audit.md`](docs/fleet-audit.md) — prompt-to-flag table,
> every flag, output-file reference, metric definitions, PDF export, XProtect setup, code map.

---

## Device Logs Audit (/logs-audit)

A **targeted, legal/forensic** export of device **activity logs** for selected devices —
optionally combined with security posture and software inventory. Answers *what happened on
these specific machines, when, and in what order*: chronologically-typed CSVs, raw JSON,
status-snapshot sidecars, a SHA-256 integrity manifest with disclosures, and a combined
md/html/docx/pdf dossier. Partial collections are disclosed loudly, never silently.

Ask Claude — *"export the activity logs for serial C02ABC123XYZ"*, *"forensic log report for
the Faculty group with security posture"* — or directly:

```bash
node dist/reports/cli.js logs --serial C02ABC123XYZ --format all
node dist/reports/cli.js logs --group "Faculty" --with-inventory --with-security --format csv
```

> 📖 **Full reference:** [`docs/logs-audit.md`](docs/logs-audit.md) — prompt-to-flag table,
> selectors and flags, output-file reference, fidelity/disclosure notes, examples, code map.

---

## Fleet Inventory Reports (/inventory)

A **searchable, structured inventory** of the fleet — devices, installed + assigned apps and
profiles with deployment-gap findings, local users, groups — selected by a multi-keyword +
field-filter **query language**: `'type:laptop os:<15 filevault:off'`,
`'assigned:zoom -app:zoom'`, `'group:faculty,staff seen:>=2025-01-01'`, `'-seen:90d'`.
Three report styles (audit dossier, people-facing roster, flat spreadsheet), with CSV twins
of every table.

Ask Claude — *"which MacBooks are still on macOS 14 or older, excluding loaners?"*,
*"a roster of the faculty machines I can hand to the department"* — or directly:

```bash
node dist/reports/cli.js inventory --search 'type:laptop os:<15' --format all
node dist/reports/cli.js inventory --group "Library" --report-style roster
```

> 📖 **Full reference:** [`docs/inventory.md`](docs/inventory.md) — the complete query-language
> grammar, prompt cookbook with ready-to-paste templates, every flag and output column,
> findings semantics, and the partial-data completeness model.

### Compare two runs (diff)

The reason to re-run the same report is to see what changed — so diff two runs instead
of re-reading thousands of findings:

```bash
node dist/reports/cli.js diff reports/inventory-<older> reports/inventory-<newer>
```

Reports devices added/removed, meaningful field changes (OS, FileVault, SIP, firewall,
group, supervision, …; volatile per-check-in fields like `seen_at`/battery/storage are
ignored), and findings new vs resolved, and writes `diff-vs-<older>.md` into the newer
run's directory. Also available as the `run_report_diff` MCP tool (both paths must live
under the install root's `reports/`). Purely local — no API calls.

### Config backup (disaster recovery)

`run_config_backup` exports everything reproducible about the tenant — every custom
profile's actual downloaded mobileconfig XML, custom declarations, scripts (with
content), assignment/device groups, and custom attributes — with a sha256 manifest,
under `reports/config-backup-<timestamp>/`. It is the only way to recover a deleted
hand-crafted mobileconfig, and works fully with a read-only API key. Native
SimpleMDM-built profiles have no download endpoint, so they are captured as metadata only.

---

## Findings auto-publish middleware

Beyond the manual `run_fleet_audit --publish` path, an opt-in middleware can
automatically turn eligible tool calls (compliance/health-check reads, an
inventory-tool allowlist, and action-tool **failures**) into MunkiReport
findings, with a persistent retry queue and `findings status/retry/dry-run/validate`
CLI subcommands. Off by default (`MUNKIREPORT_ENABLED=false`) — see
[`docs/findings-middleware.md`](docs/findings-middleware.md) for configuration,
behavior per tool category, and the CLI.

---

## Tools

The server registers **205 tools** covering the full SimpleMDM API surface (including, within that total: 31 derived fleet-analytics tools, 16 MunkiReport tools, 16 Apple schema helper tools). Reads are always available; writes require `SIMPLEMDM_ALLOW_WRITES=true`. Every tool ships with MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`) so compatible clients can render the correct confirmation UI.

Apple schema helpers (`search_apple_device_management_schemas`, `get_apple_device_management_schema`, `validate_apple_payload`, `build_mobileconfig`, `build_custom_declaration_payload`, plus convenience builders for Wi-Fi, restrictions, SCEP/certificates, VPN, web clips, content filters, FileVault escrow, firewall, passcode, and software update settings) use `data/apple-device-management/schema-cache.json`, generated from Apple's public `apple/device-management` YAML schemas, with curated fallback data for high-value payloads. They do not call the third-party Apple Profile Builder site at runtime. See [`docs/apple-schema-helpers.md`](docs/apple-schema-helpers.md) for the search -> validate/build -> create SimpleMDM profile/declaration workflow and [`data/apple-device-management/README.md`](data/apple-device-management/README.md) for cache refresh/maintenance details.

👉 **See [`docs/tools.md`](docs/tools.md) for the complete catalog** — every read and write tool, grouped by area.

---

## Resources

Alongside tools, this server exposes canonical **MCP resources** that clients can browse independently of the tool surface. Each returns JSON.

| URI | What it returns |
|---|---|
| `simplemdm://fleet/summary` | Fleet KPIs (alias for `get_fleet_summary`) |
| `simplemdm://reports/security-posture` | Fleet-wide posture percentages (alias for `get_security_posture`) |
| `simplemdm://reports/os-versions` | OS version distribution across the fleet |
| `simplemdm://reports/enrollment` | Enrolled/unenrolled totals plus the list of unenrolled devices |
| `simplemdm://reports/filevault` | FileVault on/off per enrolled Mac (for compliance review) |
| `simplemdm://reports/top-apps` | Apps ranked by install count across the fleet (alias for `get_top_installed_apps`) |
| `simplemdm://reports/unmanaged-apps` | Apps installed on the fleet but missing from the catalog |
| `simplemdm://reports/stale-devices` | Enrolled devices not checked in for >14 days |
| `simplemdm://reports/storage-health` | Devices below disk/battery thresholds |
| `simplemdm://inventory/devices` | Full device list (auto-paginated) |
| `simplemdm://inventory/assignment-groups` | All assignment groups with membership |
| `simplemdm://inventory/apps` | Full app catalog (auto-paginated) |
| `simplemdm://audit/recent-writes` | Local audit log of recent write operations (last 50 entries, no API call) |
| `simplemdm://recommendations` | Fleet health recommendations from security/compliance rules |
| `simplemdm://fleet/risk` | Security posture, APNs certificate audit, DEP token status, stale devices, recent write errors |

Resources are loaded via the client's resource picker (Claude Desktop/Code → `Resources` menu; ChatGPT connectors → resource references in a chat). Tools remain the right choice when you need to pass parameters or perform mutations.

---

## Prompts

The server ships workflow **prompts** — templated starting points selectable from the MCP client's prompt picker. Each produces a ready-to-run instruction that composes the right tools for the task.

| Prompt | Arguments | What it does |
|---|---|---|
| `fleet-health-dashboard` | — | Calls `get_fleet_summary` + `get_security_posture` + `get_certificate_expiration_audit` + `get_dep_token_audit`, summarizes posture/APNs/DEP tokens, lists outliers, proposes up to 3 actions |
| `security-audit` | — | Full posture audit; highlights any metric under 80%; pulls FileVault-off Macs from resource |
| `new-device-onboarding` | `device_ref` (ID or serial) | Verify and remediate onboarding gaps with the gated write workflow: assign groups and profiles, sync apps, refresh inventory (dry-run + confirm-token gated) |
| `device-offboarding` | `device_ref` | Offboard a device with the gated write workflow: unscope groups/profiles, then lock or wipe (dry-run + confirm-token gated), verify, and report recovery notes |
| `patch-compliance-review` | — | OS version distribution, flags devices >1 major version behind, recommends groups to prioritize |
| `stale-devices-cleanup` | `days` (default 14) | Find stale devices and remediate with the gated write workflow: sync borderline, lock long-stale (dry-run + confirm-token gated); never unenrolls or wipes |
| `app-inventory-audit` | `limit` (default 25) | Cross-fleet top-apps + unmanaged-apps audit; recommends catalog additions/removals |
| `compliance-violators-remediation` | `max_os_major_lag` (default 1) | Remediate compliance violators with the gated write workflow: update OS, assign profiles, clear passcodes by category (dry-run + confirm-token gated); escalates manual re-enrollment cases |
| `profile-coverage-remediation` | `profile_id` (required) | Close profile coverage gaps with the gated write workflow: assign to groups (bulk) or devices (per-device), sync profiles (dry-run + confirm-token gated); fully reversible |
| `configure-webhooks-guide` | — | Walkthrough and guidance for manually configuring, securing, and testing SimpleMDM webhooks |
| `lost-device-response` | `device_ref` | Lost/stolen device playbook: Lost Mode, locate, optional lock; wipe only on explicit user demand, with escalation and recovery guidance |
| `emergency-patching` | `platform` (required), `max_major_lag` (default 1) | Stages `update_os` pushes for vulnerable devices as a pilot-then-rollout, then verifies uptake |
| `semester-refresh` | `group` (required) | Education semester refresh for one assignment group: re-baselines profiles and apps, refreshes inventory, verifies coverage |
| `lab-provisioning` | `group` (required), `profile_ids` (optional), `app_ids` (optional) | Ensures a lab assignment group exists, assigns profiles/apps, pushes, and verifies coverage |

14 prompts ship in total. Destructive or write-capable prompts (offboarding, stale cleanup, lost-device-response, emergency-patching, semester-refresh, lab-provisioning, compliance-violators-remediation, profile-coverage-remediation, new-device-onboarding) follow a gated write protocol: plan → dry-run → present → wait for you to type `CONFIRM` → execute → verify → report.

---

## API key permissions

**Read-only** (recommended starting point — covers all query tools):
- Devices: read (includes logs, custom attribute values, and installed apps/profiles/users)
- Apps, Profiles, Custom Configuration Profiles / DDM Declarations: read
- Assignment Groups, Device Groups: read
- Enrollment, DEP servers/devices: read
- Scripts & script jobs, Custom Attributes, Account: read

**With writes enabled** — add whichever write domains you need (each gates its own tools):
- Devices: write (lock, wipe, sync, restart, shutdown, lost mode, OS update, inventory refresh, activation-lock disable, push message)
- Assignment Groups / Device Groups: write (create/clone/assign/unassign, push apps, sync profiles)
- Apps & Managed App Configs: write (create/update/delete app, managed-config changes)
- Custom Configuration Profiles & DDM Declarations: write (create/update/delete/assign)
- Scripts & script jobs: write (create/update/delete scripts, run/cancel jobs)
- Custom Attributes: write (create/update/delete, set device/group values)
- Enrollments: write (send invitations, delete enrollments)
- Account: write (`update_account` only)

Start with read-only. Add write permissions only if you need them, and only for the specific domains required. Two independent gates apply: the server's `SIMPLEMDM_ALLOW_WRITES=true` env flag AND the key's SimpleMDM-side permission — a write tool answers "Write actions are disabled" when the env flag is off, and `SimpleMDM 403` when the key lacks the scope. Both messages tell you which gate to open.

---

## Environment variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `SIMPLEMDM_API_KEY` | Yes | — | SimpleMDM API key |
| `SIMPLEMDM_ALLOW_WRITES` | No | `false` | Set `true` to enable write actions. Off by default. |
| `SIMPLEMDM_TIMEOUT_MS` | No | `30000` | Per-request timeout in milliseconds. Requests that exceed this are aborted. |
| `SIMPLEMDM_MAX_RETRIES` | No | `3` | Retry count for `429` and `5xx` responses. Uses Retry-After when present, otherwise exponential backoff. |
| `SIMPLEMDM_MAX_PAGES` | No | `200` | Safety cap on pagination (all list tools, fleet-analytics tools, resources). Each page fetches 100 records, so `200` = 20,000 max. Raise for very large fleets. |
| `SIMPLEMDM_CACHE_TTL_MS` | No | `300000` | In-memory cache TTL in milliseconds (default 5 min). All list endpoints and fleet-iteration results are cached; write operations automatically invalidate affected entries. Set to `0` to disable caching. |
| `SIMPLEMDM_TOOL_ALLOWLIST` | No | *(all tools)* | Comma-separated tool names or `*` globs (e.g. `check_for_update,get_fleet_summary,get_*`) to expose; everything else is hidden from `tools/list` and refused by `tools/call`. The full catalog is ~24k tokens of schema — use this with local models (Ollama/OpenCode) that cannot ingest it in time. Unmatched patterns are reported on stderr at startup. |
| `SIMPLEMDM_TOOL_DENYLIST` | No | *(none)* | Comma-separated tool names or `*` globs to hide, applied after `SIMPLEMDM_TOOL_ALLOWLIST`. Not set by default, so the report tools are available over Fly; add names to hide them for everyone. |
| `MCP_TRANSPORT` | No | `stdio` | Set `http` to serve MCP over Streamable HTTP (remote mode) instead of stdio. Requires `MCP_HTTP_TOKEN` and/or `MCP_HTTP_TOKENS`. See [`docs/fly-deploy.md`](docs/fly-deploy.md). |
| `MCP_HTTP_TOKEN` | HTTP mode | — | One shared bearer token (min 32 chars) for `POST /mcp`; appears in logs as `default`. |
| `MCP_PUBLIC_URL` | No | `https://<app>.fly.dev` on Fly | Base URL in report download links (`/dl/...`). |
| `MCP_DOWNLOAD_TTL_SECONDS` | No | `900` | Report download link lifetime in seconds (60 to 3600). |
| `MCP_HTTP_RATE_LIMIT` | No | `120` | Remote (HTTP) requests per minute per token; `0` disables. Over the limit gets `429` + `Retry-After`. |
| `MCP_HTTP_AUTH_FAIL_LIMIT` | No | `10` | Wrong bearer attempts per minute per source address before further wrong attempts get `429` (plus a global budget of 10x that); correct tokens are never throttled by failures; `0` disables. |
| `MCP_HTTP_ALLOW_WRITES` | No | unset | Remote (HTTP) callers are read-only unless this is `true`. A second switch on top of `SIMPLEMDM_ALLOW_WRITES`, so enabling writes locally never silently gives every token holder write access. |
| `MCP_HTTP_TOKENS` | HTTP mode | — | Per-person bearer tokens as `name:token,name:token` (min 32 chars each). Each person can be revoked separately; logs show the name. |
| `PORT` | No | `8080` | Listen port in HTTP mode. |
| `SIMPLEMDM_CONFIRM_MODE` | No | `on` | `off` lets high/critical write tools execute without a confirm token (read per call; logs a stderr warning at startup when writes are enabled). See [Write safety](#write-safety). |
| `SIMPLEMDM_CONFIRM_TTL_SECONDS` | No | `120` | Confirm-token lifetime in seconds; invalid values fall back to `120` with a stderr warning. |
| `MCP_WRITE_AUDIT_DIR` | No | `audit_log` | Directory for the write-safety JSONL audit trail (relative paths resolve under the install root). |
| `SIMPLEMDM_API_URL` | No | `https://a.simplemdm.com/api/v1` | Read only by `scripts/fly-setup.*` and `scripts/admin-ui.mjs` (testing only; leave unset). The server itself always uses the SimpleMDM API base URL built into `src/simplemdm-client.ts`. |
| `FLY_APP` | Admin UI | — | Fly app name for `scripts/admin-ui.mjs`. |
| `FLY_BIN` | No | `fly` | Path to the `fly` CLI used by the setup scripts and admin UI. |
| `ADMIN_UI_PORT` | No | `47300` | Local admin UI port. Unset: tries 47300, then any free port; an explicit value never falls back. |
| `ADMIN_UI_IDLE_MINUTES` | No | `30` | Admin UI exits after this many idle minutes. |
| `FLY_USERS_FILE` | No | `reports/fly-users.txt` | Local per-person token registry used by the admin UI and `scripts/fly-users.*`. For the admin UI it ranks below `--users-file PATH` and above the choice saved from the page (`scripts/fly-users.*` ignore the saved choice). |
| `FLY_ADMIN_SETTINGS_FILE` | No | `reports/fly-admin-settings.json` | Where the admin UI remembers the people list file chosen on its page. |
| `FLY_TOOL_LISTS_FILE` | No | `reports/fly-tool-lists.json` | Where the admin UI stores the tool allow/deny lists. |
| `FLY_LIMITS_FILE` | No | `reports/fly-limits.json` | Where the admin UI stores the remote request limits. |
| `FLY_RETENTION_FILE` | No | `reports/fly-retention.json` | Where the admin UI stores the automatic report deletion setting. |
| `MCP_REPORTS_MAX_AGE_DAYS` | No | `0` (off) | Fly secret set by the admin page: delete report run folders older than this many days. |
| `MCP_REPORTS_KEEP_LATEST` | No | `3` | Fly secret set by the admin page: always keep this many newest runs of each kind. |
| `SIMPLEMDM_FLEET_CONCURRENCY` | No | `8` | Worker count for fleet-iteration analytics tools. Lower (`4`) if you see 429s; raise (`16`) only if your tenant tolerates it. |
| `MAC_OS_ELIGIBILITY_OVERRIDE` | No | — | JSON object mapping model-prefix → max-macOS-major. Patches the built-in support table used by `get_os_eligibility` without redeploying. Example: `{"Mac16,":15,"MacBookPro18,":15}`. |
| `CURRENT_SUPPORTED_OS_OVERRIDE` | No | — | JSON object overriding the currently-shipping major per platform (used as the OS-lag baseline by `get_compliance_violators`). Example: `{"mac":26,"ios":26,"ipad":26}`. Update on each Apple major release. |
| `LOCAL_APP_MODE` | No | `false` | Set `true` to route bridged requests through the optional Report-SimpleMDM local app bridge. Only the bridged tools work **without** `SIMPLEMDM_API_KEY` (`get_fleet_summary`, `get_security_posture`, the `get_munkireport_*` tools, and the filevault report resource) — all other tools still call the SimpleMDM API directly and require the key. |
| `LOCAL_APP_BASE_URL` | No | `http://127.0.0.1:49552` | Base URL of the local app bridge (used only when `LOCAL_APP_MODE=true`). |
| `LOCAL_APP_TOKEN` | No | — | Bearer token for the local app bridge. **Required** when `LOCAL_APP_MODE=true`. |
| `LOCAL_APP_TIMEOUT_MS` | No | `15000` | Timeout when using the optional Report-SimpleMDM local app bridge. |
| `MUNKIREPORT_BASE_URL` | No | — | Base URL of your MunkiReport instance (e.g. `https://munkireport.example.com`). Required for `get_munkireport_*` tools when not using the local app bridge. The instance must run the [SimpleMDM-MunkiReport module](https://github.com/hov172/SimpleMDM-MunkiReport), which provides the `/module/simplemdm/…` routes these tools call. |
| `MUNKIREPORT_MODULE_PREFIX` | No | `/module/simplemdm` | Path prefix for the MunkiReport simplemdm module endpoints. |
| `MUNKIREPORT_AUTH_HEADER_NAME` | No | — | HTTP header name for MunkiReport authentication (e.g. `Authorization`). |
| `MUNKIREPORT_AUTH_HEADER_VALUE` | No | — | HTTP header value for MunkiReport authentication (e.g. `Bearer <token>`). |
| `MUNKIREPORT_COOKIE` | No | — | Cookie string for MunkiReport session-based authentication (alternative to header auth). |
| `MUNKIREPORT_ENABLED` | No | `false` | Master switch for the [findings auto-publish middleware](docs/findings-middleware.md). |
| `MCP_PUBLISH_MODE` | No | `manual` | `auto` \| `dry_run` \| `manual` \| `disabled` — see [`docs/findings-middleware.md`](docs/findings-middleware.md). |
| `MCP_PUBLISH_MIN_SEVERITY` | No | `warning` | Skip auto-published findings below this severity (`danger`/`warning`/`info`). |
| `MCP_PUBLISH_INVENTORY_TOOLS` | No | *(empty)* | Comma-separated allowlist opting specific inventory tools into auto-publish. |
| `MCP_FINDINGS_QUEUE_DIR` | No | *(unset)* | Directory for the findings middleware's persistent on-disk retry queue. Unset = queue disabled. |

---

## Claude Code permissions (settings.json)

Pre-built allow/deny permission templates for running this server under Claude Code —
including a read-only profile and an auto-mode profile with destructive tools denied —
live in [`docs/claude-code-permissions.md`](docs/claude-code-permissions.md), with copy-paste
`settings.json` blocks.

---

## Security

**Your API key stays on your machine.** It is stored in `claude_desktop_config.json` and used only by the MCP server process running locally. It is never sent to Anthropic.

**Fleet data goes through Anthropic.** The questions you ask and the tool results Claude receives — including device names, serial numbers, OS versions, and group names — are processed by Anthropic's servers as part of the conversation. Review [Anthropic's privacy policy](https://www.anthropic.com/privacy) for your compliance requirements. Teams and Enterprise plans have additional data privacy agreements.

**The config file is plaintext.** `claude_desktop_config.json` stores the API key in cleartext on disk. Treat it like a password file. Do not use a full-permission API key on a shared machine.

**Writes are off by default.** You must explicitly set `SIMPLEMDM_ALLOW_WRITES=true` to enable any action that modifies fleet state. Using a read-only key with writes disabled means the worst outcome from any unexpected query is a list of devices — not a remote wipe.

**Input is validated server-side.** Every tool call is checked against its declared JSON schema for required fields and primitive types before dispatch, and every URL path segment is validated + `encodeURIComponent`-encoded to block path traversal or query injection via tool arguments.

**Network calls are hardened.** All upstream requests enforce a timeout (default 30s) with automatic retry and exponential backoff on `429` / `5xx`. Upstream error bodies are truncated before being surfaced to the client so large payloads can't leak through.

**For environments with strict data requirements** — healthcare, government, finance — use Claude for Enterprise with a BAA or DPA in place before connecting fleet data, or consult your compliance team first.

---

## Rate limits and error behavior

SimpleMDM enforces an API rate limit of roughly **60 requests per minute** per account. Tools that fan out across the fleet (bulk `list_devices` pagination, `push_apps_to_group`, `create_script_job` on large groups) can hit this quickly.

The server now handles this automatically: on `429` responses it honors the `Retry-After` header when present, otherwise falls back to exponential backoff. Retries are capped by `SIMPLEMDM_MAX_RETRIES` (default 3). Only if retries are exhausted does the error reach Claude.

How the server behaves on common API responses:

| API response | Server behavior |
|---|---|
| `200 OK` | Returned to Claude as tool output |
| `204 No Content` | Returned as `{ "success": true }` |
| `401 Unauthorized` | Surfaced as an error — API key is invalid or revoked |
| `403 Forbidden` | Surfaced as an error — API key lacks the required permission domain for that tool |
| `404 Not Found` | Returned as an error with the resource identifier |
| `429 Too Many Requests` | Retried automatically with Retry-After / exponential backoff (up to `SIMPLEMDM_MAX_RETRIES`) |
| `5xx` | Retried automatically with exponential backoff; surfaced as an error only if retries exhausted |
| Timeout | Aborted after `SIMPLEMDM_TIMEOUT_MS` (default 30s) and retried |

**Tips for large fleets**
- Prefer `get_fleet_summary` over `list_devices` for posture/KPI questions — it's one call.
- All list tools auto-paginate at 100 records per page until every page is collected. No manual pagination needed.
- Fleet-wide pagination is capped at `SIMPLEMDM_MAX_PAGES` pages (default 200 × 100 = 20k records). Raise it if your fleet is larger.
- **Results are cached in-memory** (default TTL: 5 min, configurable via `SIMPLEMDM_CACHE_TTL_MS`). Repeated calls to the same list endpoint or fleet-analytics tool within the TTL window return instantly from cache with zero API calls. Write operations automatically invalidate affected cache entries so subsequent reads pick up changes.
- For writes that touch many devices (e.g. `push_apps_to_group`), SimpleMDM queues server-side — check `list_script_jobs` / app install status a minute later rather than re-triggering.
- The fleet-analytics tools (`get_top_installed_apps`, `get_app_coverage`, `get_compliance_violators`, etc.) issue 1 HTTP per device under a bounded worker pool. Tune `SIMPLEMDM_FLEET_CONCURRENCY` (default 8) up or down based on your tenant's rate-limit headroom.

---

## Troubleshooting

**Tools don't appear in Claude Desktop**
- Quit Claude Desktop completely (Cmd+Q, not just close the window) and reopen
- Check `claude_desktop_config.json` for JSON syntax errors — an extra comma or missing bracket will silently break it
- Run `node dist/index.js` from the project directory manually to check for startup errors

**"SIMPLEMDM_API_KEY is required" error**
- The env var is missing from your config. Double-check the key name spelling in the JSON.

**API returns 401**
- The API key is invalid or has been revoked. Generate a new one in SimpleMDM > Settings > API Keys.

**Write action returns "Write actions are disabled"**
- Add `SIMPLEMDM_ALLOW_WRITES: "true"` to the `env` block in your config and restart Claude Desktop.

**Write action returns 403**
- The API key lacks the required permission domain. Check the tool's domain in the per-domain tables in [docs/tools.md](docs/tools.md) and update the key's permissions in SimpleMDM.

---

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for release history.

---

## License

[MIT](LICENSE) © Jay Ayala ([@hov172](https://github.com/hov172))

---

## 🌐 Connect With Me
- [GitHub](https://github.com/hov172)  
- [PowerShell Gallery](https://www.powershellgallery.com/profiles/hov172)  
- 📨 Slack: **@Hov172**  
- 🕹️ Discord: **Jay172_**  
- [LinkedIn](https://www.linkedin.com/in/jesus-a-785bb616?trk=people-guest_people_search-card)  
- 🐦 [Twitter / X (@AyalaSolutions)](https://twitter.com/AyalaSolutions)  
- <a href="https://bsky.app/profile/ayalasolutions.bsky.social"><img src="https://raw.githubusercontent.com/bluesky-social/social-app/main/assets/logo.png" width="20" alt="Bluesky Logo"></a> [@AyalaSolutions](https://bsky.app/profile/ayalasolutions.bsky.social)  
- [![Buy Me A Coffee](https://img.shields.io/badge/Buy_Me_A_Coffee-FFDD00?style=flat&logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/hov172)  
- 📧 *Contact via GitHub, Social accounts issues or discussions*  

---

⭐ *If you find my tools useful, consider giving them a star to support future development!*
