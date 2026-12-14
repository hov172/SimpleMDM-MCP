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
trust, over `https://` (the server does not enforce it, and an `http://` URL would send the SimpleMDM key in clear).

If you suspect a key has been exposed:

1. Rotate it immediately in SimpleMDM → Settings → API Keys.
2. Remove the old key from `claude_desktop_config.json`, `~/.codex/config.toml`,
   any `.env` files, and any MCP client configs that reference it.
3. Audit recent fleet activity in SimpleMDM's audit log.

## Running it remotely (HTTP mode)

`MCP_TRANSPORT=http` exposes the server on the network, so treat the bearer tokens like passwords:

- Use a read-only SimpleMDM key (every SimpleMDM write tool then answers `403`, the second lock; leave Device Secrets off), and give each person their own token (server-side accounts with `MCP_ADMIN_TOKEN`; `MCP_HTTP_TOKENS` only on older setups) so access can be revoked individually.
- **Saved credentials (opt-in).** With `MCP_CREDENTIAL_STORE=1` (HTTP mode; meant for Docker and other non-Fly servers, where it is the only place the page can keep a value, since on Fly the page changes `fly secrets`) the admin token also lets its holder replace the SimpleMDM key through `/admin/credentials`. The server checks the new value against its own configured addresses first (never an address from the caller, no redirects), keeps it in `reports/.credentials.enc` (AES-256-GCM, key derived from `MCP_ADMIN_TOKEN` with scrypt, mode 600), and never returns a value, only which names are set. A weak admin token would make that file guessable offline, so keep the 32+ random characters the server requires. The file is hidden from the report tools (every letter case) and left out of report archives, but it is on the volume, so volume backups contain it: treat them like the admin token. If the token changes or the file is damaged the server fails closed (the affected integrations stay off) until an admin saves the value again. Use one server per volume: saves are serialised by a lock file with a compare-before-rename check, and a writer that stalls for more than five minutes while a second server on the same volume saves could still overwrite that save.
- `MCP_ADMIN_TOKEN` can create, export and revoke every person: keep it in a password manager, not in shell history. The account file holds SHA-256 hashes of 256-bit random tokens, never the tokens, and exports are signed with a key derived from the admin token.
- Remote callers are refused `show_secrets`, are read-only unless the operator sets `MCP_HTTP_ALLOW_WRITES=true`, and any tool can be hidden for everyone with `SIMPLEMDM_TOOL_DENYLIST` (tool lists are app-wide, not per person). The report tools are allowed remotely but a remote caller is confined to the `reports/` folder (symlinks are followed before the check). Their files are read back through `read_report_file` or signed `/dl/` links: HMAC-signed, bound to one file, valid 15 minutes by default, and wrong signatures are throttled like wrong tokens. Anyone holding a live link can fetch that file, and every token holder can read every report, including `run_config_backup` output.
- Failed token attempts are logged (throttled, never with the attempted token) and counted; wrong attempts and each token's request rate are limited (`MCP_HTTP_AUTH_FAIL_LIMIT`, `MCP_HTTP_RATE_LIMIT`; defaults in [`docs/fly-deploy.md`](docs/fly-deploy.md)), and a valid token is never throttled by failed attempts.
- Oversized request bodies and invalid JSON are rejected, the number of open sessions is capped (25 in total, 8 per token, so one token cannot lock the others out) and idle ones expire (limits: [`docs/fly-deploy.md`](docs/fly-deploy.md)). Every response carries HSTS and `nosniff` headers; the Fly config caps concurrent requests per machine.
- The admin page's report storage card runs fixed `fly ssh` and `fly volumes` commands: folder and file names must match strict patterns and appear in what the machine itself listed, deleting removes one named folder, and downloads (20 MB cap, size-checked) go to your own computer. Automatic deletion only removes `<kind>-<date>` run folders, never follows symlinks, and always keeps the newest runs of each kind.
- The optional local admin page (`scripts/admin-ui.mjs`) binds to `127.0.0.1` only, needs a one-time link plus a terminal PIN (three wrong tries burn it), and can replace but never read back the SimpleMDM key.
- To keep people's names away from the AI client, set `MCP_HIDE_USERNAMES=1` and a fixed `MCP_HIDE_USERNAMES_KEY`: usernames in every result become stable codes, and names the server has seen are replaced everywhere in the text. Guard the key like the admin token (anyone with it can test guessed names against the codes), and turn codes back into names only on your own computer with `scripts/reveal-usernames.mjs`. It is a filter on results, not a guarantee: see the limits in [`docs/hide-usernames.md`](docs/hide-usernames.md).
- Keep dependencies patched: CI runs `npm audit --omit=dev --audit-level=high`, and the example deploy workflow pins every action to a commit SHA.
- Tool results include text written by other people (device and user names, log entries, report text), which can try to steer the model. The confirm token goes back to the same model, so it is not proof that a person approved; keep `MCP_HTTP_ALLOW_WRITES` off for shared use and keep your client's approval prompt on for write tools. See [`docs/write-safety.md`](docs/write-safety.md#what-the-gate-does-not-stop).
- All remote callers share one SimpleMDM key, so a token holder can read everything that key can. Use a read-only key.
- Admin endpoints and valid `/dl/` requests are not rate limited (only `/mcp` is); wrong tokens on them are throttled like wrong tokens on `/mcp`. The admin token must be 32 or more random characters (setup generates 64 hex).
- Pass secrets to Fly over stdin (`fly secrets import`, as the setup scripts do), not on a command line, so they stay out of shell history and `ps`. See [`docs/fly-deploy.md`](docs/fly-deploy.md) for the steps, including what to do if a token leaks.
- Tokens do not expire. Rotate them when someone leaves, or periodically.
- Never commit tokens, `reports/`, or `.env`. See [`docs/fly-deploy.md`](docs/fly-deploy.md).
