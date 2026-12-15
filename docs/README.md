# Documentation index

| Doc | What it covers |
|-----|----------------|
| [`tool-names.md`](tool-names.md) | Every tool name (205) and what each can do, for the allow and deny lists |
| [`tools.md`](tools.md) | All 205 static-registry tools in per-domain tables, read/write/destructive markers, annotations, the write-safety gate, MCP resources, and prompts |
| [`write-safety.md`](write-safety.md) | Write-safety deep dive — risk tiers, `dry_run`, single-use confirm tokens, the JSONL audit log, env vars, Docker persistence |
| [`workflow-prompts.md`](workflow-prompts.md) | The 14 MCP prompts — the gated 7-step write protocol and all nine playbooks (offboarding, lost device, emergency patching, semester refresh, …) |
| [`recommendations.md`](recommendations.md) | `recommend_fixes` prioritized action list, the fleet-risk/audit/recommendations resources, and the `executive-summary` report |
| [`fleet-audit.md`](fleet-audit.md) | `/audit` deep dive — SOFA join, metrics, flags, outputs, PDF export, XProtect setup, code map |
| [`inventory.md`](inventory.md) | `/inventory` deep dive — query-language grammar, prompt cookbook, report styles, findings, completeness model, run diffs |
| [`logs-audit.md`](logs-audit.md) | `/logs-audit` deep dive — forensic export flags, outputs, fidelity/disclosure model, code map |
| [`hide-usernames.md`](hide-usernames.md) | Keeping usernames away from the AI: `MCP_HIDE_USERNAMES`, the key, the admin page card, what is hidden (with before/after examples), reports, the reveal script, limits, troubleshooting |
| [`findings-middleware.md`](findings-middleware.md) | Opt-in auto-publish of MCP tool results as MunkiReport findings — config, per-tool-category behavior, retry queue, CLI subcommands |
| [`apple-schema-helpers.md`](apple-schema-helpers.md) | The 16 Apple device-management schema tools — search/validate/build payloads, plist emission rules, schema-cache sync |
| [`claude-code-permissions.md`](claude-code-permissions.md) | Copy-paste `settings.json` permission templates for Claude Code (read-only and auto-mode profiles) |
| [`aggregation-tools-roadmap.md`](aggregation-tools-roadmap.md) | Design notes for the derived fleet-analytics tools: heuristics, caching, rejected ideas |
| [`fly-connect-desktop.md`](fly-connect-desktop.md) | Step-by-step Claude Desktop custom-connector setup for a Fly server (with screenshots) |
| [`operations.md`](operations.md) | Day-to-day checklist for the person running the deployment: backups, people and tokens, rotation, leaks, updating, taking it down |
| [`fly-deploy.md`](fly-deploy.md) | Deploy on Fly.io: one-command script (bash/PowerShell), manual steps, GitHub Actions, configuration reference |
| [`architecture.md`](architecture.md) | Where each part of the server lives and where its state is kept |
| [`fly-connect.md`](fly-connect.md) | Instructions for someone else to connect to a hosted server (Claude Code, Claude Desktop, Inspector) |

The top-level [README](../README.md) covers what the server does, install/quick start,
client setup, write gating, and the environment-variable reference. Ready-to-use client
configs live in [`examples/`](../examples/).

## Terms used in these docs

- **Person**: one server account with its own bearer token (kept as a hash in `reports/.accounts.json`).
- **SimpleMDM account**: the SimpleMDM tenant that the API key belongs to.
- **Admin page**: the local `scripts/admin-ui.mjs` page. Use this term, not "admin UI".
- **Device user account**: a macOS user account on a device (`get_device_users`). It is not a Person or a SimpleMDM account.
