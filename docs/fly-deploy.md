# Deploy simplemdm-mcp on Fly.io

Run the MCP server as a remote HTTP service on Fly.io so MCP clients can connect
over the internet with a bearer token. For the person *connecting*, see
[fly-connect.md](./fly-connect.md).

> **Security first.** The server holds your SimpleMDM API key and returns live fleet
> data (device names, serials, users). Anyone with the bearer token can read it.
> Keep the SimpleMDM key read-only, use a long random token, and share the token
> only with people who may see that data.

## Choose your setup path

| Path | Best for | You need |
|---|---|---|
| **A. One command** (recommended) | Anyone with a terminal | A Fly account, your read-only SimpleMDM key, bash or PowerShell |
| **B. Manual, step by step** | Learning each step, or custom setups | The same, plus patience: steps 1-8 below |
| **C. Online (browser + GitHub Actions)** | Repeat deploys from GitHub after the app exists | A GitHub fork, a Fly deploy token; first setup still needs A or B |

### A. One command

macOS / Linux (bash):

```bash
git clone https://github.com/hov172/SimpleMDM-MCP.git && cd SimpleMDM-MCP
scripts/fly-setup.sh --app <your-unique-app-name>
```

Windows (PowerShell; if scripts are blocked run `Set-ExecutionPolicy -Scope Process Bypass` first):

```powershell
git clone https://github.com/hov172/SimpleMDM-MCP.git; cd SimpleMDM-MCP
.\scripts\fly-setup.ps1 -App <your-unique-app-name>
```

It asks for your SimpleMDM API key with the input hidden. Typing the key into the command
(`SIMPLEMDM_API_KEY=... scripts/fly-setup.sh`) also works but leaves it in your shell history.
Options: `--org <slug>` (default `personal`; see `fly orgs list`), `--region <code>` (default
`iad`; see `fly platform regions`), `--yes` to skip the confirmation.

What it does, in order: checks `flyctl` (tells you how to install it if missing) and your Fly
login (opens the browser login if needed), validates the SimpleMDM key against the SimpleMDM
API, creates the app, generates a 64-character bearer token, stores the key and token as Fly
secrets through stdin (they never appear on a command line), deploys, then checks `/healthz`,
that `/mcp` refuses a request without a token, and that your token works. The token is saved to
`reports/fly-<app>-token.txt` (gitignored, owner-only). **The script never prints the token or
your key.** Copy the token into a password manager.

It finishes by printing the connect commands for Claude Code, Codex and Claude Desktop.
Fly may ask you to add a card before the first deploy, or when the starter credit runs out;
that is done in the browser at `https://fly.io/dashboard/<org>/billing`.

After it finishes:

1. **Connect your clients:** see "Connect your clients" below.
2. **Give each person their own token:** the setup script also created `MCP_ADMIN_TOKEN` (saved to
   `reports/fly-<app>-admin-token.txt`). Run the admin page with it, add people on the People card, then
   `fly secrets unset -a <app> MCP_HTTP_TOKEN` to retire the shared token (see Server-side accounts below).
3. **Add a spend alert** (whole dollars, minimum $1): `fly billing alert set 5 -o <org>`.

### B. Manual, step by step

The numbered steps below are the same setup, one command at a time.

### C. Online (browser + GitHub Actions)

Fly's documentation (as of this writing) describes the CLI and a GitHub Actions workflow; it
does not describe launching an app, entering secrets, or reading logs from the web dashboard
alone, so this guide does not invent those steps. What is genuinely browser-only:

| Task | Where |
|---|---|
| Create a Fly account | https://fly.io/app/sign-up |
| Add a card, see usage and invoices | `https://fly.io/dashboard/<org>/billing` |
| See the app, its machines and monitoring | `https://fly.io/apps/<app>/monitoring` |
| Store the deploy token and app name | Your fork on github.com: Settings > Secrets and variables > Actions |
| Run a deploy | Your fork: Actions tab > Deploy to Fly.io > Run workflow |

What still needs a terminal (once): creating the app and its secrets (path A, or steps 5-7 of
path B) and minting a deploy token with `fly tokens create deploy -a <app>`. If you prefer a
browser-based terminal, GitHub Codespaces on your fork can run path A (untested here).

To deploy from GitHub after the app exists:

1. Mint a token limited to the app: `fly tokens create deploy -a <your-app>`.
2. In your fork: Settings > Secrets and variables > Actions. Add the secret `FLY_API_TOKEN`
   (the token) and the variable `FLY_APP` (your app name).
3. Copy `examples/fly-deploy.workflow.yml` to `.github/workflows/fly-deploy.yml`, commit it.
4. Actions tab > **Deploy to Fly.io** > **Run workflow**. The workflow only runs on demand until
   you uncomment its `push` trigger.

If the Fly dashboard offers its own launch or secrets screens when you read this, the values
it needs are the same: an app name unique across Fly, internal port **8080**, and the secrets
`SIMPLEMDM_API_KEY` and `MCP_HTTP_TOKEN` (at least 32 characters), plus the `[env]` block from
`fly.toml`.

## How it works

- `MCP_TRANSPORT=http` makes the server listen on `PORT` (default 8080) instead of stdio.
- `POST /mcp` speaks MCP over Streamable HTTP and requires `Authorization: Bearer <MCP_HTTP_TOKEN>`.
- `GET /healthz` returns `ok` with no auth (used by Fly health checks).
- **Tokens:** set `MCP_HTTP_TOKEN` (one shared token) and/or `MCP_HTTP_TOKENS`
  (`name:token,name:token`, one per person). Every token must be at least 32 characters
  or the server refuses to start. Names are letters, digits, `-` and `_` (max 32); `default` is reserved for the shared token.
