# Connect to a hosted simplemdm-mcp server

For someone who has been given access to a simplemdm-mcp server running on Fly.io.
You do **not** need Fly.io, Docker, or a SimpleMDM key. You only need two things from
the server owner:

| You need | Looks like |
|---|---|
| **URL** | `https://<app>.fly.dev/mcp` |
| **Token** | a 64-character string |

> **Treat the token like a password.** It lets you read live fleet data (device names,
> serials, users). Don't paste it into chats, tickets, or git. The owner should send
> it through a password manager or another secure channel.

## For the owner: giving someone access

1. Send the URL and the current token securely (not by plain email or chat).
2. Several people can be connected at the same time, each in their own session. Best
   practice is one token per person (see "Per person tokens" in
   [fly-deploy.md](./fly-deploy.md)) so each can be revoked separately.
3. To revoke everyone, rotate the token (see "Operations" in
   [fly-deploy.md](./fly-deploy.md)). If you use a single shared token, rotating it
   disconnects everybody and you hand out the new one. To revoke one person, delete them on the admin page (or `DELETE /admin/accounts/<name>`); their open sessions end at once. To revoke the shared token, `fly secrets unset -a <app> MCP_HTTP_TOKEN`.

## 1. Check you can reach it

```bash
curl https://<app>.fly.dev/healthz        # -> ok
```

The first request after a quiet period can take several seconds while the server wakes.

Then check your token works:

```bash
curl -s -X POST https://<app>.fly.dev/mcp \
  -H "authorization: Bearer <TOKEN>" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}'
```

You should see `"serverInfo":{"name":"simplemdm-mcp"...}`. A `401 unauthorized` means
the token is wrong (repeated wrong attempts from one address get `429`).

The commands above work as-is on **macOS and Linux** (bash/zsh). On **Windows**, use
PowerShell (not `cmd.exe`):

```powershell
$URL = "https://<app>.fly.dev"
$TOKEN = "<TOKEN>"

Invoke-RestMethod "$URL/healthz"                      # -> ok

$body = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}'
(Invoke-WebRequest -Method Post -Uri "$URL/mcp" `
  -Headers @{ Authorization = "Bearer $TOKEN"; Accept = "application/json, text/event-stream" } `
  -ContentType "application/json" -Body $body).Content
```

