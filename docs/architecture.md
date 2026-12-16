# Architecture

A map of where things live. For behaviour, see the files linked from [`docs/README.md`](README.md).

## Request flow

```
MCP client --stdio-----------------+
                                    +--> src/index.ts  (TOOLS, handleTool, resources, prompts)
MCP client --HTTP /mcp--> src/httpTransport.ts --+          |
   (bearer token checked against                            +--> write gate  (src/safety/)
    src/accountStore.ts)                                    +--> SimpleMDM    (src/simplemdm-client.ts)
                                                            +--> MunkiReport  (src/munkiReportClient.ts)
                                                            +--> reports      (src/reports/, writes under reports/)
```

## Modules

| Area | Where | Notes |
|---|---|---|
| Tool registry and dispatch | `src/index.ts` | `TOOLS` (205 static tools), `handleTool`, resources, prompts, the read cache, the tool allow and deny lists. |
| Hide usernames | `src/safety/hideUsernames.ts`, wrapped around the tool-call handler in `src/index.ts`; `scripts/reveal-usernames.mjs` | Replaces usernames in every tool result with stable codes (keyed hash) and nothing else (device names and other text are left as they are); turns codes in arguments back into names. The reveal script runs on the operator's computer. See [`hide-usernames.md`](hide-usernames.md). |
| Write gate | `src/safety/tiers.ts`, `confirm.ts`, `audit.ts` | Tiers, single-use confirm tokens (bound to the tool, the arguments and the account), and the JSONL audit log. See [`write-safety.md`](write-safety.md). |
| SimpleMDM client | `src/simplemdm-client.ts` | Basic auth, timeout and retry. A POST or PATCH is not repeated after a timeout or a 5xx. |
| MunkiReport and findings | `src/munkiReportClient.ts`, `src/findings/` | Read tools, plus the middleware that publishes findings. See [`findings-middleware.md`](findings-middleware.md). |
| Reports | `src/reports/` | The `run_*` tools start `dist/reports/cli.js` as a child process; `generate_report` runs in-process. Output goes under `reports/`. |
| Report files | `src/reportFiles.ts` | Confines every path to `reports/`, hides the people list and saved tokens, signs download links and applies retention. |
| HTTP mode | `src/httpTransport.ts` | `/mcp`, `/healthz`, `/dl/` and `/admin/*`, with rate limits, failed-login throttling and session ownership. |
| People list | `src/accountStore.ts` | SHA-256 token hashes in `reports/.accounts.json`, with signed export and import. |
| Saved credentials | `src/credentialStore.ts`, `src/credentialPreload.ts`, `src/credentialCheck.ts` | Opt-in encrypted file `reports/.credentials.enc` that the admin page (by server address) fills; checked against the real service first, applied at the next restart. |
| Admin page | `scripts/admin-ui.mjs`, `scripts/admin-ui/` | A local page on `127.0.0.1` (PIN and one-time link). It uses the server's `/admin/*` endpoints when `MCP_ADMIN_TOKEN` is set, and local files plus the `fly` command otherwise. |
| Apple data | `src/appleSchemas.ts`, `data/` | Device-management schemas (refreshed by `scripts/sync-apple-device-schemas.mjs`) and model names. |

## Where state lives

| State | Location | Survives a restart? |
|---|---|---|
| Read cache, confirm tokens, sessions | memory | No |
| People list | `reports/.accounts.json` (on the Fly volume) | Yes |
| Saved credentials (opt-in) | `reports/.credentials.enc` (encrypted, on the volume) | Yes |
| Reports | `reports/` | Yes on the Fly volume |
| Write audit trail | `MCP_WRITE_AUDIT_DIR` (on Fly: `/app/reports/audit_log`) | Yes on Fly; in a local `--rm` container only if mounted |
