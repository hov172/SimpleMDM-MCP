# Deploy simplemdm-mcp on Fly.io

Run the MCP server as a remote HTTP service on Fly.io so MCP clients can connect
over the internet with a bearer token. For the person *connecting*, see
[fly-connect.md](./fly-connect.md).

> **Security first.** The server holds your SimpleMDM API key and returns live fleet
> data (device names, serials, users). Anyone with the bearer token can read it.
> Keep the SimpleMDM key read-only, use a long random token, and share the token
> only with people who may see that data.

## How it works

- `MCP_TRANSPORT=http` makes the server listen on `PORT` (default 8080) instead of stdio.
- `POST /mcp` speaks MCP over Streamable HTTP and requires `Authorization: Bearer <MCP_HTTP_TOKEN>`.
- `GET /healthz` returns `ok` with no auth (used by Fly health checks).
- **Tokens:** set `MCP_HTTP_TOKEN` (one shared token) and/or `MCP_HTTP_TOKENS`
  (`name:token,name:token`, one per person). Every token must be at least 32 characters
  or the server refuses to start. Names are letters, digits, `-` and `_` (max 32).
- **Many people at once.** Each client gets its own independent MCP session (up to 25).
  A session belongs to the token that opened it, and idle sessions expire after 30 minutes.
  Logs show the token *name* when a session opens (never the token).

## Built-in protections in HTTP mode

- Remote callers are **refused `show_secrets`** (FileVault keys, firmware/recovery-lock
  passwords, Activation Lock bypass codes, admin passwords), even if your SimpleMDM key
  could return them. Also make sure the SimpleMDM key lacks the *Device Secrets* permission.
- `fly.toml` sets `SIMPLEMDM_TOOL_DENYLIST` to hide the report tools that write files to the
  container's temporary disk, where remote clients cannot fetch them.
- Every tool call is logged as `[http] tool call: <tool> by "<token name>"` (no arguments,
  no tokens). View with `fly logs -a <your-app>`.

## Prerequisites