- **Server-side accounts:** the server keeps the people list on the volume as token hashes (`reports/.accounts.json`, override with `MCP_ACCOUNTS_FILE`; if it sits inside `reports/`, the report tools hide it under whatever name you give it). `MCP_HTTP_TOKENS` is copied in once, and only when you ask: on a start with no account file, set `MCP_ADOPT_TOKENS=1` (then unset it and `MCP_HTTP_TOKENS`). Without that flag the server refuses to start in that state, because a replaced volume looks the same as a first start and would bring back anyone revoked since. Once the file exists, `MCP_HTTP_TOKENS` is ignored: editing it later, including `fly-users.sh add/remove/apply`, neither adds nor revokes anyone. To manage people after that first start, set `MCP_ADMIN_TOKEN` and use the admin page or `/admin/accounts`. See "Server-side accounts" below.
- **Many people at once.** Each client gets its own independent MCP session (up to 25 in total, 8 per token, so one token cannot fill every slot).
  A session belongs to the token that opened it, and idle sessions expire after about 30 idle minutes (checked every 5 minutes).
  Logs show the token *name*, the client address and User-Agent when a session opens (never the token).
- Request bodies over 4 MiB get `413`; invalid JSON gets `400`. Every response carries
  `Strict-Transport-Security` and `X-Content-Type-Options: nosniff`.

## Built-in protections in HTTP mode

- Remote callers are **refused `show_secrets`** (FileVault keys, firmware/recovery-lock
  passwords, Activation Lock bypass codes, admin passwords), even if your SimpleMDM key
  could return them. Also make sure the SimpleMDM key lacks the *Device Secrets* permission.