A `401` shows up in PowerShell as a thrown error ("The remote server returned an error:
(401) Unauthorized"), which also means the token is wrong.

## 2. Add it to your client

### Claude Code

```bash
claude mcp add --transport http simplemdm-fly https://<app>.fly.dev/mcp \
  --header "Authorization: Bearer <TOKEN>"
```

- **Windows:** put the whole command on **one line** (the `\` line break above is bash
  only), in PowerShell or `cmd.exe`:
  `claude mcp add --transport http simplemdm-fly https://<app>.fly.dev/mcp --header "Authorization: Bearer <TOKEN>"`
- **Linux:** same command as macOS.
- Add `--scope user` to make it available in every project (default is the current folder only).
- Start a **new** Claude Code session, run `/mcp`, and check `simplemdm-fly` shows as connected.
- The token is stored in `~/.claude.json` (or the project's `.claude.json`). Don't commit or share that file.

### Claude Desktop

**Recommended: add it as a custom connector (no config file, no Node.js).**
Claude Desktop supports a static bearer token through the connector's "API key" sign-in method.
A step by step version with a troubleshooting table: [`fly-connect-desktop.md`](fly-connect-desktop.md).

1. Go to **Customize > Connectors**.
2. Click **+ Add** > **Add custom connector**.
3. Enter the URL `https://<app>.fly.dev/mcp` and click **Continue**. Check the name Claude fills in.
4. Under **Sign-in method** choose **API key**. Paste your `<TOKEN>`, and set **Send as** to
   **Authorization: Bearer** (it adds the word `Bearer` for you, so paste only the token).
5. Click **Add**.
6. In a chat, use the **+** button (lower left) > **Connectors** and toggle the connector on, then
   ask "How many devices are enrolled in SimpleMDM?"

Things to know:

- Remote connectors are brokered by Anthropic's cloud, so the server must be reachable from
  the public internet over HTTPS on port 443. The Fly URL satisfies both. Your questions and
  the tool results pass through Anthropic as in any chat.
- Plans: custom connectors are available on Free (limited to one custom connector), Pro, Max,
  Ultra, Team and Enterprise. On Team/Enterprise an Owner adds the connector under
  *Organization settings > Connectors* (Add > Custom > Web); members then open **Customize >
  Connectors** and click **Connect**. Everyone shares that one token, so they all appear in the
  server logs as one name. Prefer one connector per person when you need to tell people apart.
- Menu names can change between releases; if you don't see them, search Anthropic's
  "custom connectors" help article.

**Fallback: the `mcp-remote` bridge** (older Claude Desktop versions, or if you prefer a
local config). Requires Node.js (https://nodejs.org). Keep the token in an environment
variable, because spaces inside `args` are mangled when Claude Desktop on Windows launches
`npx`:

```json
{
  "mcpServers": {
    "simplemdm-fly": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote@<version you reviewed>",
        "https://<app>.fly.dev/mcp",
        "--header", "Authorization:${AUTH_HEADER}"
      ],
      "env": { "AUTH_HEADER": "Bearer <TOKEN>" }
    }
  }
}
```

Note there is no space after `Authorization:` in the arg; the space lives inside the env value.

| OS | Config file |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |
| Linux | No official Claude Desktop build. Use Claude Code, Codex, or another client. |

Open it from the app with **Settings > Developer > Edit Config**, then fully quit and
restart Claude Desktop. If `npx` fails to start on Windows, wrap it:
`"command": "cmd", "args": ["/c", "npx", "-y", "mcp-remote", ...]`.

### Codex (CLI, IDE extension, desktop app)

Codex reads the token from an **environment variable**, so it is never written to its
config file. The CLI, IDE extension and desktop app share `~/.codex/config.toml`.

1. Set the variable where Codex is launched.

   macOS / Linux (add to `~/.zshrc` or `~/.bashrc` to keep it):

   ```bash
   export SIMPLEMDM_FLY_TOKEN="<TOKEN>"
   ```

   `export` in a shell profile and `setx` keep the token in plain text. On macOS you can keep it in the keychain instead (`security add-generic-password -s simplemdm-fly -a $USER -w`, then `export SIMPLEMDM_FLY_TOKEN="$(security find-generic-password -s simplemdm-fly -w)"`). `claude mcp add ... --header` stores the token in `~/.claude.json` and, if typed, in your shell history: paste it from your password manager and start the command with a space.

   Windows (PowerShell; the second line makes it permanent for *new* terminals):

   ```powershell
   $env:SIMPLEMDM_FLY_TOKEN = "<TOKEN>"
   setx SIMPLEMDM_FLY_TOKEN "<TOKEN>"
   ```

2. Add the server:

   ```bash
   codex mcp add simplemdm-fly --url https://<app>.fly.dev/mcp --bearer-token-env-var SIMPLEMDM_FLY_TOKEN
   ```

   This writes the following to `~/.codex/config.toml` (you can also paste it by hand):

   ```toml
   [mcp_servers.simplemdm-fly]
   url = "https://<app>.fly.dev/mcp"
   bearer_token_env_var = "SIMPLEMDM_FLY_TOKEN"
   ```

3. Check it: `codex mcp list` should show `simplemdm-fly` with auth "Bearer token". Inside
   Codex, type `/mcp` to see its tools, then ask "How many devices are enrolled in SimpleMDM?"

If you start the Codex desktop app from the Dock or Start menu, it may not see variables set in
a shell profile. Launch it from a terminal that has the variable, or set it system-wide.
To remove: `codex mcp remove simplemdm-fly`.

### Any other client that supports remote (Streamable HTTP) MCP

Use these settings:

- **Transport:** Streamable HTTP
- **URL:** `https://<app>.fly.dev/mcp`
- **Header:** `Authorization: Bearer <TOKEN>`

Check your client's docs for where those go. Clients that only support stdio need the
`mcp-remote` bridge shown above.

### Test with MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

Pick Streamable HTTP, enter the URL, add the `Authorization` header, connect, then
**List Tools**.

## 3. Try it

Ask your assistant something that calls SimpleMDM, for example:

- "How many devices are enrolled in SimpleMDM?"
- "Which Macs haven't checked in for 90 days?"

If it answers with real numbers, you're connected.

## Getting report files

The report tools (`run_fleet_audit`, `run_inventory_report`, `run_device_logs_audit`,
`run_report_diff`, `run_config_backup`, `generate_report`) work from every client above. Each one
returns a summary and the start of the report in the chat. To get the whole file:

- **Ask the assistant to read it:** "read the full report" makes it call `read_report_file` and page
  through the file. This works in Claude Code, Claude Desktop, Codex and any other client.
- **Or open a link:** the result includes `download_links`. Open one in a browser to save the file
  (Word, PDF, CSV and so on). Links work for 15 minutes and only for that file.
- **Or ask for the list:** "list the report files" calls `list_report_files`.

If a link says it is invalid or expired, ask the assistant to list the files again for fresh links.

## If you see `user-…` instead of names

If the server owner turned on hiding usernames, people's names reach the assistant as codes such as `user-7f3a09bc`. The same person always has the same code, so the assistant can still count and compare ("`user-7f3a09bc` has three Macs"), and a code you type back is turned into the real name before a tool runs. Reports you download from the server keep the real names. To turn codes in text the assistant wrote back into names, ask the owner, or use `scripts/reveal-usernames.mjs` (see [`hide-usernames.md`](hide-usernames.md)).

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `401 unauthorized` | Wrong, mistyped, or rotated token. Ask the owner for the current one. |
| `429 too many open sessions for this token` | One token may hold 8 open sessions; each client window or reconnect is one. Close unused clients and wait up to about 35 minutes for stale ones to expire, or ask the owner to re-create your account. A shared token counts as one person for this limit. |
| Connection times out the first time | Server was asleep. Retry after ~10 seconds. |
| `/mcp` shows failed | Check URL ends in `/mcp` and the header is exactly `Authorization: Bearer <TOKEN>` (one space, no quotes inside the value). |
| `404 unknown or expired session` / tools stop working after a while | Your session timed out (30 idle minutes) or the server restarted. Start a new client session. |
| `503 too many active sessions` | The server is at its 25-session limit. Try again shortly or tell the owner. |
| Tool calls return SimpleMDM errors | Server-side API key problem. Tell the owner; you can't fix it from your side. |
| `429 too many requests` | You hit the per-token rate limit (default 120/minute) or too many wrong-token attempts came from your address. Wait for the `Retry-After` seconds. |
| Write tools (wipe, lock, etc.) are missing or refused | By design: remote callers are read-only unless the owner enabled `MCP_HTTP_ALLOW_WRITES`, and the server's SimpleMDM key is normally read-only too. `show_secrets` is always refused remotely. |

## Stop using it

```bash
claude mcp remove simplemdm-fly
```

For other clients, delete the server entry from their config. Tell the owner if you no
longer need access so they can rotate the token.
