# Security Policy

## Reporting a vulnerability

If you discover a security issue in this project — particularly one that could
leak SimpleMDM API keys, allow unauthorized fleet actions, or bypass the
`SIMPLEMDM_ALLOW_WRITES` gate — please report it privately.

**Preferred channel:** open a
[GitHub Security Advisory](https://github.com/hov172/SimpleMDM-MCP/security/advisories/new)
on this repository. This keeps the report private until a fix is available.

**Alternative:** DM [@hov172](https://github.com/hov172) on the MacAdmins Slack.

Please include:
- A description of the issue and its impact
- Steps to reproduce (or a minimal proof of concept)
- The version / commit SHA you observed it on
- Your environment (Node version, install method — Docker / source)

Please **do not** file a public GitHub issue for security reports.

## What's in scope

- The server process itself — everything under `src/` (including the HTTP/auth layer `src/httpTransport.ts`, and the API client `src/simplemdm-client.ts`, and the report engine `src/reports/`, which writes files and spawns render subprocesses) and the runtime libraries under `scripts/lib/`
- The Docker image build (the package is not yet published to npm)
- Default permission configuration and the write-gate logic
- Input validation and URL path sanitization (`seg()`), request
  timeouts/retries, and upstream error-body truncation

## What's out of scope

- SimpleMDM's own API behavior — report those to SimpleMDM directly.
- Anthropic / OpenAI client-side issues — report to the respective vendors.
- Third-party MCP bridges (mcp-proxy, tunnels) used to expose the server over HTTP.

## Handling your SimpleMDM API key

This MCP server runs locally and uses the API key you configure. The key is
**never sent to Anthropic or OpenAI** — only the tool results (device names,
serials, OS versions, etc.) are relayed through the LLM provider as part of
the conversation.

If you configure the optional MunkiReport integration (`MUNKIREPORT_BASE_URL`),
there is a second outbound channel: the server sends fleet data (device serials,
finding messages, severities) to **your** MunkiReport instance — via the
`push_munkireport_findings` tool, `audit --publish`, or the findings
auto-publish middleware (see
[`docs/findings-middleware.md`](docs/findings-middleware.md)). On the
`ingest_mcp_findings` path **only**, the SimpleMDM API key is transmitted as the
sync-token header (`X-SimpleMDM-API-Key`) to authenticate against the
[SimpleMDM-MunkiReport module](https://github.com/hov172/SimpleMDM-MunkiReport),
which already stores that key. Session-authenticated reads never carry the key.
Point `MUNKIREPORT_BASE_URL` only at a MunkiReport instance you operate and
trust, ideally over HTTPS.

If you suspect a key has been exposed:

1. Rotate it immediately in SimpleMDM → Settings → API Keys.
2. Remove the old key from `claude_desktop_config.json`, `~/.codex/config.toml`,
   any `.env` files, and any MCP client configs that reference it.
3. Audit recent fleet activity in SimpleMDM's audit log.

## Running it remotely (HTTP mode)

`MCP_TRANSPORT=http` exposes the server on the network, so treat the bearer tokens like passwords:

- Use a read-only SimpleMDM key and give each person their own token (`MCP_HTTP_TOKENS`) so access can be revoked individually.
- Remote callers are refused `show_secrets`, are read-only unless the operator sets `MCP_HTTP_ALLOW_WRITES=true`, and any tool can be hidden for everyone with `SIMPLEMDM_TOOL_DENYLIST` (tool lists are app-wide, not per person). The report tools are allowed remotely but a remote caller is confined to the `reports/` folder (symlinks are followed before the check). Their files are read back through `read_report_file` or signed `/dl/` links: HMAC-signed, bound to one file, valid 15 minutes by default, and wrong signatures are throttled like wrong tokens. Anyone holding a live link can fetch that file, and every token holder can read every report, including `run_config_backup` output.
- Failed token attempts are logged (throttled, never with the attempted token) and counted: by default 10 wrong attempts per minute per address (plus a global budget of 10 times that) get `429`, and a valid token is never throttled by failures. Each token is also limited to 120 requests per minute (`MCP_HTTP_RATE_LIMIT`, `MCP_HTTP_AUTH_FAIL_LIMIT`; `0` turns a limit off).
- Request bodies over 4 MiB get 413, invalid JSON gets a 400, and at most 25 sessions are open at once (idle ones expire after 30 minutes). Responses carry HSTS and `nosniff` headers; the Fly config caps concurrent requests per machine.
- The admin page's report storage card runs fixed `fly ssh` and `fly volumes` commands: folder and file names must match strict patterns and appear in what the machine itself listed, deleting removes one named folder, and downloads (20 MB cap, size-checked) go to your own computer. Automatic deletion only removes `<kind>-<date>` run folders, never follows symlinks, and always keeps the newest runs of each kind.
- The optional local admin page (`scripts/admin-ui.mjs`) binds to `127.0.0.1` only, needs a one-time link plus a terminal PIN (three wrong tries burn it), and can replace but never read back the SimpleMDM key.
- Keep dependencies patched: CI runs `npm audit --omit=dev --audit-level=high`, and the example deploy workflow pins every action to a commit SHA.
- Tokens do not expire. Rotate them when someone leaves, or periodically.
- Never commit tokens, `reports/`, or `.env`. See [`docs/fly-deploy.md`](docs/fly-deploy.md).