- The report tools (`run_fleet_audit`, `run_device_logs_audit`, `run_inventory_report`,
  `run_report_diff`, `run_config_backup`, `generate_report`) are available to remote callers, but
  confined to the `reports/` folder (a remote caller cannot name any other path). They write to a
  Fly volume and hand the files back through `read_report_file` or short-lived signed links, see
  [Reports and files](#reports-and-files). Hide any of them for everyone with
  `SIMPLEMDM_TOOL_DENYLIST` (in `fly.toml` or on the admin page).
- Remote callers are **read-only by default**: write tools are hidden from `tools/list` and
  refused, unless you set `MCP_HTTP_ALLOW_WRITES=true` (see the configuration reference).
- Per-token rate limit (default 120 requests/minute) and a wrong-token throttle (default 10
  wrong attempts/minute per address, plus a global budget of 10 times that); both answer
  `429` with `Retry-After`, and a valid token is never throttled by other people's failures.
  `fly.toml` also caps concurrent requests per machine (soft 20, hard 25).
- Every tool call is logged as `[http] tool call: <tool> by "<token name>"` (no arguments,
  no tokens). View with `fly logs -a <your-app>`. That is a short live buffer, not an archive: ship logs to your own sink if you must keep them.
  The write audit log (`audit-YYYYMMDD.jsonl` under `audit_log/` on the volume, with the `caller` for remote calls) is never pruned automatically; to prune, list first with `fly ssh console -a <your-app> -C "find /app/reports/audit_log -name 'audit-*.jsonl' -mtime +365 -print"` and add `-delete` once the list is right.

## Prerequisites

- A Fly.io account (`fly auth signup` or https://fly.io/app/sign-up). Fly may ask for a
  card or credit before the first deploy.
- Your SimpleMDM API key (read-only recommended: every SimpleMDM write tool then answers `403`, by design the second lock; reads work for the permission domains the key covers, listed in [`tools.md`](tools.md). Leave Device Secrets off).
- This repo checked out locally.

## 1. Install flyctl

**macOS / Linux:**

```bash
brew install flyctl          # macOS; on Linux see https://fly.io/docs/flyctl/install/ (download and read the installer before running it)
export PATH="$HOME/.fly/bin:$PATH"   # only if you used the install script rather than brew; add to ~/.zshrc or ~/.bashrc to keep it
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

  [http_service.concurrency]    # per-machine request cap, not a rate limit
    type = "requests"
    soft_limit = 20
    hard_limit = 25
  # ...plus a /healthz [[http_service.checks]] block and a shared-cpu-1x / 1gb [[vm]]
```

The snippet is abbreviated; keep the rest of the shipped file as is.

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
read -rs -p "SimpleMDM API key: " KEY; echo     # typed, not echoed, never in shell history
TOKEN=$(openssl rand -hex 32)                    # 64 chars
# Secrets go to Fly over stdin, so they never appear on a command line (ps) or in history.
printf 'SIMPLEMDM_API_KEY="%s"\nMCP_HTTP_TOKEN="%s"\n' "$KEY" "$TOKEN" | fly secrets import --stage -a <your-app>
unset KEY
echo "$TOKEN"                                    # save this in a password manager NOW, then close the terminal
```

**Windows (PowerShell):**

```powershell
# 32 random bytes -> 64 hex chars (cryptographically secure)
$b = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
$TOKEN = ($b | ForEach-Object { $_.ToString('x2') }) -join ''
$Key = Read-Host "SimpleMDM API key" -AsSecureString
$KeyPlain = [Net.NetworkCredential]::new("", $Key).Password
"SIMPLEMDM_API_KEY=`"$KeyPlain`"`nMCP_HTTP_TOKEN=`"$TOKEN`"" | fly secrets import --stage -a <your-app>
Remove-Variable KeyPlain
$TOKEN                                  # save this in a password manager NOW, then close the terminal
```

On Linux and macOS, `openssl rand -hex 32` (shown above) is all you need.

**Per person tokens (recommended for more than one user).** Give everyone their own
token so you can revoke one person without disturbing the rest. Set `MCP_ADMIN_TOKEN`
(below) and create people on the admin page or with `POST /admin/accounts`: each token is
generated for you and shown once. `MCP_HTTP_TOKENS` (`name:token,name:token`) only seeds the
list on the very first start, and only with `MCP_ADOPT_TOKENS=1` set; after that the server's own list is the source of truth, so
changing the secret, or running `scripts/fly-users.sh add/remove/apply`, does not add or
revoke anyone. Revoke with the admin page or `DELETE /admin/accounts/<name>`.

**Only before the server has ever started: `scripts/fly-users.sh`.** Once the server has started on 0.39.0 or later, `add`, `remove` and `apply` refuse to run (they would report success while the server ignores the change); set `FLY_USERS_LEGACY=1` to override that for a first deploy only, and also set `MCP_ADOPT_TOKENS=1` (`fly secrets set -a <app> MCP_ADOPT_TOKENS=1`) before that first start, or the server will refuse to start with `MCP_HTTP_TOKENS` set and no account file. It keeps the name/token list in a local, gitignored
file (`reports/fly-users.txt`) and pushes it to Fly for you (bash; on Windows use
`scripts/fly-users.ps1` with the same commands, or WSL / Git Bash). A fifth command, `apply`,
pushes the registry to Fly again:

```bash
export FLY_APP=<your-app> FLY_USERS_LEGACY=1   # first deploy only; afterwards use the admin page
scripts/fly-users.sh add alice      # creates the token, applies it, prints their connect command
scripts/fly-users.sh list           # names only
scripts/fly-users.sh show alice     # reprint alice's URL, token and command
scripts/fly-users.sh remove alice   # revoke
```

**Prefer a browser? `scripts/admin-ui.mjs`.** A small page that runs on your own computer
(never on Fly) and manages the same registry file, so it and `fly-users.sh` can be mixed freely:

```bash
FLY_APP=<your-app> node scripts/admin-ui.mjs      # opens the page; add --no-open to just print the URL
```

![The admin page, with a demo server](images/admin-02-overview.png)

*Demo data: the people (alice, bob, carol, dave) are made up. See the [README](../README.md#start-the-admin-page) for more screenshots.*

**On Fly, start the page with `FLY_APP` and `MCP_ADMIN_TOKEN` together, and leave `MCP_SERVER_URL` out.** With both set, the people list comes from the server and everything else (the tool lists, limits, storage and logs, and whether the SimpleMDM key is set) goes through `fly`. The top bar also shows the server's version, read from the server with `MCP_ADMIN_TOKEN`.

```bash
read -rs MCP_ADMIN_TOKEN && export MCP_ADMIN_TOKEN
FLY_APP=<your-app> node scripts/admin-ui.mjs
```

`MCP_SERVER_URL` is for servers that are not on Fly. Used against a Fly app, the page can reach only the server itself, and Fly does not run the saved-credential store (`MCP_CREDENTIAL_STORE`), so the key card show "Unknown" and the Fly-only cards are hidden.

**Not on Fly? Use the server's address instead.** For a Docker container or any host that runs the server in HTTP mode
with `MCP_ADMIN_TOKEN` set (and the people list on a mounted volume), start the page with the address:

```bash
read -rs MCP_ADMIN_TOKEN && export MCP_ADMIN_TOKEN
MCP_SERVER_URL=http://127.0.0.1:8080 node scripts/admin-ui.mjs   # a container published on this computer
MCP_SERVER_URL=https://mcp.example.edu node scripts/admin-ui.mjs # a server behind your own TLS
```

The address must be `https://`, or `http://` only for `localhost`/`127.0.0.1`, because the admin token is sent with every
request; it must be just scheme, host and port. This mode manages **people** (add, reset, revoke, export, import) and, with `MCP_CREDENTIAL_STORE=1`, the saved SimpleMDM key (see Credentials below):
the tool lists, limits, report storage, retention and logs cards need the `fly` command and are hidden. A read-only **Server settings** card shows what the server is running. Set tool lists, limits and retention
for a container with its environment variables, and restart it.

### Docker hosted on another machine

The container serves HTTP on `PORT` (default 8080, all interfaces) and does no TLS itself. Run it in HTTP mode with a volume for
`reports/`, which holds the people list (`.accounts.json`) and the audit trail, and publish the port only to the host's own
loopback when a proxy sits on the same machine:

```bash
docker run -d --name mcp --restart unless-stopped --env-file .env \
  -e MCP_TRANSPORT=http -e MCP_ADMIN_TOKEN \
  -v mcp-reports:/app/reports \
  -p 127.0.0.1:8080:8080 simplemdm-mcp:<version>
```

`MCP_ADMIN_TOKEN` is 32+ characters; keep it out of `.env` files you commit and out of shell history. **Credentials.** The container needs these, in the env file (mode 600) or as `-e` flags:

| Variable | Needed | What it is |
|---|---|---|
| `SIMPLEMDM_API_KEY` | yes | The SimpleMDM API key. |
| `MCP_TRANSPORT=http` | yes | Serve over HTTP instead of stdio. |
| `MCP_ADMIN_TOKEN` | yes, for the admin page | 32+ characters; also the key that protects saved credentials. |

To use this, start the container with `MCP_CREDENTIAL_STORE=1` (and `MCP_ADMIN_TOKEN`); it is off by default, so each deployment has one credential source. It is meant for Docker and other non-Fly servers; the server does not stop you enabling it on Fly, but there `fly secrets` is the source of truth and the page changes secrets instead. Once you save a value here, remove the old one from the container environment: the environment value is only the starting point, and a replaced or restored volume without the saved file would fall back to it.

You can also set or replace the SimpleMDM key from the admin page started with `MCP_SERVER_URL`: the server checks the value with SimpleMDM, then saves it **encrypted on the volume** (`reports/.credentials.enc`, AES-256-GCM, key derived from `MCP_ADMIN_TOKEN`) and uses it after its next restart (`docker restart mcp`). Saved values replace the env ones. They are write-only: the page and the server only ever say which are set. If you change `MCP_ADMIN_TOKEN` the file can no longer be read, the server logs that and starts with SimpleMDM is OFF (it does not fall back to older env values), and the page shows the credentials as unreadable. Save the value again from the page: the unreadable file is kept beside it as `.credentials.enc.unreadable-<time>`, not deleted. Do not remove `MCP_ADMIN_TOKEN` while credentials are saved: the file stays on the volume, and the server then keeps SimpleMDM off (and logs why) until you delete the file. `MCP_CREDENTIALS_FILE` moves the file. When you remove the key on the page, the server records that choice inside the file (the marker `SIMPLEMDM_DISABLED`), so an old value in the container environment is ignored instead of coming back. Back it up with the volume (the file is encrypted, but anyone holding both it and `MCP_ADMIN_TOKEN` can read it). Run one server per volume: a lock file and a compare-before-rename check serialise saves, and a writer stalled for over five minutes while a second server on the same volume saves could overwrite that save. If a save says "another save is in progress", try again in a moment; a crashed server can leave `.credentials.enc.lock` behind, which is cleared automatically after five minutes.

Then reach it in one of two ways:

1. **TLS proxy (people connect this way too).** Any reverse proxy that passes the `Authorization` header and the `/mcp`, `/admin/...` and
   `/healthz` paths straight through works. With Caddy, which gets a certificate on its own:

   ```
   mcp.example.edu {
       reverse_proxy 127.0.0.1:8080
   }
   ```

   Use `MCP_SERVER_URL=https://mcp.example.edu` for the admin page, and `https://mcp.example.edu/mcp` in each person's client.
2. **SSH tunnel (admin page only, nothing exposed).** Keep the port closed and forward it to your computer:

   ```bash
   ssh -N -L 8080:127.0.0.1:8080 you@docker-host
   MCP_SERVER_URL=http://127.0.0.1:8080 node scripts/admin-ui.mjs
   ```

   Plain `http://` is accepted for `localhost` only, and the tunnel keeps it encrypted.

Anyone who can reach the port can try the admin token, so restrict it with a firewall or VPN where you can. The admin page manages
people here, and the saved SimpleMDM key when the container has `MCP_CREDENTIAL_STORE=1`, and shows the server's settings read-only. Tool lists, limits, retention, storage and logs need Fly: set them as container environment variables and restart the container. Back up the
`mcp-reports` volume (it holds the people list as token hashes), or export the people from the admin page.

It listens on port 47300 by default (`ADMIN_UI_PORT` overrides; if 47300 is busy and you did not
set `ADMIN_UI_PORT`, it uses any free port and says so). Settings and registries it writes under
`reports/`: `fly-users.txt` (local-file mode only; the server's own list is `.accounts.json` on the volume), `fly-tool-lists.json`, `fly-limits.json`, `fly-retention.json`,
`fly-admin-settings.json` (the first three are used only without `MCP_ADMIN_TOKEN`; override paths with `FLY_USERS_FILE`, `FLY_TOOL_LISTS_FILE`,
`FLY_LIMITS_FILE`, `FLY_RETENTION_FILE`, `FLY_ADMIN_SETTINGS_FILE`; `FLY_BIN` sets the `fly` program). Run it from the repo root so it
finds `fly.toml` and the default `reports/` folder.

It lists people (and re-checks the list every 10 seconds while the tab is visible, so people added or removed with `fly-users.sh` appear without reloading), creates and revokes tokens, sets request limits, reveals a person's connect details (with a picker that fills in the setup steps for Claude Code, Claude Desktop (custom connector, or the older `mcp-remote` way), Codex or another client, plus Copy URL, Copy token and Copy all buttons), edits the tool
allow and deny lists, replaces the API key, manages report storage (see below), and shows the app's recent logs. While a change is applied to Fly the status pill shows what is happening, the page dims, and a second submit is ignored until it finishes. How it protects itself: it listens on `127.0.0.1` only; the URL it prints
is a one-time link plus a 6-digit PIN printed only in the terminal (the link works once and for two minutes, and three wrong PINs burn it, so someone who only saw the link or the browser command line cannot get in; the page swaps its code for a key held only
in the page's memory, so the key never appears on a command line or in the terminal); it refuses requests with an unexpected `Host` or `Origin` header; the page loads no
outside scripts and sets a strict Content-Security-Policy; secrets go to Fly over stdin; if Fly
rejects a change, nothing is saved; and it exits after 30 minutes idle by default. The **Idle timeout** card changes that (1 to 240 minutes) and saves the choice in `reports/fly-admin-settings.json`; a saved choice wins over `ADMIN_UI_IDLE_MINUTES`, which sets the starting value until you save one. Only authenticated activity keeps it alive, and the 10-second background re-check of the people list does not count, so an open tab does not keep it running. Every action (page opened, wrong PIN, create, reveal,
revoke, people list file change, tool lists, limits, automatic deletion, folder delete, file download, volume grow, key replacement) is logged to the terminal as `[admin] <timestamp> ...`
and never with a secret. The request-limits card also shows the `fly.toml` concurrency values (read-only). Anyone who opens the link first controls the page, so do not share it. Known trade-off of the local-file mode (no `MCP_ADMIN_TOKEN`): the
people list is stored in plaintext in `reports/fly-users.txt` (owner-only), because the page can
show a person's token again. With `MCP_ADMIN_TOKEN` set the list lives on the server as hashes instead (see Server-side accounts below); once you have migrated, delete the local `reports/fly-users.txt`, since it holds live tokens in plain text. It can **replace** your SimpleMDM API key (for rotation) but never reads it back: the new key is
checked against SimpleMDM, sent to Fly over stdin, and then forgotten. It is not stored, logged or
shown, and the page has no way to display the current key.

**Choosing where the people list is kept.** By default the list is `reports/fly-users.txt`. Change it
three ways, strongest first: the `--users-file /full/path.txt` option
(`--users-file=/full/path.txt` also works; `node scripts/admin-ui.mjs --users-file /Users/you/private/fly-users.txt`),
the `FLY_USERS_FILE` variable, or the **People list file** card on the page (the saved choice is
used when neither of the first two is set; if nothing is saved it is `reports/fly-users.txt`). The card has a path box, **Choose folder…**
and **Load existing file…** buttons (they open the Mac's own folder and file pickers; other systems
type the path), and **Use this path**. If a valid list already exists at the path it is used as it is
and never overwritten (nothing is sent to Fly); otherwise the current list is copied there with
owner-only permissions. The old file is left in place, and the choice is remembered in
`reports/fly-admin-settings.json`. The path must be a full path ending in `.txt`, and the page
refuses a location inside a git repository that git would track, so tokens cannot be committed by
accident. It also refuses symbolic links and any location git cannot be asked about, and creates new
folders owner-only. Do not put the file in a folder that syncs to the cloud (iCloud Drive, Dropbox,
OneDrive and similar): it holds live tokens in plain text, and the page cannot detect synced folders. `scripts/fly-users.sh` and `.ps1` do not read the saved choice, so set `FLY_USERS_FILE` for
them if you use both.

**Server-side accounts (no local list).** Set a secret `MCP_ADMIN_TOKEN` (32+ random characters). Generate and store it without it touching the command line: `umask 077; openssl rand -hex 32 > reports/fly-<app>-admin-token.txt; printf 'MCP_ADMIN_TOKEN="%s"\n' "$(cat reports/fly-<app>-admin-token.txt)" | fly secrets import -a <app>` (`fly-setup` does this for you), then move the value into a password manager. The server then keeps the people list itself, on the volume, as hashes, so any admin computer sees the same list:

```bash
curl -s -H "Authorization: Bearer $ADMIN" https://<app>.fly.dev/admin/accounts                         # list names
curl -s -X POST -H "Authorization: Bearer $ADMIN" -H 'content-type: application/json' \
     -d '{"name":"alice"}' https://<app>.fly.dev/admin/accounts                                          # returns the token once
curl -s -X DELETE -H "Authorization: Bearer $ADMIN" https://<app>.fly.dev/admin/accounts/alice          # revoke and end sessions
curl -s -X POST -H "Authorization: Bearer $ADMIN" https://<app>.fly.dev/admin/accounts/alice/reset    # new token, shown once; the old one stops at once
```

**The admin page uses these endpoints when `MCP_ADMIN_TOKEN` is set in the shell that starts it** (paste it with `read -rs MCP_ADMIN_TOKEN && export MCP_ADMIN_TOKEN`, so it stays out of shell history, then `FLY_APP=<app> node scripts/admin-ui.mjs`). The people card then lists, adds and revokes through the server: no local file, no Fly restart, and the same list on every admin computer. A token is shown once, when created; **Reset token** revokes the person and creates a new one. The "People list file" card is hidden. Without `MCP_ADMIN_TOKEN` the page behaves as before.

**Every setting follows the server.** With `MCP_ADMIN_TOKEN` set, the page no longer keeps its own copy of the tool allow and deny lists, request limits or automatic deletion. It reads what the running server is using now (`GET /admin/settings`, admin token only; it reports only those six values and never a key, token or login) and which of them a Fly secret sets. Any computer that opens the page sees the same values, and saving from one computer cannot be undone by a stale local file on another. The `reports/fly-tool-lists.json`, `fly-limits.json` and `fly-retention.json` files are neither read nor written in this mode. Saving still needs `fly` logged in to the same Fly account, and the app restarts when a setting is saved. The "Using fly.toml defaults" labels compare against the `fly.toml` in the checkout you run the page from, so keep that file current.

**Export and import.** The admin page has an **Export and import people** card (also `GET /admin/accounts/export` and `POST /admin/accounts/import`, admin token only). An export holds names, token hashes and dates, never the tokens, and is signed with a key derived from `MCP_ADMIN_TOKEN`. Import adds people who are not on the server yet, so everyone keeps their token. It never overwrites an existing person, it refuses a file that was edited or made under a different admin token (use the same `MCP_ADMIN_TOKEN` when moving to a new app), and it saves nothing if any entry is invalid. Rotating `MCP_ADMIN_TOKEN` does not affect people or their tokens, but exports made before the rotation can no longer be imported: take a fresh export right after rotating. Unsetting `MCP_ADMIN_TOKEN` revokes nobody; accounts keep working but can no longer be managed (the `/admin` endpoints answer 404). Two things to know: an old export brings back anyone revoked since it was made, so import a recent one; and treat exports like a password file, since the hashes are what the server checks logins against. Make `MCP_ADMIN_TOKEN` long and random (`openssl rand -hex 32`).

**Moving over from `MCP_HTTP_TOKENS`.** Deploy, set `MCP_ADMIN_TOKEN` and `MCP_ADOPT_TOKENS=1`, and let the app start once: it copies the named tokens into the account store (check the logs for `moved N account(s)`). Confirm people can still connect, then `fly secrets unset -a <app> MCP_ADOPT_TOKENS MCP_HTTP_TOKENS`. The copy happens only on a start with no account file, so anyone revoked later stays revoked. Names must be letters, digits, `-` and `_` (max 32), and `export` and `import` are reserved; the move stops before saving anything if a name cannot be kept. To retire the shared `MCP_HTTP_TOKEN` as well, first confirm `GET /admin/accounts` lists everyone and `MCP_ADMIN_TOKEN` is set (without accounts the app refuses to start with no token), then `fly secrets unset -a <app> MCP_HTTP_TOKEN` and delete `reports/fly-<app>-token.txt`.

**Back up the list.** It lives on the volume as `.accounts.json`. Take a snapshot after changes you care about: `fly volumes snapshots create <volume-id> -a <app>` (list volumes with `fly volumes list -a <app>`). The volume also holds the reports (including `run_config_backup` output) and `audit_log`, so a snapshot is as sensitive as those files. Restoring one brings the list back as it was, including anyone revoked since **and the old token of anyone whose token was reset since** (a leaked token that you reset becomes valid again, and its replacement stops working). Keep clients out until you have reconciled (`fly scale count 0 -a <app>` before the restore, scale back afterwards): revoke again everyone removed since the snapshot and use **Reset token** for everyone reset since. If you do not have that history, reset every person's token. `fly volumes snapshots list <volume-id> -a <app>` shows what Fly keeps automatically, and `snapshot_retention` in the `[[mounts]]` block of `fly.toml` sets how long. A snapshot is not a substitute for an export (`GET /admin/accounts/export`), which you can keep anywhere.

**If a token leaks.**

1. Revoke it: the admin page, or `DELETE /admin/accounts/<name>` (that person's open sessions end at once). For the shared `MCP_HTTP_TOKEN`, `fly secrets unset -a <app> MCP_HTTP_TOKEN` (the restart ends every session).
2. See what it did: `fly logs -a <app>` (lines with `by "<name>"`), and `get_write_audit_log` (the `caller` field) if writes were on.
3. Restart the app (`fly apps restart <app>`). That ends every signed `/dl/` link, because the link key is regenerated at each start.
4. If `MCP_ADMIN_TOKEN` leaked: rotate it first, then assume every per-person token may have been replaced. Anyone holding the old admin token could have deleted a person and created the same name again, which issues a new token under a familiar name that survives the rotation. Compare `GET /admin/accounts` (names and `created` dates) with a trusted earlier export: a recent `created` date on an old name is a replaced account. If you have no trusted record, use **Reset token** for everyone and send the new tokens through a password manager.
5. If the SimpleMDM key may be exposed: rotate it at the source, then replace the Fly secret.

A token cannot be shown again after creation; to rotate one use **Reset token** on the admin page or `POST /admin/accounts/<name>/reset`, which swaps the token in a single saved update (a lost reply is safe to retry). The server keeps at most 1,000 accounts. The shared `MCP_HTTP_TOKEN` still works beside these accounts. If the volume is ever replaced without `.accounts.json` while `MCP_HTTP_TOKENS` is still set, the server refuses to start and says so, instead of copying those names in again (which would bring back anyone you revoked since): restore the volume or import an export, and unset `MCP_HTTP_TOKENS`. It logs a warning at every start while the secret is still set. Without `MCP_ADMIN_TOKEN` the admin page refuses to add or remove people, because it could only edit `MCP_HTTP_TOKENS` and a started server ignores that; set `MCP_ADMIN_TOKEN`. `scripts/fly-users.sh` and `.ps1` edit only `MCP_HTTP_TOKENS`, so `add`, `remove` and `apply` refuse to run unless `FLY_USERS_LEGACY=1` is set (`list` and `show` still work); use the admin page instead.

**Running the page from a second computer.** With `MCP_ADMIN_TOKEN` set, skip the copy steps below: the list is on the server, so a second computer needs only `fly auth login` for the same Fly account and the admin token. Without it, the people list (`reports/fly-users.txt`) exists only on
the computer that manages it and is never committed. To use a second computer:

1. Install Node.js 22 or newer and `flyctl` (see the sections above), then run `fly auth login`
   with the same Fly account.
2. Clone this repository.
3. Copy `reports/fly-users.txt` from the first computer into the same folder, plus
   `reports/fly-tool-lists.json` and `reports/fly-limits.json` if they exist. Move them through a
   password manager or an encrypted transfer (the first file holds live tokens in plain text), then
   run `chmod 600 reports/fly-users.txt reports/fly-*.json` (not `reports/*`, which would also strip the folders' execute bit).
4. Run `FLY_APP=<app> node scripts/admin-ui.mjs`, and check the people list matches the first
   computer before you change anything.

Keep the two computers in step: a person added on one is not in the other's file. A guard protects
the worst case: if this computer's list is empty while Fly already has people, the page shows a red
banner and refuses to create or revoke anyone (otherwise the update would replace Fly's whole token
set with just the new person). The guard does not catch a list that is non-empty but out of date, so
copy the file again after changes made elsewhere.

**Hide usernames.** The **Hide usernames from Claude** card turns `MCP_HIDE_USERNAMES` on or off and makes the key. **Turn on** sets the secret (and makes a random key if none exists, shown once with a **Copy key** button); **Turn off** removes the switch and keeps the key; **Make a new key** replaces the key and changes every code, so it asks first. The **Report files** switch turns `MCP_HIDE_USERNAMES_FILES` on or off, so new reports are written with codes instead of names (it needs hiding usernames on). The key is generated on your computer, sent to Fly over stdin, and never stored, logged or readable again, so copy it into a password manager. The app restarts. By hand: `fly secrets import -a <app>` with `MCP_HIDE_USERNAMES=1` and `MCP_HIDE_USERNAMES_KEY="..."`. Details and the reveal script: [`hide-usernames.md`](hide-usernames.md).

**Tool access.** The page pre-fills the allow and deny lists from `fly.toml`. Saving stores your
lists in `reports/fly-tool-lists.json` (gitignored) and applies them to Fly as the secrets
`SIMPLEMDM_TOOL_ALLOWLIST` and `SIMPLEMDM_TOOL_DENYLIST`. Fly documents that secrets override
`[env]` values with the same name, so yours win over `fly.toml`. `fly.toml` ships with no deny
list, so every tool is available; add names to hide them. An empty deny list is stored as a
placeholder that matches no tool.
"Reset" removes your lists and the secrets, so `fly.toml` applies again. A pattern that matches no
tool is accepted; the server logs "patterns matching nothing" at startup, which shows in Recent logs.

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

## Configuration reference

Set secrets with `fly secrets set` or, to keep values out of your shell history and `ps`, pipe them into `fly secrets import` as in step 6 (both restart the app). Plain settings live in the `[env]`
block of `fly.toml` and take effect on the next `fly deploy`.

| Setting | Where | Meaning |
|---|---|---|
| `SIMPLEMDM_API_KEY` | secret | Your SimpleMDM key. Use a read-only key. |
| `MCP_HTTP_TOKEN` | secret | One shared bearer token (min 32 chars); appears in logs as `default`. |
| `MCP_ADOPT_TOKENS` | secret | `1` once, on the first start with accounts, to copy `MCP_HTTP_TOKENS` into the account store. Unset it afterwards. |
| `MCP_HTTP_TOKENS` | secret | Per-person tokens, `name:token,name:token`. Copied into the server's account store on a start with no account file when `MCP_ADOPT_TOKENS=1`; names added later are ignored. Manage people with `MCP_ADMIN_TOKEN` (see Server-side accounts). Only older setups still manage this with `scripts/fly-users.sh` or `.ps1`. |
| `MCP_ADMIN_TOKEN` | secret | Admin secret, 32+ chars. Enables the account and settings endpoints and the server-side people list. Guard it like the admin page. |
| `MCP_CREDENTIAL_STORE` | container env | `1` lets the admin page (by server address) save the SimpleMDM key on the server, encrypted. Off by default. For Docker and other non-Fly servers. |
| `MCP_CREDENTIALS_FILE` | container env | Where that encrypted file lives. Default `reports/.credentials.enc`. |
| `MCP_ACCOUNTS_FILE` | secret or `fly.toml` | Where the server keeps its people list. Default `reports/.accounts.json` on the volume. |
| `MCP_HIDE_USERNAMES` | secret | `1` hides usernames from the AI (codes like `user-7f3a09bc` instead of names). Editable on the admin page. See [`hide-usernames.md`](hide-usernames.md). |
| `MCP_HIDE_USERNAMES_KEY` | secret | The key the codes are built from. Set a fixed long random value so codes survive restarts. Write-only on the admin page: shown once when made. |
| `MCP_HIDE_USERNAMES_FILES` | secret | `1` also writes codes, not names, in the username and full-name columns of new report files (PDF and Word copies are removed). Needs `MCP_HIDE_USERNAMES`. Set it with the card's **Report files** switch. |
| `MCP_HTTP_RATE_LIMIT` | secret or `fly.toml` | Requests per minute per token, default 120, `0` = off. Over the limit gets `429` with `Retry-After`. Editable on the admin page. |
| `MCP_HTTP_AUTH_FAIL_LIMIT` | secret or `fly.toml` | Wrong bearer attempts per minute per source address before more wrong attempts get `429`, default 10, `0` = off. A global budget of 10 times that also applies, because Fly does not document whether a client can forge `Fly-Client-IP`. A correct token is never throttled by failures. |
| `MCP_HTTP_ALLOW_WRITES` | secret or `fly.toml` | Leave unset. Remote callers are read-only by default: write tools are hidden and refused. Set `true` only if you deliberately want bearer-token holders to reach the write tools (they still need `SIMPLEMDM_ALLOW_WRITES=true` and a write-capable SimpleMDM key). |
| `MCP_TRANSPORT` | `fly.toml` | Must be `http` for Fly. Already set. |
| `PORT` | `fly.toml` | Must match `internal_port` (8080). Already set. |
| `SIMPLEMDM_TOOL_ALLOWLIST` | `fly.toml` or secret | Only expose these tools (names or `*` globs). |
| `SIMPLEMDM_TOOL_DENYLIST` | `fly.toml` or secret | Hide these tools (names or `*` globs). Not set by default: all report tools are available. |
| `MCP_PUBLIC_URL` | `fly.toml` or secret | Base URL used in download links. Defaults to `https://<app>.fly.dev` (Fly sets `FLY_APP_NAME`). |
| `MCP_DOWNLOAD_TTL_SECONDS` | `fly.toml` or secret | How long a download link works: default 900 (15 minutes), allowed 60 to 3600. |
| `MCP_REPORTS_MAX_AGE_DAYS` | secret | Delete run folders older than this many days. 0 (default) = off. Set from the admin page. |
| `MCP_REPORTS_KEEP_LATEST` | secret | Always keep this many newest runs of each kind (1 to 100, default 3). Set from the admin page. |
| `MCP_REPORTS_MIN_FREE_MB` | `fly.toml` or secret | Refuse a remote report run below this much free space on the volume. Default 100. |
| `MCP_ARCHIVE_MAX_MB` | `fly.toml` or secret | Skip the `.tar.gz` archive for folders larger than this. Default 100. |
| `MCP_REPORTS_DIR` | testing | Overrides the reports folder. Leave unset; on Fly it is `/app/reports`, the volume. |

## Reports and files

The report tools write their files to `/app/reports`, which `fly.toml` mounts as a **1 GB Fly volume**
(`reports_data`, about $0.15 per GB per month; Fly needs a payment method). The volume keeps files
across restarts, so `run_report_diff` can compare an earlier run with a later one. `fly deploy`
creates it the first time. A volume belongs to one machine in one region, so this app runs a single
machine. The machine now has 1 GB of memory because a full inventory or a Word/PDF report does not fit
in 512 MB.

How a person gets a file, whichever AI client they use:

1. **In the reply.** Each report tool returns its summary and the first 15,000 characters of the
   report, plus `output_files` (name, size, time).
2. **By reading it.** `read_report_file` pages any file through the normal tool channel: text comes
   back as text, other files (docx, pdf, tar.gz) as base64. The assistant asks for the next page
   until `next_offset` is empty. This works in every client, because it is an ordinary tool.
3. **By link.** Over HTTP the tools also return `download_links`: signed URLs
   (`/dl/<file>?exp=...&sig=...`) that work in a browser with no token, for 15 minutes, for that one
   file. A folder with more than 10 files also gets one `_all-files.tar.gz` archive. Anyone who has the
   link can download that file until it expires, so treat a link like the file itself. Links stop
   working when the app restarts.

`list_report_files` shows what is on the volume and how much space is free. A remote run is refused
when less than 100 MB is free (`MCP_REPORTS_MIN_FREE_MB`), so one caller cannot fill the disk and stop
every report tool. A run must use its own subfolder,
not `reports/` itself, and the `.tar.gz` archive is skipped for folders over 100 MB
(`MCP_ARCHIVE_MAX_MB`). If you turn a report tool off, the folders it created earlier stop being
readable through `list_report_files` and `read_report_file` too.

**Managing storage from the admin page.** The **Report storage** card (button **Check storage**, which
wakes the machine if it is asleep) shows how full the volume is, lists the report folders newest first,
and lets you open a folder (**Files**) and **Download** any file up to 20 MB to your computer, delete
a folder (after a confirmation), or **Grow volume** (2 to 10 GB; a volume can grow but never shrink,
and Fly bills by size). It works through `fly ssh` and `fly volumes`: folder and file names are checked
against strict patterns and against what the machine itself listed before anything is fetched or
deleted, deleting removes one named folder at a time (never the write audit folder, `audit_log`, which is not listed), and downloads are checked against the listed
size. Downloads go from Fly to your computer through the local page; they are not logged beyond the
file name and size.

**Automatic deletion.** The **Automatic deletion** card sets "delete folders older than N days" and
"always keep the newest K of each kind" (stored as the secrets `MCP_REPORTS_MAX_AGE_DAYS` and
`MCP_REPORTS_KEEP_LATEST`; saving restarts the app). The app applies it by itself whenever it wakes
and before each new remote report run. It is off by default (0 days), only touches run folders named
`<kind>-<date>` (for example `audit-2026-12-09`), never follows symlinks, and always keeps at least
the newest run of each kind (default 3), so `run_report_diff` still has earlier runs to compare.
Folders you create or name yourself are never deleted.

**Who can see what.** Every person with a token can run these tools and read every file, including
profile contents from `run_config_backup` (which can hold Wi-Fi passwords or certificates). Tool
lists are app-wide, not per person: to keep a tool such as `run_config_backup` away from everyone, add it
to the deny list on the admin page's tool lists card (or `SIMPLEMDM_TOOL_DENYLIST` in `fly.toml`). Giving
only some people a tool would need a separate app. Remote callers can also read `audit_log/` (the write audit trail) through `read_report_file`.

## Connect your clients

Use the URL `https://<your-app>.fly.dev/mcp` and a token from `reports/fly-<app>-token.txt` (or
a per-person token). Full per-client steps, including Windows and Linux, are in
[fly-connect.md](./fly-connect.md):

| Client | Short version |
|---|---|
| **Claude Code** | `claude mcp add --scope user --transport http simplemdm-fly <URL> --header "Authorization: Bearer <TOKEN>"` |
| **Claude Desktop** | Customize > Connectors > + Add > Add custom connector; sign-in method **API key**, send as **Authorization: Bearer** |
| **Codex** | `export SIMPLEMDM_FLY_TOKEN=<TOKEN>` then `codex mcp add simplemdm-fly --url <URL> --bearer-token-env-var SIMPLEMDM_FLY_TOKEN` |
| **Anything else** | Streamable HTTP, header `Authorization: Bearer <TOKEN>`; stdio-only clients use `npx mcp-remote` |

Then ask: "How many devices are enrolled in SimpleMDM?"

## Operations

| Task | Command |
|---|---|
| Logs | `fly logs -a <your-app>` |
| Status | `fly status -a <your-app>` |
| Redeploy after code change | `fly deploy -a <your-app> --ha=false` |
| Rotate the shared bearer token | `umask 077; openssl rand -hex 32 > new-token.txt; printf 'MCP_HTTP_TOKEN="%s"\n' "$(cat new-token.txt)" | fly secrets import -a <your-app>`. Windows: generate `$TOKEN` as in step 6 and pipe `MCP_HTTP_TOKEN="$TOKEN"` into `fly secrets import`. Give everyone the new token, move it into a password manager, then delete `new-token.txt`. People with their own accounts are not affected. |
| Rotate the admin token | Generate a new value as in "Server-side accounts", import it as `MCP_ADMIN_TOKEN`, update `reports/fly-<app>-admin-token.txt` and sign in to the admin page with it. People keep working; take a fresh export, because older ones no longer import. |
| Rotate the SimpleMDM key | The admin page's key card (write-only), or `read -rs K; printf 'SIMPLEMDM_API_KEY="%s"\n' "$K" | fly secrets import -a <your-app>; unset K` |
| Hide usernames from the AI | `printf 'MCP_HIDE_USERNAMES=1\nMCP_HIDE_USERNAMES_KEY="%s"\n' "$(cat hide-key.txt)" \| fly secrets import -a <your-app>`, or the admin page's **Hide usernames from Claude** card. Turn off with `fly secrets unset -a <your-app> MCP_HIDE_USERNAMES`. See [`hide-usernames.md`](hide-usernames.md). |
| Turn hidden-username codes back into names | On your own computer: `MCP_HIDE_USERNAMES_KEY=<key> node scripts/reveal-usernames.mjs --in notes.txt` (never through Claude) |
| List secrets (names only) | `fly secrets list -a <your-app>` |
| Take it offline | `fly scale count 0 -a <your-app>` |
| Delete everything | `fly apps destroy <your-app>` |

## Troubleshooting

- **Deploy fails or app crashes at start:** run `fly logs`. `Token "default" must be at
  least 32 characters` means the `MCP_HTTP_TOKEN` secret is missing or too short.
- **Health check failing:** the server must listen on `0.0.0.0:8080`. Don't override
  `PORT` unless you also change `internal_port`.
- **401 on `/mcp`:** wrong or stale token, or the header isn't `Authorization: Bearer <token>`.
- **400 "no session; send initialize first":** the client sent a request before `initialize`. Reconnect.
- **429 "too many requests":** over the per-token rate limit or the wrong-token throttle. Wait for
  the `Retry-After` seconds; raise `MCP_HTTP_RATE_LIMIT` if real use needs more.
- **403 "session belongs to another token":** a session id was reused with a different token.
- **503 "too many active sessions":** the 25-session cap is full. Idle sessions expire after about 30
  idle minutes (checked every 5 minutes), or restart the app (`fly apps restart <your-app>`).
- **429 "too many open sessions for this token":** one token may hold 8 open sessions (each client window or reconnect is one). Close unused clients and wait up to about 35 minutes for stale ones to expire, or ask the owner to revoke and re-create your account, which closes them all. A shared `MCP_HTTP_TOKEN` counts as one person for this limit, so several people on it hit the cap quickly: give everyone their own account.
- **404 "unknown or expired session":** the session timed out or the server restarted. The
  client should reconnect (start a new session).
- **The app stops at start with "account file is missing, but MCP_HTTP_TOKENS names ...":** the server will not guess whether this is a first start or a replaced volume. First start with accounts: `fly secrets set -a <app> MCP_ADOPT_TOKENS=1`, then unset it and `MCP_HTTP_TOKENS` once people can connect. Replaced volume: restore it or import an export, and unset `MCP_HTTP_TOKENS`.
- **401 for someone added to `MCP_HTTP_TOKENS`:** after the first start the server ignores names that are not in its account store. Look in the logs for `names not in the account store are ignored`, then create them with the admin page or `POST /admin/accounts`.
- **Admin page says "The server refused MCP_ADMIN_TOKEN":** the token in your shell does not match the Fly secret.
- **Admin page says "The server has no account endpoints":** the deployed version is older than 0.39.0, or `MCP_ADMIN_TOKEN` is not set on Fly.
- **SimpleMDM 401/403 in tool results:** the API key secret is wrong or lacks scope.

Keep custom legacy people files outside reports. If an existing custom file is inside reports, move it outside, update the configured path, and rotate any tokens that could have been downloaded. The reserved default name remains supported.
