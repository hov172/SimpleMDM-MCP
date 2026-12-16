# Changelog

All notable changes to this project are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[SemVer](https://semver.org/).

## [0.45.8] - 2026-12-16

- **Fixed (hide usernames):** report files that cannot be coded by column are no longer passed through as they are. TSV files are coded by column, a list of names under a user key in JSON is coded, and `.txt`, `.log`, `.xml`, `.plist`, `.yaml`, `.mobileconfig` and JSON that does not parse have every learned name replaced by its code. Pages read with `read_report_file` follow the same rules.
- **Fixed (hide usernames):** a report run that fails or times out now has its folder coded (audit, logs, inventory, `generate_report` and dynamic reports). Before, only a successful run was coded.
- **Fixed (hide usernames):** names are saved to the private names file before any report file is rewritten, so a failed save no longer loses the real names.
- **Fixed (hide usernames):** with hiding on and `MCP_HIDE_USERNAMES_FILES` off, no signed download links or archive are handed out, because they pointed at files with real names.
- **Fixed (hide usernames):** a write tool given a username code this server did not issue is refused instead of sending the code to SimpleMDM.
- **Changed (hide usernames):** a learned name inside an error message, or in the `error`, `message`, `stderr` or `stdout` fields of a result, is replaced by its code. This changes the old rule that free text in an error was left alone.

## [0.45.7] - 2026-12-16

- **Fixed (hide usernames):** a CSV cell that spans several lines (a quoted cell with a line break) no longer shifts the coded column, so a username next to one is coded. CSV is now read record by record, and cells that are not coded are written back unchanged.
- **Fixed (hide usernames):** `read_report_file` now hides usernames across the whole file before paging, so a later page of a CSV (which has no header row) or a name cut at a page boundary is no longer shown. Offsets and sizes count the coded text. A text file over 8 MiB is refused while hiding is on; open it from the reports folder or the download link.

## [0.45.6] - 2026-12-16

- **Changed (hide usernames):** only user fields and user columns are coded now (username, login, email, full name, owner and so on; JSON keys and CSV, Markdown and HTML table columns). Device names, app and group names, log lines and other text are no longer swept for learned names. A username in free text or in an unusual column such as an SQL alias is not hidden.
- **Removed:** the startup load of device names (no longer needed).

## [0.45.5] - 2026-12-16

- **Added (hide usernames):** the server loads the fleet's device names from SimpleMDM at startup and every 6 hours, so device names stay readable in report text even on report-only runs.

## [0.45.4] - 2026-12-16

- **Changed (hide usernames):** device names are also left readable inside report text and other text, not only in device fields. A device named exactly like a known username is still coded.

## [0.45.3] - 2026-12-16

- **Changed (hide usernames):** a device's own name (`name` on a device record, `device_name`, `computer_name`, `hostname`) is no longer coded, even when it holds a person's name. Username and full-name fields on the device are still coded. Names in free text, logs and report text are still swept.

## [0.45.2] - 2026-12-16

- **Changed (coded report files):** only the username and full-name columns (and email, login and name-part columns) are coded, in CSV, Markdown and HTML tables and JSON keys. Device names, app names and other text stay as they are, so ordinary words that match an account name are no longer coded in the files.

## [0.45.1] - 2026-12-16

- **Fixed (coded report files):** `manifest.csv` no longer lists removed files, and its sizes and hashes now match the coded files. Only documents and bundles (PDF, Word, Excel, PowerPoint, zip, tar.gz, `manifest.sha256`) are removed; other files are left alone. A `config-backup-*` folder is restore data and is never rewritten or emptied.

## [0.45.0] - 2026-12-16

- **Coded report files (opt-in):** `MCP_HIDE_USERNAMES_FILES=1`, with hiding usernames on, writes codes instead of names into the text files of each new report. PDF and Word copies are removed. A private `hidden-names.txt` in the reports folder (never listed or downloaded) lets the reveal script restore names. The admin page's **Hide usernames from Claude** card has a **Report files** switch.
- **Fixed:** the hider no longer learns a code as if it were a name, so coding the same text twice changes nothing.

## [0.44.0] - 2026-12-15

- **Admin page:** the top bar shows the server's version (for example `v0.49.2`), read from the server with `MCP_ADMIN_TOKEN`. It is left out when the server does not report one, and only a value that looks like a version is shown.

## [0.43.2] - 2026-12-15

- Docs only: the README admin-page paragraph now describes the saved Idle timeout card, and the hide-usernames guide lists `user_first_name` and `user_last_name`.

## [0.43.1] - 2026-12-15

- Docs only: `docs/fly-deploy.md` now says to start the admin page with `FLY_APP` and `MCP_ADMIN_TOKEN` together on Fly, and why `MCP_SERVER_URL` leaves the key and login cards on "Unknown" there.

## [0.43.0] - 2026-12-15

- **Admin page:** an **Idle timeout** card sets how long the page waits before it closes itself (1 to 240 minutes). The choice is saved in `reports/fly-admin-settings.json` and kept for the next launch; a saved choice wins over `ADMIN_UI_IDLE_MINUTES`, which wins over the 30-minute default. Settings are now written by merging, so saving one choice (such as the people list file) no longer erases another, and the file is set owner-only even when it already exists.
- **Admin page (Windows):** the browser opens with `rundll32 url.dll,FileProtocolHandler` instead of `explorer`, which could flash a File Explorer window first.
- **Hide usernames:** more login labels are treated as user fields (`userFullName`, `userDisplayName`, `userLogin`, `loginName`, `logonName`, `accountName`, `sAMAccountName`, `userPrincipalName`, `upn`, `lastLoggedOnUser`, `lastLogonUser`, `consoleUser`, `currentUser`). First and last name fields (`firstName`, `lastName`, `givenName`, `surname`) become codes in place without being searched for elsewhere, so a name like "Will" or "May" does not turn ordinary words into codes. A `DOMAIN\login` also hides the bare login.
- Tests that call the username filter now use an empty reports folder, so they no longer pick up names from a machine's own reports.
- `.gitattributes` keeps `*.sh` files and the `Dockerfile` on LF line endings in Windows checkouts.
- Docs: new "Choosing which tools to expose" section in `docs/tools.md` for `SIMPLEMDM_TOOL_ALLOWLIST` and `SIMPLEMDM_TOOL_DENYLIST` (how matching works, that the deny list wins, how to check the result, examples and three read-only starter sets), and `docs/tool-names.md` listing all 205 tools. `test/toolNamesDoc.test.mjs` checks the list and every example against the real registry.
- Docs: screenshots of the admin page (PIN, people and connect details, SimpleMDM API key, server settings) in `docs/images/`, made from a demo server with made-up people.
- Docs: the quick start has an optional step for hiding usernames from the AI (`MCP_HIDE_USERNAMES` and a generated key).

## [0.42.0] - 2026-12-14

- **Hide usernames from the AI:** `MCP_HIDE_USERNAMES=1` turns user fields in every tool result into stable codes (`user-7f3a09bc`), replaces any name the server has learned everywhere else in the text, and turns codes in your later requests back into the real name. `MCP_HIDE_USERNAMES_KEY` keeps the codes the same across restarts. Report files on disk keep the real names; non-text files are refused by `read_report_file` while it is on. Guide: `docs/hide-usernames.md`.
- **Reveal script:** `scripts/reveal-usernames.mjs` turns codes in a text file back into names on your own computer and prints only a count. The Docker image includes it, so no Node install is needed; the setup and admin scripts stay out of the image.
- **Admin page:** a **Hide usernames from Claude** card (Fly) turns it on or off and makes the key, shown once and never readable again.
- **`no_users` option** on `run_inventory_report`: skips the per-device user accounts, so no usernames are fetched and `users.csv` is not written.

## [0.41.7] - 2026-12-13

- A `Retry-After` longer than 30 seconds is returned at once instead of being cut short and retried early.

## [0.41.6] - 2026-12-13

- The admin page no longer lists or deletes the write audit folder (`audit_log`, or the folder named by `MCP_WRITE_AUDIT_DIR` in `fly.toml`).
- A custom `MCP_ACCOUNTS_FILE` name is kept out of report listings, downloads and archives, like the default name.
- The storage listing no longer reports a machine with no report folders as unreachable.

## [0.41.5] - 2026-12-13

- Custom token registries must live outside reports. Report tools also exclude temporary copies of the default registry.
- Report archives exclude private files and nested write-audit folders at every depth.

## [0.41.4] - 2026-12-13

### Fixed

- A people file that cannot be read is no longer overwritten with the last good list: creating, resetting, revoking, adopting or importing people is refused until the file reads cleanly again.
- The admin page answers 502 when the server cannot list its people, instead of showing an empty list.
- `fly-users.sh remove` keeps the registry when rewriting it fails (only grep's "nothing left" counts as a valid empty result).

## [0.41.3] - 2026-12-13

_Documentation and help text only; no change in behaviour._

### Fixed
- `.env.example` comments no longer follow values on the same line: with `docker run --env-file` they became part of the value and the setting was silently ignored once uncommented.
- The admin page and credential store are described correctly: by server address the page also saves the key with `MCP_CREDENTIAL_STORE=1`, and the docs no longer say the store cannot be enabled on Fly. The saved-credential markers are documented.
- Docs and scripts no longer cite a version (0.42.0) this project never had: server-side accounts arrived in 0.39.0.
- Test fixtures use generic names (`ACME-DEP-*`, `com.example.*`); the example Docker config pins the current version; `fly-setup.sh --help` no longer prints stray lines; the write-tool count, the architecture table and a stale comment are corrected.
- The credential variables are in the Docker configuration table, and `MCP_HTTP_TOKENS` and `FLY_USERS_LEGACY` are documented.

### Changed
- The Report-SimpleMDM local app is linked wherever it is mentioned.

## [0.41.2] - 2026-12-13

_Documentation only; no change in behaviour._

### Changed
- The Quick Start now lists every way to set the server up (read-only, writes, MunkiReport, from source, a shared server on Docker or Fly) and explains how to start the admin page for Fly or for a Docker server by address.
- The README no longer says the admin page manages "people only" on a server that is not on Fly, and the section is headed "Admin page".

## [0.41.1] - 2026-12-13

_Documentation only; no change in behaviour._

### Changed
- `SECURITY.md`, the Docker guide and the README now describe the saved-credentials store: who can replace the key, how the file is protected, that volume backups contain it, and the one-server-per-volume limit.

## [0.41.0] - 2026-12-13

### Added
- The admin page, started with `MCP_SERVER_URL` for a server that is not on Fly, can now replace the SimpleMDM API key. The SERVER checks the new value against the addresses it is configured with, then saves it; the page never sends it anywhere else, and admin calls refuse redirects. The server stores them encrypted on the volume (`.credentials.enc`, AES-256-GCM, key derived from `MCP_ADMIN_TOKEN`), write-only, applied at its next restart, and the report tools never list or serve that file. New `PUT /admin/credentials` and `GET /admin/credentials` (names only).
- A save commits only if the saved file is unchanged since it was loaded, so a writer that paused past the lock's expiry cannot overwrite a later save, and a lock is only removed by the writer that took it. "Restart to apply" is measured from the exact file applied at startup. A key or login check needs the real shape of the answer, not just any JSON.
- "Restart to apply" follows what is on disk against what this process loaded, so a second server sharing the volume reports a stale key correctly. A held lock answers "another save is in progress" within a fraction of a second instead of stalling the server.
- Saves are serialized across processes sharing a volume (a lock file around load, change and write), so one admin's change cannot undo another's. A key is only accepted when the check gets a real JSON answer, so a proxy's sign-in or block page cannot pass. Reports started by the server never read `.env`.
- Saved credentials are an explicit opt-in: set `MCP_CREDENTIAL_STORE=1` (HTTP mode, with `MCP_ADMIN_TOKEN`). Without it there is no store, no `/admin/credentials`, and nothing is read from the volume, so a deployment has exactly one credential source (Fly uses its secrets).
- Saved credentials apply only to the HTTP server (`MCP_TRANSPORT=http`); a stdio client that shares the reports folder keeps its own key. The page words an unreadable store as a problem for the next restart, not as the running key being off.
- The Fly guard now needs a well-formed credentials answer (anything else is indeterminate and changes nothing), and accepts an older server only after `/admin/settings` confirms it. Docs: do not remove `MCP_ADMIN_TOKEN` while credentials are saved.
- An empty or remove-only recovery request for an unreadable store is refused before anything moves.
- Report child processes inherit the credentials lock. A change made through Fly now refuses, changing nothing, while a login is saved on the server (it would override Fly's), or when that cannot be checked.
- While credentials are locked, report generation no longer falls back to a key left in `.env`. A missing or unsearchable credentials folder counts as present, not empty (fail closed). The page shows an unreadable store as such.
- A saved credentials file with no usable `MCP_ADMIN_TOKEN` (missing, too short or changed) is treated the same way: nothing from the environment is revived. Recovery keeps the unreadable file in place until the replacement is renamed over it, and report tools never list, read or archive the file, its temp file or its `.unreadable-*` copies, including under a custom `MCP_CREDENTIALS_FILE` name.
- If `MCP_ADMIN_TOKEN` changes, the saved file can no longer be read. The server now starts with SimpleMDM OFF (it no longer falls back to an older value in the environment), the page and `GET /admin/credentials` report `unreadable`, and saving a new value from the page replaces the file, keeping the old one beside it as `.credentials.enc.unreadable-<time>`.
- A read-only **Server settings** card shows what the server is running: version, tools exposed, limits in force, report retention, write-safety mode, which services are configured, and any saved credentials waiting for a restart. `/admin/settings` now also returns an `effective` block (no secrets).
- Docker docs list every variable the container needs.

### Fixed
- In URL mode the page no longer loads Fly-only data after sign-in, so it shows Connected instead of a red Not connected with a Fly error.

## [0.40.0] - 2026-12-13

### Added
- The admin page can manage a server that is not on Fly (a Docker container, your own host): start it with `MCP_SERVER_URL=https://host[:port]` and `MCP_ADMIN_TOKEN` instead of `FLY_APP`. It manages people (add, reset, revoke, export, import) and hides the cards that need the `fly` command. The address must be `https://`, or `http://` for localhost only, with no path or login part.

## [0.39.0] - 2026-12-13

Brings in the platform hardening, server-side accounts and documentation audit. No tools were added or removed: the registry still has 205 tools.

### Added
- **Server-side accounts.** The server keeps its own people list on the volume (`reports/.accounts.json`, SHA-256 hashes only), so every admin computer sees the same list. Set `MCP_ADMIN_TOKEN` (32+ characters) to turn on `GET/POST /admin/accounts` and `DELETE /admin/accounts/<name>`. People in `MCP_HTTP_TOKENS` are copied in on the first start, and editing that variable afterwards changes nothing. `MCP_ACCOUNTS_FILE` moves the file.
- Export and import of the people list (`GET /admin/accounts/export`, `POST /admin/accounts/import`, and an **Export and import people** card on the admin page). Exports hold hashes only and are signed with a key derived from the admin token.
- With `MCP_ADMIN_TOKEN` set, the admin page reads the tool lists, request limits and report retention from the running server (`GET /admin/settings`), so every computer shows the same values.
- `docs/operations.md` (backups, people and tokens, rotation, leaks, updating, taking it down), `docs/architecture.md`, and a leak, admin-token and snapshot-restore procedure in `docs/fly-deploy.md`.
- The server tells clients that tool results are data, not instructions. The write audit log records `caller`, the account name of the remote person.
- `SIMPLEMDM_UPDATE_TOKEN` and `SIMPLEMDM_UPDATE_REPO` let `check_for_update` see releases of a private fork.
- **Remote HTTP mode** (`MCP_TRANSPORT=http`) — Streamable HTTP on `PORT` with bearer-token auth (`MCP_HTTP_TOKEN` shared, or `MCP_HTTP_TOKENS` per person). One independent MCP session per client (25 max, 30-minute idle expiry), each bound to the token that opened it; `/healthz` is unauthenticated. `fly.toml`, `scripts/fly-users.sh` (per-person token management) and Fly.io deploy/connect guides.
- `scripts/admin-ui.mjs` — local-only browser page (127.0.0.1, per-launch key, Host/Origin checks, strict CSP, idle exit) to create and revoke per-person tokens, edit the tool allow and deny lists (applied as Fly secrets), replace the SimpleMDM API key (write-only: validated, sent over stdin, never stored or shown) and view logs; shares the registry file with `fly-users.sh`.
- `scripts/fly-setup.sh` / `fly-setup.ps1` — one-command Fly.io setup (validates the key, creates the app, sets secrets via stdin, deploys, verifies, prints client setup); `scripts/fly-users.ps1` for Windows; `examples/fly-deploy.workflow.yml` for GitHub Actions deploys; tests run the scripts against stand-ins.
- `SIMPLEMDM_TOOL_DENYLIST` — hide tools by name or glob, applied after the allowlist.
- Tool calls from remote callers are logged by token name (never arguments or tokens).
- Dockerfile `EXPOSE 8080` and a `HEALTHCHECK` that probes `/healthz` in HTTP mode and passes immediately in the default stdio mode.

### Security
- One token can hold at most 8 of the 25 sessions, bearer tokens are compared as fixed-length digests, and every HTTP response carries `X-Content-Type-Options: nosniff`.
- A write-confirmation token can only be redeemed by the account that requested the plan, and `SIMPLEMDM_CONFIRM_TTL_SECONDS` is capped at 600.
- `destructiveHint` is set for the high and critical tiers, not only critical.
- SimpleMDM writes (POST and PATCH) are no longer repeated after a timeout, network error or 5xx, which could create a duplicate device, script job or push message. A `429` is still retried for every method, and a huge `Retry-After` is capped at 30 seconds.
- `run_fleet_audit` with `publish:true` needs `SIMPLEMDM_ALLOW_WRITES=true` (and `MCP_HTTP_ALLOW_WRITES=true` for remote callers), leaves an audit entry, and is refused if the audit log cannot be written.
- Report tools refuse the saved token files and `.accounts.json`. CSV cells that start with `=`, `+`, `-`, `@`, TAB or CR are neutralised, and report tables escape `|`, `<`, `[` and `]`. Report child processes receive only the environment they need.
- MunkiReport calls no longer follow redirects, so the SimpleMDM key header cannot be forwarded to another host. A path segment of `.` or `..` is rejected.
- The admin page writes the people file through a random, exclusively created temporary file, matches the JSON content type exactly, runs its `git` check with `core.fsmonitor` disabled, and no longer crashes if `fly` exits before reading its input.
- **Security review fixes.** Dependencies updated to clear all production advisories (MCP SDK now `^1.32.2`; `npm audit --omit=dev` is clean) and CI now fails on high-severity production advisories. All workflow actions are pinned to commit SHAs (the example deploy workflow previously used `@master`).
- **Tool allow/deny patterns are matched with a linear glob matcher instead of a regex**, so a hostile or mistyped pattern can no longer hang server startup; the admin page also caps wildcards per pattern.
- **Remote (HTTP) callers are read-only by default.** Write tools are hidden and refused unless the operator sets `MCP_HTTP_ALLOW_WRITES=true` (in addition to `SIMPLEMDM_ALLOW_WRITES`). Behaviour change for anyone who had enabled writes over HTTP.
- Admin page: choose where the people list is kept (`--users-file`, `FLY_USERS_FILE`, or the new **People list file** card with Choose folder… / Load existing file… pickers on macOS and a typed path elsewhere). Existing valid lists are adopted without being overwritten, new paths get a copy, the old file is left in place, the choice is remembered, and paths inside a git repository that git would track are refused.
- Report tools over Fly: all six report tools (`run_fleet_audit`, `run_device_logs_audit`, `run_inventory_report`, `run_report_diff`, `run_config_backup`, `generate_report`) are now available to remote callers (the default deny list is gone from `fly.toml`). Remote callers are confined to the `reports/` folder. `fly.toml` mounts a 1 GB volume at `/app/reports` and the machine has 1 GB of memory. Results now carry `output_files`, and over HTTP `download_links` (signed, 15 minutes, no token needed) plus a `_all-files.tar.gz` archive for big folders. New tools `list_report_files` and `read_report_file` page any report file through the normal tool channel, so every AI client can get the files. The container now starts as root only to make a Fly volume writable, then runs as `node`. Safeguards from the security review: a run needs its own subfolder, runs are refused below 100 MB free, archives are written atomically and skipped over 100 MB, symlinks (including dangling ones) cannot lead out of `reports/`, text pages always advance, and the folders of a tool that is turned off stop being readable.
- Admin page **Report storage** card: check the volume's usage, list report folders, open a folder and download its files (20 MB cap), delete a folder, and grow the volume. **Automatic deletion** card: delete run folders older than N days while always keeping the newest K of each kind; the app applies it whenever it wakes and before each remote report run (`MCP_REPORTS_MAX_AGE_DAYS`, `MCP_REPORTS_KEEP_LATEST`).
- Admin page people-file hardening: symbolic links are refused (a dangling link could redirect the write), the git check refuses when git fails for any reason other than "not a repository", new folders are created owner-only, and the docs and page warn against cloud-synced folders.
- Admin page guard: if this computer's people list is empty while Fly already has `MCP_HTTP_TOKENS`, the page shows a banner and refuses to create or revoke (it would otherwise replace Fly's token set with just the new person). The check runs only when the list is empty. `docs/fly-deploy.md` gains setup steps for running the page from a second computer.
- Claude Desktop connector steps corrected against Anthropic's current help page (Customize > Connectors > + Add > Add custom connector, then Continue, API key, Authorization: Bearer, Add, and toggle it on from the chat's + menu); the page and `docs/fly-connect.md` now match, with the Free-plan one-connector limit and the Team/Enterprise owner flow.
- Admin page connect panel gains a Copy URL button; the large copy button is now "Copy all (to send to someone)", and a refused clipboard shows a plain message instead of a browser error.
- Admin page connect panel has a client picker (Claude Code, Claude Desktop custom connector, Claude Desktop via `mcp-remote`, Codex, other client) that fills in the matching setup steps from the person's URL and token (the Copy buttons are described in the entry above).
- Admin page shows progress while a change is applied to Fly (status pill reads e.g. "Creating token and applying to Fly…", the page dims, and a second submit is ignored until it finishes). Covers creating and revoking people, tool lists, limits and the API key.
- Admin page re-checks the people list every 10 seconds while its tab is visible, so changes made outside the page (for example with `fly-users.sh`) show up. The background check does not count as activity, so the idle timeout still closes the page.
- Admin page asks for a 6-digit PIN printed in the terminal before it opens; three wrong PINs burn the one-time link. Closes the case where another local user reads the link from the process list.
- Admin page listens on port 47300 by default (falls back to a free port if busy; `ADMIN_UI_PORT` overrides and never falls back).
- **Request limits.** Per-token rate limit (`MCP_HTTP_RATE_LIMIT`, default 120/min) and a wrong-token throttle per source address plus a global budget (`MCP_HTTP_AUTH_FAIL_LIMIT`, default 10/min per address, 10x overall) answer `429` with `Retry-After`; a correct token is never throttled by failures, so a forged `Fly-Client-IP` can neither dodge the limit nor frame a real user. The admin page has a Request limits card to view, change and reset them, and shows the `fly.toml` concurrency cap read-only. Limits are per machine and in memory, and a blocked request still wakes a stopped machine.
- Remote endpoint also sends `Strict-Transport-Security`, and `fly.toml` caps concurrent requests per machine (`soft_limit` 20, `hard_limit` 25). Fly documents no rate-limit or IP-allowlist feature, so this bounds load but does not stop unauthenticated requests from waking a stopped machine.
- Remote endpoint: invalid JSON returns 400 (was 500), responses carry `nosniff`/`no-store`, and failed bearer attempts are logged (throttled, token never logged).
- Admin page: opens with a one-time link instead of putting the key on the browser command line; validates the users file on read; rejects non-object request bodies and malformed paths with 400; logs every admin action; only authenticated requests keep it alive; adds cross-origin isolation headers.
- Remote HTTP callers cannot request `show_secrets` (FileVault keys, firmware/recovery-lock passwords, bypass codes, admin passwords); use a local server for that.
- `.dockerignore` now excludes `reports`, `audit_export`, `audit_log` and logs so local fleet data never enters a remote build context.

### Fixed
- Found by review before release: the admin page refuses to add or remove people without `MCP_ADMIN_TOKEN` (set `FLY_USERS_LEGACY=1` only before the server has ever started), because it could only edit `MCP_HTTP_TOKENS`, which a started server ignores, and would report a revocation that never happened. **Reset token** is now one server call (`POST /admin/accounts/<name>/reset`) instead of a delete then a create, so a stopped server cannot leave a person with no account. The server keeps at most 1,000 accounts everywhere (create, adopt, import), so an export can always be imported.
- Moving `MCP_HTTP_TOKENS` into the account store is now explicit and one-time. A missing account file looks the same on a first start and on a replaced or empty volume, and a replaced one used to bring back anyone revoked since. Now a start with no account file and named tokens still set stops with instructions unless `MCP_ADOPT_TOKENS=1` is set; unset both afterwards. Names the store could not export and import again (`export`, `import`, or invalid ones) are refused before anything is saved.
- The retry queue no longer merges events: two action failures from one tool on different devices are both kept and replayed. Only `replace:true` snapshots are coalesced, and the new file is written before an older one is removed.
- Overlapping session opens from one token are counted against the per-token limit of 8 while they are still starting, so they cannot pass the check together.
- The findings retry queue now takes a lock while it replaces a snapshot, so two writers can no longer delete each other's copy and leave nothing to replay.
- A person named `default` in `MCP_HTTP_TOKENS` is refused at start: that name belongs to `MCP_HTTP_TOKEN`, and an entry under it could not be revoked from the account store.
- An account list from an older server with more than 1,000 people still loads, signs in, rotates and revokes. It cannot grow, and it exports once reduced to 1,000.
- The write audit folder, when it sits inside `reports/` (as on Fly), is hidden from `list_report_files`, `read_report_file` and downloads, so turning off `get_write_audit_log` really hides it.
- A blank or bad `SIMPLEMDM_MAX_PAGES`, `SIMPLEMDM_CACHE_TTL_MS`, `SIMPLEMDM_TIMEOUT_MS`, `SIMPLEMDM_MAX_RETRIES`, `SIMPLEMDM_FLEET_CONCURRENCY` or `PORT` falls back to its default. `SIMPLEMDM_CACHE_TTL_MS=0` really disables the cache, and per-device app lists in the cache are capped.
- A write that fails part-way clears the cached reads it may have changed. `get_stale_devices` reports `never_seen_count`, `get_user_attribution` counts a failed lookup as an error, and `get_enrollment_token_audit` no longer returns the enrollment URL.
- Report queries: `seen:<=DAY` and `>DAY` cover the whole day, and bare days are read as UTC. Report subprocesses have a 30 minute timeout and a 16 MiB output buffer.
- `fly-users.sh` and `.ps1` refuse `add`, `remove` and `apply` unless `FLY_USERS_LEGACY=1` is set, because the server ignores `MCP_HTTP_TOKENS` after its first start and `remove` could report success while the person still connected.

### Changed
- The macOS support table has every Apple silicon Mac reaching macOS 27 (Apple silicon only; Intel Macs stop at 26 or earlier), the OS-lag baseline defaults to 27, the 2016 MacBook Pro and 2018/2019 MacBook Air end at Monterey and Sonoma, and M5 (`Mac17,`) is recognised.
- Node 22 is the minimum (`engines`, README, CONTRIBUTING). CI tests Node 22, 24 and 26, runs the full suite, and no longer persists checkout credentials. The Dockerfile pins the Node base image by digest (`NODE_IMAGE`).
- `scripts/fly-setup.sh` and `.ps1` also create `MCP_ADMIN_TOKEN`, and secrets reach Fly over stdin (`fly secrets import`). The write audit trail on Fly is stored on the volume (`MCP_WRITE_AUDIT_DIR=/app/reports/audit_log`).
- Documentation audited against the code: README, SECURITY, CONTRIBUTING and the docs folder describe the limits, headers, token handling and write gate as they are.

### Documentation
- **Docs re-audit for the admin page.** `docs/fly-deploy.md` and the README now list `reports/fly-admin-settings.json` and the `FLY_ADMIN_SETTINGS_FILE` and `FLY_BIN` settings, the full order for choosing the people file, the progress display, key replacement, that the background list check does not keep the page alive, and the people-file change in the audit log.
- **Docs audit against the code.** README env table gains the missing user-facing variables (`SIMPLEMDM_CONFIRM_MODE`, `SIMPLEMDM_CONFIRM_TTL_SECONDS`, `MCP_WRITE_AUDIT_DIR`, the admin UI and Fly script variables); `docs/fly-deploy.md`, `docs/fly-connect.md` and `SECURITY.md` now cover read-only remote callers, rate limits, `429` handling, the admin UI PIN, port and files, and correct stale error text and the `fly.toml` snippet; `docs/tools.md` (MunkiReport section), `docs/write-safety.md`, `docs/recommendations.md`, `docs/aggregation-tools-roadmap.md` and `docs/claude-code-permissions.md` fix stale counts, argument names, links and allow-list claims; `CONTRIBUTING.md` corrects the CI and test-command description; `docs/fleet-audit.md`, the audit skill and a few examples fix stale details.
- **OpenCode + Ollama: verified working recipe** — `codemode: false` on the MCP server entry (OpenCode v2 otherwise hides MCP tools behind an `execute` tool, which is why local models returned empty "stop" messages), a short custom agent prompt (~3k-token turns instead of ~23k), raised provider timeouts, `small_model` for titles, `OLLAMA_KEEP_ALIVE=-1`. qwen3:14b on a 16 GB M2 calls `get_fleet_summary` and answers in ~3.5 min. `examples/opencode.json` updated accordingly.

## [0.38.0] - 2026-11-21

### Added
- **`SIMPLEMDM_TOOL_ALLOWLIST`** — comma-separated tool names or `*` globs that limit what `tools/list` advertises and `tools/call` accepts (hidden tools return `isError` "not exposed"). Unset keeps every tool. Startup logs `exposing N of M tools` plus any patterns that matched nothing. Motivation: the full 300+ tool catalog is ~24k tokens of schema; local Ollama models under OpenCode could not finish reading it inside the client's 5-minute timeout on a 16 GB M2 (measured with qwen3:4b and qwen3:14b).
- **OpenCode + Ollama client walkthrough** ([`examples/opencode.json`](examples/opencode.json), [`examples/README.md`](examples/README.md)) — `mcp.servers` local stdio config via `docker run`, 64k-context requirement, `environment`/`{env:}` syntax, measured local-model limits and the allowlist workaround.

## [0.37.0] - 2026-11-20

### Added
- **`show_secrets` on `list_devices` and `get_device`** — forwards SimpleMDM's new Devices API argument. With an API key holding the Device Secrets permission, responses include `filevault_recovery_key`, `firmware_password`, `recovery_lock_password`, `activation_lock_bypass_codes`, `admin_passwords`, `device_lock_pins`, and `device_erase_pins`. Omitted when not requested; new keys default to hiding secrets, existing keys keep current behavior.
- **Apple schema cache re-synced from `apple/device-management` (release)** — 65 declarations (was 52). New: `com.apple.configuration.app.settings` (OS 27 binary allow/deny rules under `Allowed.AllowedBinaries` / `Allowed.DeniedBinaries` matching `CDHash`, `SigningID`, `TeamID`, `PathPrefix`, `SigningState`, plus app privacy `PermissionDefaults` under `Privacy` — the Apple basis for SimpleMDM's Binary Restriction and App Privacy Permissions profiles), `accessibility.settings`, `account.settings`, `content-cache.settings`, `extensible-sso`, `network.dns-proxy`, `network.dns-settings`, `network.relay`, `network.vpn.{always-on,ikev2,ipsec,vpn-plugin}`, `webcontent-filter.plugin`. `build_custom_declaration_payload` now validates all of these. A mis-parsed duplicate profile row keyed `VPN` was dropped; `com.apple.vpn.managed` itself is unchanged.

### Fixed
- **Fleet audit counted FileVault on devices that cannot run it** — `summarize()` computed `noFileVault` over every evaluated device, while the two counts immediately beneath it, `noSip` and `noFirewall`, counted Macs only; `groupBreakdownRows()` had the same split. On a fleet of 400 Macs plus 45 iPads/iPods this reported **443 of 445 devices** with no FileVault, where the true figure is **398 of 400 Macs** — the 45 non-Macs have no FileVault to enable. The report also contradicted itself: `allDeviceRows()` rendered those same non-Macs as `fv=on`, because `evaluateDevice()` passes non-Macs as `true` so they never raise a finding, so the summary counted them as unencrypted while the per-device table showed them as protected. Both counts are now Mac-only, and the new `macMark()` renders `fv`/`sip`/`fw` as `N/A` on non-Macs rather than `on` — `on` reads as a pass on a device that was never measured. `EvaluatedDevice.hasFilevault` is removed; it existed only to feed these two counts, and keeping a raw all-platform flag beside the Mac-only `filevaultOk` is what let the definitions drift apart. Verified read-only against a live tenant: `filevault_enabled` true on 2 Macs / false on 398, `system_integrity_protection_enabled` true on 130 / false on 270, `firewall.enabled` true on 5 / false on 395 — matching the per-device columns exactly, so the defect was in aggregation only, not in how the fields are read.


## [0.36.1] - 2026-08-05

Maintenance release. No tool behavior, schema, or route changes — a tool
description correction only.

### Fixed
- **`get_munkireport_alerts` description omitted one of the 13 event types** — the description asserted "13 built-in types" but its parenthetical enumerated only twelve: `recovery_lock` ("Recovery Lock Failed") was missing, so the string contradicted its own count. Verified against the module's authoritative catalogue (`built_in_event_catalog()` in `simplemdm_controller.php`), which returns exactly 13 entries. The list is now in that catalogue's order and uses its labels: activation lock is its own entry rather than being folded into the FileVault/supervision/firewall/SIP cluster, `ADE` is `ADE-DEP`, and `device stale` is `device became stale`.

## [0.36.0] - 2026-07-29

### Added
- **Write-safety layer** — all 87 write tools now classified into four risk tiers (low/medium/high/critical; see [`src/safety/tiers.ts`](src/safety/tiers.ts)), with dry-run and confirm-token enforcement. High/critical tools return a plan on first call (no execution) when `SIMPLEMDM_ALLOW_WRITES=true` and `SIMPLEMDM_CONFIRM_MODE=on` (the default); re-call with the returned single-use token to execute. `dry_run: true` on any write tool previews without executing. Audit log: JSONL daily files under `audit_log/` (default location) with per-invocation phase/outcome/args tracking; query via `get_write_audit_log`.
- **`get_write_audit_log`** — query the write audit log; filter by timestamp, tool name, tier, phase (plan/dry_run/execute/blocked), outcome, with pagination.
- Environment variables: `SIMPLEMDM_CONFIRM_MODE` (`on` \| `off`, default `on` when writes enabled), `SIMPLEMDM_CONFIRM_TTL_SECONDS` (default `120`; malformed values fail closed with a stderr warning), `MCP_WRITE_AUDIT_DIR` (default `audit_log/`, resolved against install root).
- **Prompts**: gated 7-step write workflow (plan → dry-run → present → confirm → execute → verify → report) across 9 write-capable prompts; four new playbooks (`lost-device-response`, `emergency-patching`, `semester-refresh`, `lab-provisioning`); 14 prompts total.
- **`recommend_fixes`** — prioritized action list with machine-verified recommendations from security/compliance rules, auto-publishing high-priority findings to MunkiReport when enabled.
- **Resources** (15 total): `simplemdm://audit/recent-writes` (recent write operations audit), `simplemdm://recommendations` (fleet health recommendations from `recommend_fixes`), `simplemdm://fleet/risk` (security posture + APNs/DEP status + stale devices + recent write errors).
- **Reports**: `executive-summary` catalog report (fleet KPIs, risk signals, top prioritized recommendations via `recommend_fixes`).

### Breaking behavior
- High/critical write tools now return a confirmation plan (JSON with `write_gate: "confirmation_required"`, tier, confirm_token, expires_at, and other metadata) on the first call instead of executing immediately, **when writes are enabled and confirm mode is on**. Set `SIMPLEMDM_CONFIRM_MODE=off` to restore immediate execution for headless/scriptable deployments. With `SIMPLEMDM_ALLOW_WRITES` unset (default), nothing changes — writes still refuse to run.

### Fixed
- **Docker: audit log was silently dropped in-container** — the image now pre-creates `/app/audit_log` for the `node` user (previously `/app` was root-owned, so every audit write degraded to a stderr warning). Mount `-v "$PWD/audit_log:/app/audit_log"` to keep the trail across `--rm` container sessions.
- **Findings collapse on the MunkiReport dashboard** — the module fingerprints findings on `(source, finding_type, serial)`, so serial-less rows of one finding type collapsed into a single dashboard row (last message wins, severity lost). `recommend_fixes` adapters now publish the stable recommendation `id` as the serial key and `get_dep_token_audit` adapters use `server_name`; auto-publish also reads the unfiltered `all_recommendations` field (omitted when any source audit fails) so filtered or partial calls can never auto-resolve open findings.

### Documentation
- README: new "Write safety" section covering tiers, dry-run, the two-step confirm flow (with a `wipe_device` example), audit log, `get_write_audit_log` query, and all new environment variables; Docker examples mount `audit_log/`; report section covers `executive-summary` and `recommend_fixes`.
- docs: `tools.md` gained Write-safety gate / MCP resources / Prompts sections; `findings-middleware.md` documents serial-key fingerprinting and the `recommend_fixes` publish source; stale counts corrected across `docs/README.md` and `aggregation-tools-roadmap.md`; report deep-dive pages cross-link `executive-summary`.
- `.gitignore`: added `audit_log/` next to existing `reports/` entry.
- Example configs updated: `claude-desktop-with-writes.json` shows the new environment variables; `docker-run.sh` dual-tags the image and mounts `reports/` + `audit_log/`.

Tool count: **203** (87 write tools + 116 read/query tools).

## [0.35.0] - 2026-07-15

### Added
- **DEP token status in fleet-health dashboard** — the `fleet-health-dashboard` prompt now calls `get_dep_token_audit` in parallel with the other health checks and summarizes DEP server token expiration status, including the `renew_now` and `expired` bands.

## [0.34.0] - 2026-07-10

Ships PRD Phase 4 (findings auto-publish middleware) end-to-end: the core
middleware and tool manifest, the four items deferred from the initial slice,
and a findings-publish path for the fleet audit. See
[`docs/findings-middleware.md`](docs/findings-middleware.md) for the full
picture (config, per-tool-category behavior, retry queue, CLI). No
MunkiReport-php changes.

### Added
- **Findings auto-publish middleware** — after every tool call, a manifest classifying all 200 registered tools (`src/findings/toolManifest.ts`) decides whether the result becomes MunkiReport findings, pushed over the same `ingest_mcp_findings` wire contract as `push_munkireport_findings` (`source: mcp_auto_<toolName>`, `replace: true` so repeated calls reflect current state). 14 compliance/health-check tools carry per-row adapters that publish in `auto` mode. Off by default: gated behind `MUNKIREPORT_ENABLED`, `MCP_PUBLISH_MODE` (`auto`/`manual`/`disabled`/`dry_run`), and `MCP_PUBLISH_MIN_SEVERITY`.
- **Audit findings publish** — `--publish`/`--scan-id` flags on the audit CLI and matching `publish`/`scan_id` params on the `run_fleet_audit` MCP tool push the audit's per-check findings to MunkiReport (`source: sofa_audit`, separate `src/reports/domain/findings-map.ts` path); a publish failure is logged and never fails the report itself.
- **`scan_id` param on `push_munkireport_findings`** — group pushed findings under a caller-chosen scan id (plus a documented `category` field).
- **Inventory-tool opt-in publishing** — 8 inventory tools (`get_unmanaged_apps`, `get_app_coverage`, `get_assignment_group_drift`, `get_inactive_assignment_groups`, `get_lost_mode_devices`, `get_orphaned_apps`, `get_orphaned_profiles`, `get_user_attribution`) gain `severity: "info"` findings adapters, gated behind a new `MCP_PUBLISH_INVENTORY_TOOLS` allowlist so `MCP_PUBLISH_MODE=auto` alone never starts publishing this category unasked.
- **Persistent on-disk retry queue** — `MCP_FINDINGS_QUEUE_DIR` durably queues failed publish payloads (instead of just logging and dropping them) so they survive a process restart and can be replayed later.
- **`findings status|retry|dry-run|validate` CLI subcommands** (`node dist/reports/cli.js findings …`) — inspect current config/queue state, drain the retry queue, preview an adapter's output against a sample fixture, and catch tool/manifest drift with a nonzero exit code.
- **Action-tool failure-detection findings** — all ~39 action-type tools (`lock_device`, `wipe_device`, `restart_device`, …) now auto-publish a single `severity: "danger"` finding when the action genuinely fails against the SimpleMDM API (a real `HttpError`), never on success and never for a client/config error (bad arguments, writes disabled) that never reached the network.
- `docs/findings-middleware.md` — new dedicated doc covering the whole findings auto-publish middleware: eligibility by tool category, all `MUNKIREPORT_ENABLED`/`MCP_PUBLISH_*`/`MCP_FINDINGS_QUEUE_DIR` config, the retry queue, and the `findings` CLI.

## [0.33.0] - 2026-07-07

Closes the MCP→MunkiReport data gap: MCP-computed findings can now land in MunkiReport dashboards (two new tools, 198 → 200; companion module build 2026-07-07+ required).

### Added
- **`push_munkireport_findings`** (WRITE) — push MCP-computed findings (SOFA CVE exposure, audit/diff deltas, stale/compliance detections — data neither SimpleMDM nor MunkiReport produces alone) to the module's new `ingest_mcp_findings` endpoint. Sync-token authenticated (the SimpleMDM API key the module already stores), so no MunkiReport session is needed; `replace=true` by default so repeated pushes reflect current state; client-side caps mirrored from the module (2000 findings, validated source slug). The token header is sent **only** on this ingest path — session reads never carry the SimpleMDM key.
- **`get_munkireport_mcp_findings`** — read back pushed findings with per-severity totals; filter by device, severity, or source.
- Companion module additions (SimpleMDM-MunkiReport `d42fbb3`): `simplemdm_mcp_finding` table + migration, the two routes, and an **MCP Findings** dashboard widget.


## [0.32.0] - 2026-07-07

Full MunkiReport-module coverage, from a complete inventory of the module's 49-route surface: nine new tools (189 → 198) targeting data that exists **only** in the module, headlined by alert events that previously had no consumer.

### Added
- **`get_munkireport_alerts`** — the module's 13 built-in alert/regression events (command failed, FileVault/supervision/firewall/SIP/activation-lock disabled, enrollment/ADE regressed, passcode noncompliant, device stale, action accepted/failed) plus custom rules, severity-filterable. These were written to MunkiReport's shared events table with **no read route anywhere** — the companion module gained `get_events` in its 2026-07-07 build for exactly this tool.
- **`get_munkireport_command_status`** — MDM command status distribution from the module's command mirror; the public SimpleMDM API has no command-log endpoint.
- **`get_munkireport_dashboard_trend`** — daily fleet trend snapshots up to 180 days back (`days` arg); historical data the API cannot provide.
- **`get_munkireport_supplemental_data`** — per-device cross-module detail: every enrichment source plus Option-B client facts, with per-source freshness.
- **`get_munkireport_supplemental_status`** — fleet enrichment health (stale/refresh_failed per source) — the warning surface for broken cross-module enrichment (admin session).
- **`get_munkireport_client_facts`** — Option-B endpoint-local facts (console user, uptime, munki last run, local FileVault) for one device (admin session).
- **`get_munkireport_runner_status`** — sync runner/cron/Python operational status: the "syncs silently stopped" warning surface (admin session).
- **`request_munkireport_sync`** / **`refresh_munkireport_supplemental`** (WRITE, admin session) — queue a module mirror sync; recompute cross-module summaries. Both act on the module only, never on SimpleMDM.

### Documentation
- docs/tools.md documents the expanded auth requirements (which tools need an admin vs plain MunkiReport session) and the routes **deliberately not exposed** with reasons: `run_script` (server-side command execution), `clear_sync_runs` (history destruction), `api_devices` passthrough (duplicates this server's own writes), `save_config`, and the `ingest*`/`webhook` endpoints — plus an operator note that the module accepts its SimpleMDM API key as the sync token for `save_config`.


## [0.31.2] - 2026-07-07

### Fixed
- **4 of the 5 `get_munkireport_*` tools called routes the SimpleMDM-MunkiReport module doesn't serve** (404 on every call): three used a phantom `/simplemdm/data/…` shape that doubled the module prefix, and `sync_health` guessed a method name the module implements as `get_sync_telemetry`. All five now call the module's real public controller methods (`get_compliance_stats`, `get_supplemental_applecare_stats`, `get_supplemental_overview_stats`, `get_sync_telemetry`, `get_device_resources`) — verified against the module source; a new test pins the exact URLs. Found by a cross-repo contract check; never hit live because these tools had not been exercised against a real module.

### Documentation
- The five MunkiReport tool descriptions now state what each actually returns, verified in the module source: `supplemental_overview` and `apple_care` carry **cross-module data** aggregated from other installed MunkiReport modules (built-in sources `filevault_status`, `findmymac`, `warranty`, `profile`, `managedinstalls`, plus auto-discovery of any serial-keyed third-party module table; graceful zeros when absent), while `compliance`, `device_resources`, and `sync_health` return the module's own SimpleMDM-synced data — including the nuance that `compliance`'s FileVault field is the SimpleMDM-reported one, not the cross-module `filevault_status` value. Same detail added to docs/tools.md.


### Documentation
- README restructured for navigability (1,143 → ~614 lines): Quick Start now precedes Install; the three report sections are ~20-line summaries linking to their `docs/` deep dives (which are now the single source for flags/outputs/query reference — the "Say this to Claude" prompt tables moved there); Codex/ChatGPT/other-client walkthroughs moved to `examples/README.md`; the Claude Code permission templates moved to `docs/claude-code-permissions.md`; new `docs/README.md` index. No facts changed — content relocated to end the README-vs-docs dual maintenance that caused repeated drift.

## [0.31.1] - 2026-07-06

Documentation deep-dive plus four small fixes. No new tools, no tool-schema changes.

### Fixed
- Whole-fleet (`--all`) audit and inventory runs no longer print `Scope: last-seen true` in `summary.txt` — both summary scope labels lacked a case for the `all` selector kind and fell through to the last-seen branch; they now say `whole fleet`.
- Report-producing MCP tools now resolve relative `reports/` paths against the installed package root and launch the report CLI from that root, instead of depending on the MCP client's current working directory (`/`, `~`, or another unrelated directory in desktop clients) — on source installs launched by Claude Desktop, reports previously targeted `/reports/...`.
- Docker builds now include `data/`, so the Apple device-management schema helpers keep the full checked-in schema cache instead of silently falling back to the small curated seed set.
- `--allow-partial` is accepted for logs reports as documented by the partial-data model, while audit reports still reject it.

### Documentation
- **The README's Docker `claude mcp add` snippets never delivered the API key to the container** (verified empirically — `docker run` without `-e` does not forward host env; the server died at startup). Both snippets now forward with a bare `-e SIMPLEMDM_API_KEY` inside `docker run`.
- Removed the nonexistent `--no-findings` flag; documented `--findings-exclude`, the `diff` subcommand / `run_report_diff`, and `run_config_backup` in the README (the v0.31.0 headline features were absent from it).
- Requirements now cover the optional report-export toolchain (pandoc, WeasyPrint or headless Chrome, python3 — all graceful skips), OS support, and how `.env` is actually consumed (the server itself never loads it).
- PARTIAL/limitations semantics updated across README and all three report docs; inventory exit codes corrected (no exit 3; argument errors exit 1); CLI vs MCP-tool default output directories untangled.
- docs/tools.md: all 17 destructive tools now carry the `⚠️ destructive` marker (13 were missing), the stale "no message endpoint" note replaced (superseded by `push_message`), two broken links fixed.
- `.env.example` rewritten below the fold: the "Future options — do not enable" section wrongly forbade the fully-supported MunkiReport and local-app-mode variables; all ten are now documented with defaults (the file had been untouched since v0.6.0).
- Roadmap, CONTRIBUTING, PR template, SECURITY scope, and examples/README refreshed to match the current code (counts, test-suite reality, docs/tools.md as the tools reference, dead `reports/xprotect/STAGING.md` references removed).
- API-key permissions section now lists every read and write domain the 189 tools actually use.

## [0.31.0] - 2026-07-06

Tool-gap release from a usage- and API-surface analysis: seven new tools (182 → 189) and two report-quality changes. New endpoints were verified against the live tenant first — the three new device POSTs return 403 (missing API-key write scope), not 404, so enable the scopes in SimpleMDM Settings → API Keys to use them.

### Added
- **`download_custom_configuration_profile` / `download_custom_declaration`** — the `/download` endpoints were entirely unexposed: the server could not read (or back up) what a custom profile actually contains, and a deleted hand-crafted mobileconfig was unrecoverable. Live-verified (200, `application/x-apple-aspen-config`).
- **`run_config_backup`** — disaster-recovery export of the tenant's reproducible configuration: every custom profile's downloaded mobileconfig, custom declarations, scripts (with content), assignment/device groups, and custom attributes, with a sha256 manifest, under `reports/config-backup-<timestamp>/`. Per-item download failures are recorded (`partial: true`) without aborting. Native SimpleMDM-built profiles have no download endpoint — metadata only.
- **`refresh_device_inventory`** (`POST /devices/{id}/refresh`) — request fresh device info + app inventory after remediation instead of waiting for the next natural check-in. SimpleMDM throttles per device.
- **`disable_activation_lock`** (standalone, destructive-annotated) and **`push_message`** (max 225 chars, requires the SimpleMDM mobile app) — reinstated: the routes exist (verified live; the June 6 "phantom endpoint" verdict was wrong — the message endpoint is `push_message`, not `send_message`).
- **`run_report_diff`** + CLI `diff <before> <after>` — compare two inventory report runs: devices added/removed, meaningful field changes (OS, FileVault, SIP, firewall, group, …; volatile per-check-in fields ignored), findings new vs resolved. Answers "what changed since the last audit" — the same report had been re-run six times in a day for lack of it. Purely local; MCP tool paths restricted to `reports/`.

### Changed
- **`sync_device` description corrected**: it calls `POST /devices/{id}/push_apps` (re-push assigned apps) and never was a device check-in; the description now says so and points to `refresh_device_inventory`.
- **Deterministic `422 device is not enrolled` per-device fetches are now known limitations, not failures**: disclosed in `summary.txt` (`sections` value `unavailable`) but no longer stamping every whole-fleet inventory export PARTIAL forever — two permanently unenrolled devices had marked every run since June 22. Transient errors (429/5xx/network) still mark the export PARTIAL (exit 2 without `--allow-partial`).
- **`--findings-exclude <types>`** (CLI + `run_inventory_report` arg) — drop noisy finding types from the report (one type was 98% of a 3,695-finding run), with excluded counts disclosed in `summary.txt`.

## [0.30.5] - 2026-07-06

Second-pass review patch: an adversarial review of v0.30.4 plus a deep pass over previously unreviewed modules (Apple schema tooling, report support libraries, docs). No new tools; one tool description clarified.

### Fixed
- **v0.30.4's logs failure-threading was dead code on the live path**: `logsInputLive` built its failures list but never returned it, so a real per-device fetch failure still produced `Failed devices: 0`, a completeness attestation, and exit 0. The list is now returned, covered by an end-to-end test through the live input builder itself (mocked failing fetch) rather than synthetic injection.
- Profile builder emitted `<string>` where Apple requires `<data>` for data-typed schema values (certificate bodies, VPN shared secrets — 15+ key paths in the shipped schema cache): payloads passed validation but built profiles that fail to install. Data values (including nested `childKeys`/`itemKeys`) now emit `<data>`. Also: XML-1.0-illegal control characters are stripped (they made the plist unparseable), and unsafe-range integers emit as `<real>` instead of invalid `<integer>1e+21</integer>`.
- The schema sync script could silently replace the healthy 174-schema cache with the ~12 curated fallbacks when GitHub rate-limited the raw fetches. It now refuses to shrink an existing cache (new `--allow-shrink` to override), aborts when >20% of fetches fail, checks the git-trees `truncated` flag, and no longer swallows the total-bytes cap in fallback mode. The curated VPN fallback also registered identifier `VPN` instead of `com.apple.vpn.managed`, breaking the VPN payload builder after any fallback-written cache.
- A truncated or corrupt SOFA cache file bricked every `--with-security` report with a raw `SyntaxError` for up to 24 h. Cache reads are now guarded (fall back to refetch), writes are atomic (temp + rename), and a feed without `OSVersions` is rejected instead of cached — previously it silently evaluated every device as "untracked" with zero CVE data.
- `fetchDeviceGroups` was the one report fetcher with no 429 retry, and every report calls it up front — a single rate-limit hit aborted the whole run. Now routed through the retrying pagination helper.
- The reports CLI matched flag names against *value* tokens, so a search value spelled `--confirm-all` satisfied the whole-fleet confirmation guard (and flag-shaped values were rejected as unknown flags). Value positions are now tracked and exempt.
- A read starting immediately after a write could join a pre-write in-flight pagination and see stale data once; invalidation now detaches matching in-flight promises.

### Documentation
- `check_for_update` upgrade steps no longer say `git pull`, which fails for every pre-v0.30.4 clone after the history rewrite; they now use `git fetch && git reset --hard origin/main` with an explanatory note. The README gained the same upgrade guidance.
- The README no longer recommends `npm install -g simplemdm-mcp` — the package is not published to npm and that command 404s. Source install is the recommended path; SECURITY.md scope updated accordingly.
- `LOCAL_APP_MODE` docs and the keyless-mode error message now state exactly which tools work without `SIMPLEMDM_API_KEY` (the local-app-bridged ones), instead of over-promising (README) and under-promising (error message).
- `get_battery_health_report` no longer claims cycle-count/max-capacity data requires MunkiReport (it reads SimpleMDM device attributes; MunkiReport battery data lives in `get_munkireport_device_resources`). `get_pending_commands` documents the family-pairing fallback's masking window.
- `examples/claude-desktop-with-munkireport.json` gained the required `MUNKIREPORT_AUTH_HEADER_VALUE` placeholder — as shipped, copying it made every MunkiReport call throw.

## [0.30.4] - 2026-07-06

Correctness and security patch from a full-codebase review: eleven fixes, no new tools, no tool-schema changes.

### Security
- Removed `mcp.log` — a committed MCP session transcript containing live tenant data (device-group names, device IDs, app inventory) — from the repository **and from all git history**. The history rewrite changed every commit SHA and tag from v0.4.0 onward: **existing clones must be re-cloned**. The one-off scratch scripts `full_scan.mjs`/`summarize.mjs` were untracked alongside it, and the `.gitignore` now covers all three.
- Local-only planning docs (`docs/superpowers/`) can no longer ship in an npm tarball: `docs/.npmignore` excludes them even though `"docs"` is in the package `files` whitelist (npm packs from disk, not git; verified with `npm pack --dry-run`).

### Fixed
- `wipe_device` Return-to-Service was unusable: the arg validator compared `typeof` against the literal `"integer"`, so `wifi_network_id` — the only integer-typed parameter — was rejected for **every** input. Integer params now accept whole JS numbers and still reject fractions and strings.
- Dynamic `generate_report` with the `posture` adapter produced entirely wrong security data: it fed normalized `DeviceRecord`s into `evaluateDevice()`, which reads raw API field names, so every device evaluated as `platform:"unknown"` with FileVault/SIP/Firewall passing vacuously and current OSes flagged end-of-life. The adapter now evaluates the raw device shape (same as the audit path) and keeps the resolved group name.
- The logs (forensic/legal) export silently dropped devices whose log fetch failed while `summary.txt` hardcoded `Failed devices: 0` and the manifest attested completeness. Failures (including missing-serial skips) are now recorded in the report body, `summary.txt`, the manifest completeness disclosure (flips to `PARTIAL EXPORT`), and the CLI partial flag (exit 2 without `--allow-partial`).
- Cache invalidation gaps broke the "write → read to verify" agent loop: per-device assignment writes (`assign_profile_to_device`, `uninstall_app`, …) and group-level app/profile pushes now invalidate the `/devices/{id}/…` sub-resource caches; `set_managed_app_config_schema` was the only write tool missing from the invalidation map entirely (a new test enforces full coverage). Separately, a pagination in flight when a write invalidated could re-cache pre-write data for a full TTL — paginations now snapshot a generation counter and skip caching if an invalidation landed mid-flight.
- Battery normalization inverted the most critical reading: `"1%"` became 100% (treated as a 0-1 fraction) and `0%` was dropped outright, so the devices most in need of flagging were excluded from `get_storage_health` and `get_battery_health_report`. Percent-suffixed strings are now always percentages; only bare numbers strictly below 1 are treated as fractions.
- `get_device_full_profile` with a `serial_number` silently fell back to the **first search hit** when no exact serial matched — returning a full dossier for the wrong device. It now errors, listing near matches.
- `get_pending_commands` reported permanent false positives when `/logs` entries lack `command_uuid`: the fallback pairing key embedded the event name and timestamp, so a `…sent` entry could never be matched by its `…acknowledged` entry. Events now pair by device + command family.
- Fleet tools in a keyless `LOCAL_APP_MODE` failed with an opaque `SimpleMDM 401`; they now fail fast naming `SIMPLEMDM_API_KEY` and the two tools that work without it.
- `check_for_update` had no fetch timeout (a stalled GitHub connection hung the tool for minutes); now bounded at 10 s like every other outbound call.
- Markdown tables in dynamic reports and the SOFA audit body now escape `|` in cell values, so a device named e.g. `Loaner | Library iPad` no longer splits its table row (CSVs were always correct).

### Changed
- Inventory test fixtures use the realistic `Apple Silicon` processor-architecture value instead of `arm64` (test-only; no behavior change).

### Documentation
- Corrected the version-bump skill's lockfile guidance (version lives in `package.json` **and** two spots in `package-lock.json`) and switched doc examples to the `type:mac` alias.
- Documented that `dep_enrolled` (current DEP state, server tools) and `is_dep_enrollment` (enrollment channel, inventory `dep` column) are **distinct real API fields** — verified against 478 device snapshots — so neither should be "unified" into the other.

## [0.30.3] - 2026-06-26

### Fixed
- Inventory `--search` `type:mac` now matches **every Mac form factor**. The `type` field only ever emits `laptop`/`imac`/`desktop` (plus a `mac` fallback bucket for Apple-silicon model IDs whose marketing name didn't resolve), so the documented `type:mac` filter substring-matched only `imac` and silently dropped laptops and desktops. `type:mac` (and `type:computer`) are now umbrella aliases that expand to all Mac buckets; `tablet`→`ipad`, `phone`/`mobile`→`iphone`, and `tv`→`appletv` are also recognized. Globs such as `type:mac*` still pass through unchanged.

### Changed
- An inventory `--search` value that cannot match any known token for an enum field now **emits a `Query warning`** (printed on stdout and recorded in `summary.txt`) instead of silently returning zero rows. For example, `type:macbook` now reports `"macbook" is not a known type value` along with the valid values, so a typo no longer looks like an empty fleet.

### Documentation
- Corrected the `arch` field reference in the inventory docs: the real `processor_architecture` values are `intel` and `Apple Silicon` (filter Apple Silicon with `arch:apple*`). The previously documented `arm64` does **not** match. Documented the new `type` aliases and warning behavior, and added cookbook examples for `type:mac` and `type:mac arch:apple*`.

## [0.30.2] - 2026-06-21

### Fixed
- Report headers once again show the `Account: <name> · licenses X used of Y` line and a **real scope label** (`--all` / `--serial …` / `--group …` / `search (whole fleet)`) instead of a hardcoded `--all`. The unified-report-engine migration had dropped the `/account` fetch and scope-label threading; the renderers still supported `account` but the builders stopped passing it. The account is now fetched best-effort (a failure degrades to omitting the line, never aborting the report) in all three live input builders, and the account line renders consistently across the inventory, audit, and logs dossiers.

### Changed
- The dynamic-report writer (`Dossier.write`) now **rejects colliding artifact names** before writing anything. A spec whose `csvName` equals its `mdName`, or whose `mdName` lacks the `.md` extension (so the derived `.html`/`.pdf`/`.docx` paths fold onto it), previously caused the CSV, Markdown, and PDF to overwrite each other at one path — leaving a single file and a manifest whose hashes no longer matched disk. The writer now enumerates every planned output name and throws a clear error on the first duplicate, so malformed specs fail loudly instead of silently clobbering outputs.

## [0.30.1] - 2026-06-21

### Fixed
- Dynamic `generate_report` (devices adapter) now resolves device-group and assignment-group **names** instead of leaving the `device_group`/`assignment_groups` fields blank. The adapter fetches `/device_groups` and `/assignment_groups`, builds the id→name maps, and passes them to `normalizeDevice` — so a `Group` column renders e.g. `HLAB_Faculty` like the inventory report does, not blank. Best-effort: a failed group fetch degrades to blank names rather than failing the report.

## [0.30.0] - 2026-06-21

### Added
- Dynamic `generate_report` specs auto-select page orientation when `pageStyle` is omitted (now optional). Orientation is chosen from the widest table's column count: ≤6 columns → `letter-portrait`, 7-12 → `a4-landscape`, ≥13 → `a3-landscape`. A wide custom report no longer renders cramped in portrait just because the caller didn't set `pageStyle`. An explicit `pageStyle` still takes precedence (and a present-but-invalid value is still rejected). Built-in audit/inventory (landscape) and logs (portrait) defaults are unchanged.

## [0.29.2] - 2026-06-21

### Changed
- `generate_report` (dynamic mode) now routes its `devices` fetch through the cached, write-invalidated `collectDevices()` — the same fleet collection the regular tools use — instead of re-paginating `/devices` on every run. Back-to-back reports within `SIMPLEMDM_CACHE_TTL_MS` (default 5 min) make zero extra device API calls, reducing load against the SimpleMDM API. `ServerDataSource` gained an optional `deviceFetcher` constructor arg (falls back to direct pagination when absent). The client-side row filter is unchanged.

## [0.29.1] - 2026-06-21

### Added
- `check_for_update` MCP tool (read-only) — compares the running server version against the latest GitHub release and returns `{current_version, latest_version, update_available, release_url, upgrade}`. The server cannot self-update (it runs in a pinned, read-only Docker container), so when an update is available it returns the host-side upgrade steps. Tool count 181 → 182.

## [0.29.0] - 2026-06-21

### Added
- Row filtering for dynamic `generate_report` specs: each section's `table` takes an optional `filter` — an array of `{field, op, value?}` conditions (ANDed). Ops: `eq|ne|contains|icontains|gt|lt|gte|lte|exists|absent|in`; `field` supports dot-paths (`attributes.name`). Generic (independent of the device-specific inventory query engine), so it applies uniformly across all six data adapters — enabling custom topic reports like "stale devices" or "devices missing FileVault".
- The `devices` adapter now attaches the original raw `/devices` API object under `.raw`, so dynamic filters can target any SimpleMDM device attribute (`{field: "raw.attributes.<field>", …}`), not just the ~47 normalized keys.
- Dynamic specs may now use `pageStyle: "a4-landscape"` (0.27.0 added it to the engine but not to the dynamic-spec validator).

## [0.28.0] - 2026-06-21

### Added
- Always-on bundle artifacts on `format: all` for every report (audit, inventory, logs, and dynamic `generate_report` specs): `manifest.sha256` (sha256sum-format integrity list), a `<report-dir>.zip` archive of the whole report, and `report-table.xlsx` (Excel twin of `report-table.csv` for inventory flat/roster styles). Generated via python3 stdlib only (already in the image) — no new dependencies; best-effort (skips if python3 is unavailable, like the pdf/docx pipeline).

## [0.27.0] - 2026-06-21

### Added
- Selectable audit page size via `page_size` (`run_fleet_audit` MCP tool) / `--page-size` (CLI): `a3` (default, roomy A3-landscape with larger text) or `a4` (compact A4-landscape that shrinks the wide 14-column All Devices table to fit a standard page without clipping). Render-only change — no effect on CSV/markdown output.

## [0.26.0] - 2026-06-21

### Added
- Unified TypeScript report engine (`src/reports/`) — a single Dossier engine (typed CSV, declarative document model, theme/PDF/docx pipeline, SHA-256 manifest) backing all three reports (audit, inventory, logs).
- `generate_report` MCP tool — generates any of the three reports in-process and returns `WriteResult` metadata (out_dir + per-file sha256). Supports both a catalog mode (`report` + `scope`) and a declarative dynamic-spec mode (`spec`) rendered in the house style over a chosen data adapter.
- `--raw` (inventory, redacted device dump), `--with-security` (logs SOFA section), and `--with-inventory` (logs per-device inventory) are now supported on the unified CLI.

### Changed
- `run_fleet_audit`, `run_inventory_report`, and `run_device_logs_audit` now run the unified engine CLI (`node dist/reports/cli.js`) as a host-side subprocess instead of the legacy `.mjs` scripts — with full flag parity (`--no-network-cache`, report styles, partial-data exit code, fleet-search confirm guard).
- The logs forensic export (`raw-logs.json`) now redacts secret device attributes (FileVault recovery key, firmware/recovery-lock passwords), matching the inventory `--raw` invariant.

### Removed
- Retired the legacy `.mjs` report engines (`sofa-audit.mjs`, `inventory-report.mjs`, `logs-audit.mjs`) and their superseded libs (`scripts/lib/{render,evaluate,query,inventory,inventory-render,logs,report-pdf,docx,apple-legacy-models}.mjs`) and HTML style headers. All three reports plus `--raw`/`--with-security`/`--with-inventory` now run on the unified TypeScript engine via `dist/reports/cli.js` (host-side subprocess, invoked by the `run_fleet_audit`, `run_inventory_report`, and `run_device_logs_audit` MCP tools) and `generate_report` (in-process). Legacy test suites superseded by the unified `test/reports/` suite were also removed.

## [0.25.1] - 2026-06-11

### Fixed
- Logs-audit dossier disclosures no longer cite artifacts that `--report-only` intentionally skips: in report-only mode the intro and Authoritative-sources lines now state it is a report-only export and direct the reader to re-run without `--report-only` for the verbatim CSV/JSON records, instead of pointing at `status-snapshots/` and `raw-logs.json` that were not written.

## [0.25.0] - 2026-06-11

### Added
- **`--report-only`** on all three report engines (inventory, fleet audit, logs audit) — write only the rendered report + `summary.txt` (+ integrity manifest where the engine has one), skipping the data CSV/JSON exports. Inventory keeps `report-table.csv` for roster/flat styles. `--report-only` with `--format csv` is rejected (it would write no report at all). Exposed as `report_only` on the `run_inventory_report`, `run_fleet_audit`, and `run_device_logs_audit` MCP tools.

## [0.24.0] - 2026-06-11

### Added
- **`report-table.csv`** — flat and roster inventory styles now also write a CSV twin of the report's device table(s): same columns (`model_id` … `last_seen`, local users + assignment groups inline, `device_group` as a column), same cells, same row order as `report.md`/`.pdf`; roster rows follow the report's section reading order. The rendered tables and the CSV share one row source, so they cannot drift. Covered by `manifest.sha256`; documented on the `run_inventory_report` MCP tool.

## [0.23.0] - 2026-06-10

### Added
- **`--report-style flat`** — single-table report (model #, marketing name, release year, **device_group as a column**, device name, serial, local users, assignment groups, macOS, last seen); the spreadsheet-like hand-off view, in all four formats. Also on the `run_inventory_report` MCP tool.
- **`--sort <field[:asc|desc]>`** for roster/flat styles (`seen|name|serial|model|os|group|year`; `os` compares numerically) — e.g. `--sort seen:desc` puts the most recently seen devices first. Defaults preserved: roster oldest-seen first per group, flat by group then last seen.

## [0.22.0] - 2026-06-10

### Added
- **Legacy Apple model enrichment** — curated identifier → marketing-name + release-year table (`scripts/lib/apple-legacy-models.mjs`, sourced from Apple's identify-your-model pages) fills the gap for pre-SOFA hardware: iMac14,1/14,2 now report "Late 2013 / 2013" instead of blanks; SOFA overlays the table whenever it knows the model.

### Fixed
- Engine integration tests no longer poison the real SOFA cache (`reports/.inventory-cache`) with mock feed data — tests run from a scratch cwd; release year also falls back to parsing the model-name string.

## [0.21.0] - 2026-06-10

### Added
- **`--report-style roster`** for `/inventory` (also via `run_inventory_report` `report_style`): people-facing roster layout — by-group summary with total, device-type and type/model breakdowns, then one section per device group with one row per device (model #, marketing name, release year, device name, serial, **local users**, **assignment groups**, macOS, last seen), sorted oldest-seen first. Renders in all four formats via the same pipeline.
- **`devicegroup:` query field** — matches device-group names only (`group:` matches device *and* assignment groups), so rosters and populations organized strictly by device group are now expressible.
- **Prompt cookbook + quick command templates** in `docs/inventory.md` (everyday, compliance, deployment-gap, lifecycle, hunt recipes; copy-paste templates for common and specialized reports), with README pointers.

## [0.20.0] - 2026-06-10

### Added
- **`run_inventory_report` MCP tool** — the searchable fleet inventory report (`scripts/inventory-report.mjs`) is now MCP-invokable like its siblings (`run_fleet_audit`, `run_device_logs_audit`): accepts `search`/selector/format/report_detail/allow_partial/raw arguments, returns the structured summary + markdown report preview, surfaces partial-data runs (engine exit 2) with `partial_data: true` and the written output directory. Tool count: 180.

### Fixed
- **Report MCP tools failed with `EACCES` in the Docker image** — `/app` is root-owned and the server runs as `node`, so `run_fleet_audit`, `run_device_logs_audit`, and `run_inventory_report` could not create `reports/`. The image now pre-creates `/app/reports` owned by `node`; mount `-v "$PWD/reports:/app/reports"` to persist generated reports on the host.

## [0.19.0] - 2026-06-10

### Added
- `/inventory` deep-dive hardening: profiles assigned via assignment groups now resolved (previously invisible), firmware/Recovery-Lock password values defensively redacted from `--raw` dumps, new posture columns + query fields (ard, uamdm, ddm, activationlock, lostmode, firmwarelock, recoverylock, passcode), RSR supplemental OS version, identity columns (bluetooth_mac, meid, iccid, time_zone, cloud backup, enrollment channels), and account/license header from `/account`.
- `/inventory` skill + `scripts/inventory-report.mjs`: searchable fleet inventory reports (devices/apps/profiles/users) with a multi-keyword + field-filter query language (`--search`), sound device-level prefilter planning, SOFA model enrichment, assigned-vs-installed deployment-gap findings for both apps (via assignment groups) and profiles (via device-group/direct assignment, with per-device assigned tables in the dossier at every detail level), per-section completeness model (exit 2 on partial data unless `--allow-partial`), redacted opt-in raw dumps, and CSV/md/docx/pdf dossier output.
- **Audit MCP Tools (`run_fleet_audit` / `run_device_logs_audit`)**: Exposed the host-side SOFA and activity log audits as native MCP tools, returning structured summaries and markdown report previews directly to the LLM.
- **Webhooks Verification & Guidance**: Added `verify_webhook_payload` tool to validate JSON payloads by event type, and `configure-webhooks-guide` prompt to walk admins through manually configuring secure webhooks.
- **APNs Expiration Checking in Prompt**: Enhanced `fleet-health-dashboard` prompt to query APNs certificate expiration and bubble up expiration alerts.
- **Global DEP Device Serial Search**: Added `get_dep_device_status` tool to find and retrieve enrollment status of a DEP device by serial across all registered DEP servers.
- **Bulk App Configuration Writing & Templates**: Added `set_managed_app_config_schema` to bulk write, delete, and diff app config settings in a single action, and `get_managed_app_config_templates` to retrieve standard templates for Chrome, Zoom, and Teams.
- **Mock Testing Framework (DX)**: Created `test/mock_api.test.mjs` test runner using native fetch mocking to test complex derived analytics tools offline.

## [0.18.0] - 2026-06-09

### Added
- **`/audit` can now be scoped to a subset** instead of always auditing the whole fleet:
  `--serial A,B`, `--group "Name"`, or `--last-seen N` (at most one; omit for the whole fleet).
  `--group` understands **both legacy device groups and assignment groups** (reusing the same
  `selectDevices` resolution as `/logs-audit`), so you can run a fleet *security* audit for just
  one group. `summary.txt` records the scope.
- **Scoped runs trim the Vulnerability Check to what's relevant.** When a selector is active, the
  Vulnerability Check (Markdown section and `vulnerability-check.csv`) is limited to the OS
  major-version ladders the in-scope devices are actually on — empty tracks (e.g. the iOS/iPadOS
  table for a macs-only scope) and unrelated macOS majors are dropped, while the full upgrade
  ladder within a kept major is preserved so you still see every release the devices are missing.
  Whole-fleet runs are unchanged (full SOFA catalog).

## [0.17.0] - 2026-06-09

### Changed
- **`/audit` (SOFA security report) now renders via the shared PDF pipeline.** `--format all`
  writes `full-audit.pdf` **automatically** (previously a separate `make-audit-pdf.sh` step), and
  the report adopts the same visual language as the `/logs-audit` dossier — navy headings, dark
  table headers, zebra rows, and **footer page numbers** — while keeping **A3 landscape** for its
  wide tables. PDF rendering prefers **WeasyPrint** (page numbers) and falls back to headless
  Chrome. `make-audit-pdf.sh` remains for standalone regeneration and is upgraded the same way.
  New shared `scripts/lib/report-pdf.mjs` renderer + `scripts/audit-report.head.html` stylesheet;
  `/logs-audit` now uses the same shared renderer.

## [0.16.0] - 2026-06-09

### Added
- `/logs-audit` **findings engine** — the report now auto-detects and flags per-device
  patterns that a count-only summary hides: **app-reinstall loops** (the same app/version
  installed many times — e.g. a broken Munki installs-check), **software-update failure
  loops**, and **profile reinstall churn**. Findings appear as a fleet callout, a per-device
  ⚠ Findings block, a `summary.txt` line, and a machine-readable `findings.csv`.
- `/logs-audit` per-device **"top installed apps (by install count)"** table in the dossier,
  so repeated installs (the content behind the counts) are visible.
- `/logs-audit` `--report-detail summary|table|full` flag controlling how much per-device log
  detail the report document includes: `summary` (aggregation + findings, default), `table`
  (full per-device event table), `full` (both). `logs.csv`/`raw-logs.json` always retain 100%
  of the logs regardless.

## [0.15.0] - 2026-06-09

### Added
- `/logs-audit` report now flags **noisy devices** — any device contributing an
  outsized share (>=25%) of total log volume while dwarfing the rest is surfaced in a
  report callout, marked ⚠ in the fleet roll-up, and listed in `summary.txt`. Such a
  device skews fleet aggregates and can evict other devices' events from the
  retention-bounded `/logs` feed, so it's called out automatically.

## [0.14.2] - 2026-06-09

### Changed
- Docker image now bundles the optional report toolchain — `pandoc`, **WeasyPrint**,
  base fonts, and the `scripts/` directory — so `node scripts/logs-audit.mjs --format all`
  can render md/html/docx/pdf reports in-container. The MCP server itself does not use
  these; the trade-off is a larger image (~279 MB → ~744 MB).

## [0.14.1] - 2026-06-09

### Changed
- `/logs-audit` report is now a professional **US-Letter portrait** document
  (`scripts/logs-report.head.html`) instead of reusing the SOFA audit's
  A3-landscape sheet. PDF generation prefers **WeasyPrint** (real `@page` footer
  with "Page X of Y") and falls back to headless Chrome when WeasyPrint is absent.

### Fixed
- `/logs-audit` report: per-device **Findings** now render as a styled blockquote
  callout (a missing blank line had caused literal `> Findings:` text), and the
  intro sentence uses a correct "and" conjunction when listing combined sections.

## [0.14.0] - 2026-06-09

### Added
- `/logs-audit` command (`scripts/logs-audit.mjs` + `logs-audit` skill): targeted device-activity
  log export for selected devices (`--serial`/`--last-seen`/`--group`/`--all`), with opt-in
  `--with-inventory` and `--with-security` combine. Emits typed/ISO/sorted logs CSV, per-device
  summary/coverage CSV, raw JSON, and a SHA-256 manifest with timezone/retention disclosures.
  - **Report:** `--format all` produces a detailed combined **dossier** (`report.md`/`.html`/
    `.docx`/`.pdf`) — per-device identity, security posture, activity, notable software-update
    events, and software inventory, plus a fleet roll-up.
  - **status.changed snapshots** are externalized to `status-snapshots/<serial>__<logid>.json`
    (referenced by the `status_json_file` column) so no CSV cell exceeds spreadsheet limits; each
    sidecar is individually SHA-256-hashed in the manifest.

## [0.13.0] - 2026-06-09

### Added
- Apple device-management schema helpers: search/detail tools over a local
  runtime schema cache generated from Apple's public YAML schemas, curated
  fallback data for high-value payloads, payload validation, generic
  `.mobileconfig` generation, DDM declaration JSON generation, recursive
  nested-key validation, and convenience builders for Wi-Fi, restrictions,
  SCEP/certificates, VPN, web clips, content filter, FileVault escrow,
  firewall, passcode, and software update settings. These helpers make custom
  SimpleMDM profiles/declarations schema-backed without depending on the
  third-party Apple Profile Builder app at runtime.
- `scripts/sync-apple-device-schemas.mjs` now enumerates supported Apple repo
  schema paths, parses fixture or upstream YAML with `yaml`, normalizes nested
  dictionaries, arrays, enums, required keys, platform metadata, deprecations,
  and defaults, and writes `data/apple-device-management/schema-cache.json`.
- User-facing Apple schema helper workflow docs, fixture-backed schema sync
  tests, a true MCP stdio smoke test for `initialize` plus `tools/list`, and a
  static documented tool count guard.

### Security
- Generated Apple profiles and declarations should still be reviewed and tested
  on a small device group before broad deployment; local schema validation can
  catch structure and common semantic mistakes, but it is not a replacement for
  Apple/SimpleMDM deployment testing.

## [0.12.1] - 2026-06-08

### Changed
- README restructured for readability: the five per-client setup guides are
  grouped under one **Connect a client** section; **Install** now precedes
  **Quick Start**; the **Fleet Audit** section moved up to sit right after
  **Examples**; and the full 157-tool catalog moved to **`docs/tools.md`** (the
  README keeps a short Tools summary + link). No content removed.

## [0.12.0] - 2026-06-08

### Added
- `cve-devices.csv` audit output — the inverse of `device-cves.csv`: one row per
  CVE with the affected device names/serials collapsed into a single multi-line
  `devices` cell (`cve_id, fixed_in_version, os_track, actively_exploited,
  devices_exposed, devices`). Answers "which devices are exposed to CVE-X?".

## [0.11.3] - 2026-06-08

### Changed
- Audit report **Vulnerability Check** is now a clean per-release **table**
  (`version, date, cves_fixed, actively_exploited, devices_on_release,
  unfixed_to_latest`) instead of bulleted lists with inline CVE-ID dumps and
  emoji markers. The full CVE IDs per release remain in `cve-detail.csv` /
  `vulnerability-check.csv`. Looks consistent with the other report sections.

### Added
- `docs/fleet-audit.md` — a deep-dive explaining the `/audit` command: the
  SimpleMDM × SOFA join, how each metric/check is computed, the full output
  reference, the device-group rollup, PDF export, and the code map. Linked from
  the README.

## [0.11.2] - 2026-06-08

### Added
- Reproducible PDF export for the audit report: `scripts/make-audit-pdf.sh`
  (+ `scripts/audit-pdf.head.html`) renders `full-audit.md → full-audit.pdf`
  via pandoc + a headless Chromium browser, in A3 landscape with full page
  width and dynamic, content-sized columns (so the `findings` and other wide
  columns expand instead of being cramped into equal widths).

## [0.11.1] - 2026-06-08

### Fixed
- Audit report readability: the Vulnerability Check CVE list per release is now
  capped (all actively-exploited CVEs are kept, plus up to 15 others, then
  `…+N more (see cve-detail.csv)`) instead of dumping 80+ IDs on one 2,400-char
  line that overflowed PDF/Word. `last_seen` is trimmed to `YYYY-MM-DD HH:MM`.

## [0.11.0] - 2026-06-07

### Added
- Audit now includes each device's **device group**: a `device_group` column on
  every per-device output (`all-devices.csv`, `security-report.csv`,
  `need-updates.csv`, `device-cves.csv`, and the Security Report / Need Updates /
  All Devices Markdown tables), plus a new `by-group.csv` rollup (devices,
  OS-outdated, FileVault/SIP/Firewall, and unfixed-CVE counts per group) and a
  "By Device Group" section in the Markdown report — so remediation can be
  batched by group. (Per-release / per-CVE tables omit it, as it doesn't apply.)

## [0.10.1] - 2026-06-07

### Fixed
- Audit CSV exports now use ASCII-only cell values so they render correctly in
  any spreadsheet app. FileVault/SIP/Firewall show `on`/`off`, XProtect shows
  `ok`/`outdated`/`invalid`/`N/A`, and actively-exploited CVEs are marked
  `[exploited]`. Previously the Unicode ✓/✗/🔴 glyphs were mangled when a `.csv`
  was opened as MacRoman (e.g. `✓` → `‚úì`). The Markdown report keeps the glyphs.

## [0.10.0] - 2026-06-07

### Added
- **Fleet Audit (`/audit`)** — a self-contained command (`scripts/sofa-audit.mjs` + the `/audit`
  Claude Code skill) that joins the live SimpleMDM device inventory with the
  [SOFA](https://sofa.macadmins.io) feed and produces a full macOS security audit. Four sections
  (Security Report, Vulnerability Check, Need Updates, All Devices) plus a per-CVE catalog and a
  per-device CVE listing, exported to CSV / Markdown / Word (`.docx` via pandoc). Read-only; output
  is written to the gitignored `reports/audit-YYYY-MM-DD/` directory. See the README
  [Fleet Audit](README.md#fleet-audit-audit) section.
- `all-devices.csv` device-overview layout: `name, device_name, serial, os_version, latest_minor,
  latest_major, unfixed_cves, product, fv, sip, fw, xp, last_seen`.
- Per-device upgrade eligibility ("latest version your hardware can run") derived from SOFA's
  `Models` map, so it tracks Apple's support matrix without a maintained static table.
- Staged XProtect collection pipeline (`reports/xprotect/STAGING.md`) and a no-secrets collector
  script (`reports/xprotect/xprotect-version-check.sh`) to populate the `xprotect_version` custom
  attribute and enable the XProtect checks.

### Notes
- The audit performs **no** SimpleMDM writes and works with a read-only API key.
- Generated reports are never committed to git (they contain live tenant data).

## [0.9.1] - 2026-06-06

### Changed
- `get_activation_lock_status` now also returns the device `name` and
  `serial_number` so the result is human-identifiable, not just a numeric
  `device_id`.

## [0.9.0] - 2026-06-06

### Added
- `preserve_managed_apps` parameter on `wipe_device` (iOS 17+) — keeps managed
  apps installed through a wipe. Optional boolean; when omitted SimpleMDM applies
  its server-side default.
- `refresh_cellular_plans` (WRITE) — refresh a device's cellular/eSIM plans from
  the carrier's eSIM server (`POST /devices/{id}/refresh_cellular_plans`).
  **Requires** `esim_server_url` (the carrier-provided eSIM server URL), per the
  SimpleMDM API.
- `get_activation_lock_status` (READ) — report whether Activation Lock is
  enabled on a device (reads `is_activation_lock_enabled`).
- `get_api_coverage` (READ) — static introspection: counts of exposed tools
  by capability area (no API call).
- `create_safari_bookmarks_declaration` (WRITE) — push managed Safari bookmarks.
  Builds Apple's `com.apple.configuration.safari.bookmarks` DDM configuration from
  a simple `{title, url}` / nested-`folder` tree and delivers it via SimpleMDM's
  `/custom_declarations` API. Requires iOS 26+, macOS 26+, or visionOS 26+.

### Notes
These features were drafted from a product spec, then **reconciled against the
live SimpleMDM API reference** before release. The spec claimed several endpoints
that the public REST API does not actually expose; each was resolved as follows:

- **`send_message` — no REST endpoint.** SimpleMDM's "Send Message" is a
  web-console / mobile-app feature with no public API. The drafted
  `send_device_message` / `send_bulk_device_message` tools were **removed** (they
  would have returned 404). To display text on a device via the API, use
  `lock_device` with a `message`.
- **`disable_activation_lock` — no standalone endpoint.** Activation Lock is
  cleared only via the `disable_activation_lock` *parameter* of `wipe_device`. The
  drafted standalone `disable_activation_lock` / `disable_activation_lock_bulk`
  tools were **removed**; use `get_activation_lock_status` to check current state.
- **`refresh_cellular_plans` — requires `esim_server_url`.** The endpoint is real
  but rejects calls without the carrier-provided eSIM server URL; the tool now
  sends it.
- **Safari Bookmarks — no endpoint, but a real Apple DDM configuration.** Managed
  bookmarks are delivered as `com.apple.configuration.safari.bookmarks`
  (iOS/macOS/visionOS 26+), now supported via `create_safari_bookmarks_declaration`
  over the `/custom_declarations` API (see Added). The SimpleMDM declaration
  envelope (`declaration_type` + inner `payload`) follows the documented API and
  should be validated against your tenant on first use.

## [0.8.3] - 2026-05-22

Maintenance release — no change to MCP tool behavior.

### Security
- **`npm audit fix` cleared 4 advisories** in transitive dependencies of
  `@modelcontextprotocol/sdk` (lockfile-only): `fast-uri` 3.1.0 → 3.1.2
  (high — path traversal / host confusion), `hono` 4.12.12 → 4.12.21,
  `ip-address` 10.1.0 → 10.2.0, and `express-rate-limit` 8.3.2 → 8.5.2.
  `npm audit` now reports zero vulnerabilities. The vulnerable code paths
  live in the SDK's HTTP/SSE transport, which this stdio server does not
  use, so real-world exposure was already low.

### Changed
- **Dev toolchain upgraded** via Dependabot: `typescript` 5.9 → 6.0.3,
  `@types/node` 22 → 25, `tsx` 4.21 → 4.22.
- **`tsconfig.json` now sets `"types": ["node"]`.** TypeScript 6.0 no
  longer auto-discovers `@types/*` packages the way 5.x did; without this,
  the 6.0 build failed to resolve Node globals. Backward-compatible with
  5.x.
- CI/runtime image bumps: Docker base `node` 22-alpine → 26-alpine,
  `actions/checkout` v4 → v6, `actions/setup-node` v4 → v6.
- `.mcp.json` added to `.gitignore` to prevent accidental commit of the
  SimpleMDM API key it carries.

## [0.8.2] - 2026-05-22

### Fixed
- **Pagination loops now guard against non-array `data` in API responses.**
  `paginateDevices`, `collectInstalledApps`, `collectAllPages`, and the
  serial-number device lookup previously iterated `response.data` directly.
  If the SimpleMDM API returned a `200` with an unexpected body shape, the
  iteration threw a `TypeError` instead of degrading gracefully. Each call
  site now applies an `Array.isArray()` check and falls back to an empty
  page, so a malformed response yields an empty result rather than a crash.
- **`checkLocalApp()` guards the `/health` response against non-object JSON.**
  The local-app health check asserted the response shape and then read
  `data.connected` outside the `try`/`catch`. A response body of JSON `null`
  or a non-object threw an uncaught `TypeError`. Any non-object parse result
  now coalesces to `{}`, so a malformed health response is treated as "not
  connected" instead of crashing startup.

## [0.8.1] - 2026-04-16

### Fixed
- **`wifi_network_id` schema type corrected from `string` to `integer`.**
  SimpleMDM's `POST /devices/{id}/wipe` expects an unquoted integer;
  serializing as a quoted string risked a 422 from the server. Schema now
  declares `{ type: "integer", minimum: 1 }` so the MCP SDK validates the
  correct JSON shape before dispatch, and `JSON.stringify` emits
  `"wifi_network_id":42` instead of `"wifi_network_id":"42"`.

### Added
- `clear_custom_attributes` and `unassign_direct_profiles` parameters on
  `wipe_device`. Both are optional booleans (server default: `false`) and
  were already supported by SimpleMDM's endpoint but not exposed in the
  MCP surface. Now wired through `buildWipeBody` and the schema.
- Three additional tests covering the integer serialization of
  `wifi_network_id` and solo-field serialization of the two new booleans.

### Changed
- **Tool descriptions no longer include a `⚠️` warning emoji prefix.** All
  `WRITE` and `WRITE DESTRUCTIVE` tool descriptions still carry those
  literal words, and the `destructiveHint: true` annotation is unchanged,
  so MCP clients retain both structured and textual signals. The emoji was
  decorative and redundant with those two channels. 78 occurrences removed
  from `src/index.ts`.

### Verified live (2026-04-16)
- Smoke-tested the rebuilt Docker image — `tools/list` returns the full
  `wipe_device` schema with all 10 properties, `wifi_network_id` typed as
  `integer` with `minimum: 1`, and both new booleans present.
- Live-tested against a real iPad (supervised, iPadOS 26.4.1) through the
  MCP:
  - `wipe_device { return_to_service: true }` (no `wifi_network_id`) —
    `validateWipeArgs` throws before any HTTP call. Device untouched.
  - `wipe_device { preserve_data_plan: true }` with a read-only API key —
    SimpleMDM returns `403: This API Key does not have access to this
    resource.` Confirms the full request path reaches SimpleMDM and the
    error propagates cleanly. End-to-end field-name acceptance still
    requires a write-scoped key against a sandbox tenant.

## [0.8.0] - 2026-04-16

### Added
- **`wipe_device` parity with the SimpleMDM admin portal wipe dialog.** Five
  new optional parameters:
  - `preserve_data_plan` — preserves eSIM / cellular data plan (iOS).
  - `disable_activation_lock` — controls whether Activation Lock is disabled
    during wipe (iOS/macOS). Server default: `true`.
  - `disallow_proximity_setup` — suppresses Proximity Setup on the wiped
    device (iOS).
  - `return_to_service` + `wifi_network_id` — auto re-enrolls the device
    after wipe (iOS 17+/tvOS 18+). `wifi_network_id` refers to a WiFi profile
    attached to the device's assignment group. Client-side validation rejects
    `return_to_service=true` without `wifi_network_id` before the HTTP call.
  - `obliteration_behavior` — `DoNotObliterate` | `ObliterateWithWarning`
    for macOS 12+ (T2/Apple Silicon). Server default: `ObliterateWithWarning`.
- **`src/wipe.ts`** — pure-function module extracting body-building and
  validation, enabling unit tests via Node's built-in `node:test` runner.
- **`test/wipe_device.test.mjs`** — first unit tests in the repo; run with
  `npm test`.

### Changed
- `package.json`: new `test` script (`npm run build && node --test test/*.mjs`).

### Backwards compatibility
- Existing `wipe_device` calls (`device_id` ± `pin`) produce identical request
  bodies. All new parameters are optional; when omitted they are not serialized,
  so SimpleMDM applies its documented server-side defaults.

## [0.7.1] - 2026-04-15

### Changed
- **`MACOS_SUPPORT_TABLE` refreshed for macOS 26 Tahoe** (shipped 2025-09).
  All Apple Silicon Mac families bumped from 15 → 26. Four Intel models
  added/bumped to 26 (the only Intel Macs that get Tahoe): `MacPro7,`,
  `iMac20,`, `MacBookPro16,1/2/4` (16,3 explicitly capped at 15).
- **`CURRENT_SUPPORTED_OS` defaults bumped** from `{mac:15, ios:18, ipad:18}`
  to `{mac:26, ios:26, ipad:26}` to match Apple's unified year-based
  versioning introduced at WWDC25.

### Added
- Missing legacy Apple Silicon entries that use pre-`Mac{N},` naming:
  `Macmini9,` (M1 Mac mini 2020), and explicit notes on `MacBookAir10,`,
  `MacBookPro17,`, `MacBookPro18,`, `iMac21,` all bumping to 26.
- Pre-Sequoia entries the table previously omitted: `iMac14,1/2/3` (Catalina),
  `iMac14,4` (Big Sur), `iMac15,` (Big Sur), `iMac16,` (Monterey).

### Fixed
- `iMac17,` (iMac 27" Retina 5K Late 2015) max corrected from `11` (Big Sur)
  to `12` (Monterey) — Apple's official support list extends through Monterey.
- `table_last_updated` and all `_agent_hint` strings referencing `2024-11`
  bumped to `2026-04`.

## [0.7.0] - 2026-04-15

### Added
- **Response slimming on heavy list endpoints.** `list_devices`, `list_apps`,
  `list_assignment_groups`, `list_custom_configuration_profiles`, and
  `list_custom_declarations` now collapse oversized relationship arrays
  (>200 IDs) into a `count`-only summary, and strip extra per-item fields
  from kept arrays. Prevents MCP transport truncation on large fleets where
  raw payloads exceeded ~350K characters.
- **Agent hints on knowledge gaps and silent-empty results.** Several tools
  now return an `_agent_hint` field directing the AI to either look up missing
  info or warn the admin when results may be misleading:
  - `get_os_eligibility` — when Mac model identifiers are not in the built-in
    support table, hints the AI to web-search for compatibility and suggests
    setting `MAC_OS_ELIGIBILITY_OVERRIDE`.
  - `get_compliance_violators` — when devices are running a higher OS major
    than the configured baseline, prompts the AI to verify the current
    shipping OS and suggest updating `CURRENT_SUPPORTED_OS_OVERRIDE`.
  - `get_app_install_failures` — when zero failures are returned, warns that
    this may mean the `install_status` field isn't populated for the tenant
    rather than no actual failures.
  - `get_battery_health_report` — when only `battery_level` is present
    (no `battery_cycle_count` / `battery_max_capacity_pct`), warns that
    aging batteries with degraded capacity will not be flagged.
  - `get_pending_commands` — when log entries are scanned but no command
    events are paired, warns that the tenant's `/logs` endpoint may not
    surface command-level events.
- README now documents all 5 MunkiReport enrichment tools (`get_munkireport_*`)
  and the MunkiReport-related environment variables (`MUNKIREPORT_BASE_URL`,
  `MUNKIREPORT_MODULE_PREFIX`, `MUNKIREPORT_AUTH_HEADER_NAME`,
  `MUNKIREPORT_AUTH_HEADER_VALUE`, `MUNKIREPORT_COOKIE`). These tools were
  always registered but previously undocumented (removed from README in 0.3.0).

### Fixed
- `docs/aggregation-tools-roadmap.md` status and release plan updated to
  reflect 0.6.0 shipping.
- Fixed incorrect `skillOverrides` reference in roadmap doc — replaced with
  the correct Claude Code `permissions.deny` mechanism.

## [0.6.0]

### Fixed
- Server version reported via MCP `initialize` was hardcoded and would
  drift from `package.json` on every release (was reporting `0.4.0`
  while the package was at `0.5.0`). Now read from the sibling
  `package.json` at startup so it stays in sync automatically.

### Added
- Dockerfile `VERSION` build-arg, baked into the image's
  `org.opencontainers.image.version` label. Inspect via
  `docker inspect simplemdm-mcp | grep version`. Defaults to `dev`.
- **Auto-pagination on all list tools.** Every list endpoint now
  automatically fetches all pages (100 records per page) until the full
  result set is collected. No more `starting_after` / `limit` params —
  callers always get the complete list. Applies to all 16 `list_*` tools,
  plus derived tools that previously truncated at 100 records
  (`get_inactive_assignment_groups`, `get_orphaned_profiles`,
  `get_orphaned_apps`, `get_assignment_group_drift`, `get_dep_drift`,
  `get_dep_unassigned`, `get_enrollment_token_audit`, `get_unmanaged_apps`).
- **In-memory TTL cache** for all paginated list results, `collectDevices()`
  fleet iterations, and per-device `collectInstalledApps()` calls. Default
  TTL is 5 minutes, configurable via `SIMPLEMDM_CACHE_TTL_MS`. Repeated
  calls within the TTL window return instantly from cache with zero API
  calls, significantly reducing token usage and API load.
- **Automatic cache invalidation** — all 78 write tools are mapped to
  cache key prefixes. When a write succeeds, affected cache entries are
  cleared so subsequent reads return fresh data. Cross-resource
  invalidation is handled (e.g. `assign_app_to_group` invalidates both
  `/assignment_groups` and `/apps` caches).
- **Stampede protection** — concurrent identical `collectAllPages()`
  requests are deduplicated so only one fetch runs; all callers share the
  result.
- `SIMPLEMDM_CACHE_TTL_MS` env var (default `300000` / 5 min). Set to `0`
  to disable caching.

### Changed
- `get_compliance_violators` OS-lag check now uses a stable per-platform
  baseline (`CURRENT_SUPPORTED_OS`, defaults macOS 15 / iOS 18 / iPadOS 18,
  override via `CURRENT_SUPPORTED_OS_OVERRIDE` env var) instead of the
  fleet's highest observed OS. A single device on a beta or future major
  no longer skews the result for the rest of the fleet.
- `get_compliance_violators` default `max_os_major_lag` raised from 1 to
  2 (one major behind is normal during a transition window).
- `get_compliance_violators` adds `skip_os_check` boolean and
  `unsupported_lag_threshold` (default 3) — devices past Apple's typical
  support window are now labeled `os_unsupported` instead of a numeric
  `os_N_majors_behind`, making the output filterable.
- `get_compliance_violators` response now includes `baseline_supported_major`
  (the per-platform baseline used) and `failure_counts` (rollup so callers
  can act on the dominant failure type without re-iterating).

## [0.5.0]

Fleet-analytics release. Adds 28 derived/aggregation tools that iterate the
fleet to answer questions the raw SimpleMDM API can't in a single call. All
new tools are read-only and idempotent. No breaking changes — existing
`tools/list` entries, resource URIs, and prompt names are unchanged.

### Added
- 28 derived fleet-analytics tools across four maturity tiers
  (`get_top_installed_apps`, `get_app_coverage`, `get_compliance_violators`,
  `get_app_version_drift`, `get_pending_commands`, `get_dep_drift`,
  `get_os_eligibility`, and 21 more — see
  `docs/aggregation-tools-roadmap.md`).
- 4 new resources: `simplemdm://reports/{top-apps,unmanaged-apps,stale-devices,storage-health}`.
- 3 new prompts: `app-inventory-audit`, `compliance-violators-remediation`,
  `profile-coverage-remediation`.
- `SIMPLEMDM_FLEET_CONCURRENCY` env var (default 8) tuning worker count
  for fleet-iteration tools. Lower it on tenants seeing 429s.
- `MAC_OS_ELIGIBILITY_OVERRIDE` env var — JSON map of model-prefix →
  max-macOS-major to patch the built-in support table without redeploying.
- Static macOS support table (last updated 2024-11) used by
  `get_os_eligibility`.

### Changed
- `collectInstalledApps` now throws on `MAX_PAGES` exhaustion (previously
  silently truncated, producing wrong rollups in aggregations).
- `get_assignment_group_drift` rewritten from a sequential per-device loop
  into a bounded worker pool — uses the same concurrency knob as the
  other fleet tools.
- README tool count updated from 125 → 153.

### Notes
- Several Tier 1/2 tools depend on optionally-populated SimpleMDM fields
  (`install_status`, `battery_cycle_count`, `last_used_at` on enrollments,
  `current_carrier_network`, `default_assignment_profile_uuid` on dep_servers).
  They degrade gracefully (return empty) when the upstream field isn't
  populated for your tenant — verify on a sample before relying on them in
  production.
- Two tools were drafted but **not shipped** after senior-dev review:
  `get_filevault_recovery_key_audit` (no verified read endpoint) and
  `get_kernel_extension_inventory` (MDM API doesn't expose KEXTs; needs
  a MunkiReport hardware module not in this codebase). See
  `docs/aggregation-tools-roadmap.md`.

## [0.4.0]

Security-hardening and reliability release. No breaking changes for
existing callers — every `tools/list` entry, resource URI, and prompt
name is unchanged. New behavior is additive and tunable via env vars.

### Added
- Committed `.claude/settings.json` pre-approving all read-only SimpleMDM
  MCP tools and safe shell helpers for Claude Code contributors. Write
  and destructive tools still prompt per call.
- `.claude/settings.auto.example.json` — opt-in auto-mode permission profile
  for Claude Code users who want `defaultMode: "auto"` with a curated deny
  list. Denies genuine data-loss operations (`rm`, `git reset --hard`,
  `git clean -f*`, force-push, `npm publish`, `docker system prune`,
  `gh repo delete`, etc.) and SimpleMDM write tools that can impact devices
  (`wipe_device`, `delete_*`, `clear_*`). Common dev-workflow commands
  (`git commit --amend`, `git rebase`, `killall`, `docker rm`) are allowed
  — they're only dangerous when pushed, which the force-push deny still
  blocks. Template; never contains credentials.
- `CONTRIBUTING.md` section documenting the permission policy.
- Server-side input validation against each tool's declared `inputSchema`
  (required fields + primitive type checks) before dispatch.
- URL path-segment validator (`seg()`) that rejects disallowed characters
  (`/`, `?`, `#`, control chars) and `encodeURIComponent`-encodes every
  interpolated path parameter — blocks path traversal / query injection
  through tool arguments.
- Request timeouts via `AbortSignal.timeout` on all upstream calls
  (SimpleMDM, MunkiReport, Report-SimpleMDM). Tunable via
  `SIMPLEMDM_TIMEOUT_MS` / `LOCAL_APP_TIMEOUT_MS`.
- Automatic retry with exponential backoff for `429` / `5xx` responses,
  honoring `Retry-After`. Tunable via `SIMPLEMDM_MAX_RETRIES`.
- Hard cap on fleet-wide pagination (`SIMPLEMDM_MAX_PAGES`, default 200)
  to bound memory and request volume on large fleets.
- OCI labels on the published Docker image (title, description, source,
  license).

### Changed
- Dockerfile base bumped to `node:22-alpine`; image now runs as the
  non-root `node` user (`COPY --chown=node:node`, `USER node`).
- Fleet-wide device pagination consolidated behind a shared
  `paginateDevices()` async generator; removed four duplicated while-loops
  in `get_fleet_summary`, `get_security_posture`, and the
  `simplemdm://reports/enrollment` / `.../reports/filevault` resources.
- Write-tool annotation is now driven by an explicit `WRITE_TOOLS` set
  rather than a description-string emoji prefix; `readOnlyHint` can no
  longer silently flip when a description is rewritten.
- Basic-auth header pre-computed once at module load instead of on every
  request.
- Tool and resource responses are serialized as compact JSON (no
  indentation) — reduces LLM token usage.
- Top-level side effects (`process.exit`, `checkLocalApp`, `server.connect`)
  moved into a `main()` entry point; the module is now safely importable.
  `main()` catches errors and exits cleanly, and registers SIGINT/SIGTERM
  handlers that call `server.close()` before exit.
- `checkLocalApp()` now throws on misconfiguration instead of calling
  `process.exit(1)` from inside the module.

### Fixed
- **FileVault compliance resource** previously used an `os_version` regex
  that matched iOS versions (10–19) as well as macOS. It now gates strictly
  on `model_name` matching `/Mac/i`.
- **`get_device_full_profile`** no longer fetches the device record twice
  (once for the parallel call, once inside the logs closure); the promise
  is reused.
- **`list_logs` / `get_device_logs`** handler had a tautological ternary
  (`args.serial_number ?? (name === "get_device_logs" ? args.serial_number : undefined)`)
  — both branches read the same value. Replaced with the existing `qs()`
  helper.
- **MunkiReport auth fallback** previously fell back to the SimpleMDM API
  key when `MUNKIREPORT_AUTH_HEADER_VALUE` was empty. It now throws an
  explicit configuration error, so the SimpleMDM key cannot leak to the
  MunkiReport endpoint.
- `Content-Type: application/json` is now only set on requests with a body.

## [0.3.0]

### Added
- **MCP tool annotations** on every tool: `readOnlyHint`, `destructiveHint`,
  `idempotentHint`, `openWorldHint`, plus a human-friendly `title`. Reads are
  annotated read-only; writes are annotated mutations; `wipe_device`,
  `unenroll_device`, all `delete_*`, and the `clear_*` password tools are
  flagged destructive so clients can render an extra confirmation step.
- **MCP Resources** — 8 canonical report URIs served alongside tools:
  `simplemdm://fleet/summary`, `.../reports/security-posture`,
  `.../reports/os-versions`, `.../reports/enrollment`,
  `.../reports/filevault`, `.../inventory/devices`,
  `.../inventory/assignment-groups`, `.../inventory/apps`.
- **MCP Prompts** — 6 workflow templates selectable from the MCP client UI:
  `fleet-health-dashboard`, `security-audit`, `new-device-onboarding`,
  `device-offboarding`, `patch-compliance-review`, `stale-devices-cleanup`.
  Prompts with destructive steps (offboarding) do not call write tools
  without explicit user confirmation.
- **Compound tools** to reduce LLM round-trips:
  - `get_device_full_profile` — device + profiles + installed apps + users
    + recent logs in parallel (accepts device_id or serial_number).
  - `get_security_posture` — fleet-wide percentages and counts for every
    posture metric + OS-major breakdown in one call.
- Full tool catalog documentation in README (~125 tools grouped by domain).
- Setup instructions for Claude Code CLI, Codex CLI, and ChatGPT connectors.
- Rate-limit guidance and error-behavior notes.
- `LICENSE` file (MIT) at repo root.
- `.nvmrc` pinning Node 20 for local dev consistency.
- GitHub Actions CI that builds the project on push and pull requests.
- `files` allowlist in `package.json` so `npm publish` only ships runtime artifacts.
- `SECURITY.md`, `CONTRIBUTING.md`, issue templates, PR template, Dependabot config.

### Changed
- Server now advertises the `resources` and `prompts` capabilities.
- Bumped `@modelcontextprotocol/sdk` to `^1.29.0`.
- Hardened `.dockerignore` to exclude `.env`, `.env.*`, and `.claude/`.

### Removed
- README references to Report-SimpleMDM local app mode and SimpleMDM-MunkiReport
  enrichment. Server-side scaffolding remains behind undocumented env vars
  pending companion-app support.

## [0.2.0] - Prior release
- Initial public release on npm with core read tools, write gating, and Docker/npm/source install paths.