- A Fly.io account (`fly auth signup` or https://fly.io/app/sign-up). Fly may ask for a
  card or credit before the first deploy.
- Your SimpleMDM API key (read-only recommended).
- This repo checked out locally.

## 1. Install flyctl

**macOS / Linux:**

```bash
curl -L https://fly.io/install.sh | sh
export PATH="$HOME/.fly/bin:$PATH"   # add to ~/.zshrc (macOS) or ~/.bashrc (Linux) to keep it
fly version
```

**Windows (PowerShell):**

```powershell
iwr https://fly.io/install.ps1 -useb | iex
# open a NEW PowerShell window so PATH updates, then:
fly version
```

> **Which commands are for which OS?** The `fly ...` commands are identical on every
> platform. Steps 6 and 8 use shell features (`openssl`, `$(...)`, `\` line breaks,
> `curl` with a body), so each has a **Windows (PowerShell)** version beside it. Linux
> uses the same commands as macOS. Run PowerShell examples in PowerShell, not `cmd.exe`.

## 2. Log in

```bash
fly auth login
```

Approve the login in your browser. Check which orgs you can use:

```bash
fly orgs list
```

Use the **slug** column value as `<org>` below (`personal` if you have no other org).

## 3. Review `fly.toml`

The repo ships a `fly.toml`. Change `app` to a globally unique name:

```toml
app = "<your-app>"
primary_region = "iad"        # pick the region nearest you: fly platform regions

[env]
  MCP_TRANSPORT = "http"
  PORT = "8080"

[http_service]
  internal_port = 8080
  force_https = true
  auto_stop_machines = "stop"   # stops when idle, wakes on request
  auto_start_machines = true
  min_machines_running = 0
```

`min_machines_running = 0` keeps cost low; the first request after idle is slow.
Set it to `1` if you want it always warm.

## 4. Confirm `.dockerignore` protects local data

`fly deploy` uploads your build context. These lines must be present so exported
reports and audit logs never leave your machine:

```
.env
.env.*
reports
audit_export
audit_log
```

## 5. Create the app

```bash
fly apps create <your-app> --org <org>
```

## 6. Set secrets

Secrets live in Fly, never in `fly.toml` or git.

```bash
TOKEN=$(openssl rand -hex 32)          # 64 chars
echo "$TOKEN"                          # save this in a password manager NOW

fly secrets set --stage -a <your-app> \
  SIMPLEMDM_API_KEY="<your SimpleMDM key>" \
  MCP_HTTP_TOKEN="$TOKEN"
```

**Windows (PowerShell):**

```powershell
# 32 random bytes -> 64 hex chars (cryptographically secure)
$b = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
$TOKEN = ($b | ForEach-Object { $_.ToString('x2') }) -join ''
$TOKEN                                  # save this in a password manager NOW

fly secrets set --stage -a <your-app> `
  SIMPLEMDM_API_KEY="<your SimpleMDM key>" `
  MCP_HTTP_TOKEN="$TOKEN"
```

On Linux and macOS, `openssl rand -hex 32` (shown above) is all you need.

**Per person tokens (recommended for more than one user).** Give everyone their own
token so you can revoke one person without disturbing the rest:

```bash
fly secrets set -a <your-app> \
  MCP_HTTP_TOKENS="alice:$(openssl rand -hex 32),bob:$(openssl rand -hex 32)"
```

That value is hidden by Fly, so generate and record each token yourself first (for
example `openssl rand -hex 32` once per person, kept in a password manager). To revoke
one person, set the secret again without their entry.

**Easier: `scripts/fly-users.sh`.** It keeps the name/token list in a local, gitignored
file (`reports/fly-users.txt`) and pushes it to Fly for you (bash; on Windows use WSL or
Git Bash):

```bash
export FLY_APP=<your-app>
scripts/fly-users.sh add alice      # creates the token, applies it, prints their connect command
scripts/fly-users.sh list           # names only
scripts/fly-users.sh show alice     # reprint alice's URL, token and command
scripts/fly-users.sh remove alice   # revoke
```

Each change restarts the app, which ends live sessions; clients reconnect. You can use `MCP_HTTP_TOKEN` and
`MCP_HTTP_TOKENS` together; the shared one appears as the name `default`.

Optional hardening env vars (set the same way): `SIMPLEMDM_TOOL_ALLOWLIST` to expose
only chosen tools. See [tools.md](./tools.md) and [write-safety.md](./write-safety.md).

## 7. Deploy

```bash
fly deploy -a <your-app> --ha=false
```

`--ha=false` runs a single machine. Sessions live in that machine's memory, so don't scale
to several machines without sticky routing.

## 8. Verify

```bash
URL=https://<your-app>.fly.dev

curl $URL/healthz                       # -> ok
curl -i -X POST $URL/mcp                # -> 401 unauthorized

curl -s -X POST $URL/mcp \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}'
# -> data: {... "serverInfo":{"name":"simplemdm-mcp", ...}}
```

**Windows (PowerShell):**

```powershell
$URL = "https://<your-app>.fly.dev"

Invoke-RestMethod "$URL/healthz"                      # -> ok

# No token: PowerShell throws a 401 error. That is the expected result.
Invoke-WebRequest -Method Post -Uri "$URL/mcp"

$body = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}'
(Invoke-WebRequest -Method Post -Uri "$URL/mcp" `
  -Headers @{ Authorization = "Bearer $TOKEN"; Accept = "application/json, text/event-stream" } `
  -ContentType "application/json" -Body $body).Content
# -> data: {... "serverInfo":{"name":"simplemdm-mcp", ...}}
```

Then connect a real client and ask a question that calls SimpleMDM (see
[fly-connect.md](./fly-connect.md)). This confirms the API key works from Fly.

## Operations

| Task | Command |
|---|---|
| Logs | `fly logs -a <your-app>` |
| Status | `fly status -a <your-app>` |
| Redeploy after code change | `fly deploy -a <your-app> --ha=false` |
| Rotate the bearer token | macOS/Linux: `fly secrets set MCP_HTTP_TOKEN=$(openssl rand -hex 32) -a <your-app>`. Windows: generate `$TOKEN` as in step 6, then `fly secrets set MCP_HTTP_TOKEN="$TOKEN" -a <your-app>`. Then give everyone the new token. |
| Rotate the SimpleMDM key | `fly secrets set SIMPLEMDM_API_KEY=<new> -a <your-app>` |
| List secrets (names only) | `fly secrets list -a <your-app>` |
| Take it offline | `fly scale count 0 -a <your-app>` |
| Delete everything | `fly apps destroy <your-app>` |

## Troubleshooting

- **Deploy fails or app crashes at start:** run `fly logs`. `MCP_HTTP_TOKEN must be at
  least 32 characters` means the secret is missing or too short.
- **Health check failing:** the server must listen on `0.0.0.0:8080`. Don't override
  `PORT` unless you also change `internal_port`.
- **401 on `/mcp`:** wrong or stale token, or the header isn't `Authorization: Bearer <token>`.
- **400 "no active session":** the client sent a request before `initialize`. Reconnect.
- **503 "too many active sessions":** the 25-session cap is full. Idle sessions expire after 30
  minutes, or restart the app (`fly apps restart <your-app>`).
- **404 "unknown or expired session":** the session timed out or the server restarted. The
  client should reconnect (start a new session).
- **SimpleMDM 401/403 in tool results:** the API key secret is wrong or lacks scope.
