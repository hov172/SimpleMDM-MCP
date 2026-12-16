# Hiding usernames from the AI

`MCP_HIDE_USERNAMES=1` keeps people's names away from Claude (or any other AI client). The server filters every tool result before it leaves: user fields become stable codes such as `user-7f3a09bc`, and nothing else is changed: device names, app and group names and free text stay as they are. Your own copies of reports keep the real names, and a small script turns codes back into names on your computer.

It is off unless you turn it on.

- [Turn it on](#turn-it-on)
- [What changes](#what-changes)
- [Reports](#reports)
- [Device names that contain a person's name](#device-names-that-contain-a-persons-name)
- [Turn codes back into names](#turn-codes-back-into-names)
- [The key](#the-key)
- [Limits](#limits)
- [Check that it works](#check-that-it-works)
- [Troubleshooting](#troubleshooting)

## Turn it on

| Setting | Meaning |
|---|---|
| `MCP_HIDE_USERNAMES` | `1` (or `true`, `on`, `yes`) turns it on. Read on every call, so a restart is the only thing needed. |
| `MCP_HIDE_USERNAMES_KEY` | Optional but recommended. Any long random string. The codes are built from it, so a fixed key keeps the same person on the same code after a restart. Without it the server makes a random key at each start and codes change every time. |
| `MCP_HIDE_USERNAMES_FILES` | Optional. `1` also writes codes (not names) into the username and full-name columns of the report files the server builds, once the report is done. Needs `MCP_HIDE_USERNAMES`. PDF and Word copies are removed, because they cannot be coded or revealed. The real names go to a private `hidden-names.txt` in the reports folder, which is never listed or downloaded, so the reveal script still works. Default: off. |

**On Fly.** Generate the key into an owner-only file first, then set both secrets from it so the key stays out of your shell history:

```bash
umask 077; openssl rand -hex 32 > reports/fly-<app>-hide-key.txt
printf 'MCP_HIDE_USERNAMES=1\nMCP_HIDE_USERNAMES_KEY="%s"\n' "$(cat reports/fly-<app>-hide-key.txt)" \
  | fly secrets import -a <app>
```

Fly restarts the app. Move the key into a password manager: Fly never shows a secret again, only a short fingerprint (`fly secrets list -a <app>`).

**On the admin page (Fly).** The **Hide usernames from Claude** card has a **Turn on** button. If no key exists it makes one and shows it once with a **Copy key** button. **Make a new key** replaces it (every code changes, so the page asks first). The key is generated on your computer, sent to Fly over stdin, and never stored, logged or readable again. The card is hidden when the page is connected to a server by URL, because it can only set Fly secrets.

**Docker.**

```bash
docker run ... -e MCP_HIDE_USERNAMES=1 -e MCP_HIDE_USERNAMES_KEY="$(cat hide-key.txt)" simplemdm-mcp:0.45.7
```

**Claude Desktop (local, stdio).** In `claude_desktop_config.json`:

```json
"env": {
  "SIMPLEMDM_API_KEY": "...",
  "MCP_HIDE_USERNAMES": "1",
  "MCP_HIDE_USERNAMES_KEY": "any-long-random-string"
}
```

To turn it off on Fly: `fly secrets unset -a <app> MCP_HIDE_USERNAMES` (or **Turn off** on the admin page). The key stays, so turning it on again gives the same codes.

## What changes

**User fields become codes.** Any string value under one of these keys (case and `_` or `-` ignored) is replaced: `username`, `full_name`, `display_name`, `email`, `user_email`, `login`, `logged_in_user`, `last_user`, `primary_user`, `assigned_to`, `owner`, and the usual directory labels: `user_full_name`, `user_display_name`, `user_login`, `login_name`, `logon_name`, `account_name`, `sAMAccountName`, `userPrincipalName`, `upn`, `last_logged_on_user`, `last_logon_user`, `console_user`, `current_user`. The same person always gets the same code, even with different capitals.

Before (what the server fetched):

```json
[{ "attributes": { "username": "jsmith", "full_name": "Jane Smith", "email": "jane@example.edu" } }]
```

After (what Claude receives):

```json
[{ "attributes": { "username": "user-7f3a09bc", "full_name": "user-c41e5d02", "email": "user-90ab3c17" } }]
```

**Only user fields are coded.** A name in any other field, in a log line, a device name or an app or group name is left as it is. The exceptions are error messages and a few report file types, where a name the server has learned is replaced (see below). Tables inside report text (Markdown, CSV and HTML) are coded by column: only a column named like a user field (`username`, `full_name`, `email`, `owner` and so on) changes.

```text
Before: | device | owner |  ->  | Jane Smith's MacBook | jsmith |
After:  | device | owner |  ->  | Jane Smith's MacBook | user-7f3a09bc |
```

A value shorter than three characters is left alone, so ordinary words survive.

**Counting still works.** Because a code is stable, Claude can say "`user-7f3a09bc` has three devices" or "these two Macs share a user".

**Error messages are cleaned too.** A learned name inside an error message is replaced by its code. Text in the `error`, `message`, `stderr` and `stdout` fields of a result is swept the same way.

**Codes in your requests turn back into names.** If you ask "show the devices for user-7f3a09bc", the server swaps the code for the real name before it runs the tool, so lookups and writes still work. Claude never sees the swap. A write tool that is given a code this server did not issue (for example one from before a restart without `MCP_HIDE_USERNAMES_KEY`) is refused, so a code is never saved as if it were a name.

## Reports

- **Reports the server builds** (inventory, audits, logs) keep the real names in their files, unless you turn on `MCP_HIDE_USERNAMES_FILES` (see below). Only what is sent back to Claude is filtered: the summary, the first part of `report.md`, and anything read with `read_report_file`.
- **Open the real report yourself** from the `reports/` folder or the download link. It never passes through Claude. Ask for the format by name: *"run the inventory report as a PDF"*.
- **`read_report_file` refuses non-text files** (PDF, Word, spreadsheets) while the setting is on, because names inside them cannot be hidden. Text and CSV files are filtered. The whole file is coded before it is paged, so every page is covered and sizes and offsets count the coded text. A text file over 8 MiB is refused; open it from the reports folder or the download link.
- **No download links while the files hold real names.** With `MCP_HIDE_USERNAMES` on and `MCP_HIDE_USERNAMES_FILES` off, `list_report_files` and the report tools list names and sizes only: no signed links and no `_all-files.tar.gz` archive, because those would hand Claude the raw files. Open the files from the `reports/` folder. With `MCP_HIDE_USERNAMES_FILES=1` the links and archive come back, as they only reach coded files.
- **Device names are not hidden.** Neither are app names, group names or any other text. Only the user fields and user columns above are coded, in what Claude sees and, with `MCP_HIDE_USERNAMES_FILES`, in the report files.
- **Coded report files (opt-in).** With `MCP_HIDE_USERNAMES_FILES=1` the server rewrites each new report's files so the **username and full-name columns** (and email, login and name-part columns) hold codes. This covers CSV and TSV files, Markdown and HTML tables, and JSON keys (a list of names under a user key too), found by their column or key name. Any other text file (`.txt`, `.log`, `.xml`, `.plist`, `.yaml`, `.mobileconfig`) and a JSON file that does not parse (for example one object per line) is swept: every name the server has learned is replaced by its code wherever it appears. A name the server has not learned stays. The names are saved to the private file before any report file is rewritten, so a failed save changes nothing. A report run that fails or times out is coded too, so it never leaves real names behind. Device names, app names and all other text are left as they are, so a device named after a person still shows that name. PDF, Word, Excel and PowerPoint files, zip and tar.gz bundles and `manifest.sha256` are removed from the folder, because they cannot be coded or revealed, and `manifest.csv` is rewritten to list only what is left, with matching sizes and hashes (other files are left alone, and a `config-backup-*` folder is never touched, because it is restore data). If coding fails, the report is not listed at all. The reveal script turns codes back into names using `hidden-names.txt`, a private file in the reports folder that is never listed, downloaded or read through `read_report_file`. Reports made before you turned it on do not change. On Fly, the admin page's **Report files** switch (in the **Hide usernames from Claude** card) sets the secret. Limit: a name written in free text, outside those columns, is not found. What Claude sees through the tools is still filtered everywhere, including inside device names.
- **A PDF that Claude writes itself** (for example *"make a PDF of this"*) contains codes, not names, because that is all Claude saw. Use the reveal script on the source text, or ask for the server's report tool instead.
- **Skip user data entirely** with `no_users: true` on the `run_inventory_report` tool (ask Claude: *"run the inventory report without users"*), or `--no-users` on the command line (`node dist/reports/cli.js inventory --no-users`). No usernames are fetched and no `users.csv` is written. A search that uses a user term then errors. Without it, the per-device `users.csv` is written to disk and filtered on its way to Claude.

## Device names that contain a person's name

Devices are often named after their owner ("Jane's MacBook"). They are left as they are, both in what Claude sees and in the report files on the server. If you do not want a person's name in a device name, rename the device (below).

**Rename devices to asset tags.** The `update_device` tool sets two things, and they are not the same:

| Field | What it changes |
|---|---|
| `name` | The display name in SimpleMDM only. Safe: nothing changes on the Mac. |
| `device_name` | The name **pushed to the device itself**, so the computer's own name changes. Rename only when you want that. |

To see what a rename would do without sending anything, build the request first: it is `PATCH /devices/<id>` with `{"name": "...", "device_name": "..."}`. Send only `name` for a first step. On Fly the server is read-only (remote callers cannot write unless `MCP_HTTP_ALLOW_WRITES=true` and `SIMPLEMDM_ALLOW_WRITES=true` are set, and the SimpleMDM key must allow writes), so renames are usually done in SimpleMDM itself or on a local server with writes on. `update_device` is a medium-tier write: it runs without a confirm token once writes are on, so your approval is the only gate. See [`write-safety.md`](write-safety.md).

## Turn codes back into names

`scripts/reveal-usernames.mjs` runs on **your** computer. It reads a text file with codes, writes a new file with the real names, and prints only a count. **Run it yourself in a terminal, not through Claude**, or the names would be shown to it.

```bash
cd SimpleMDM-MCP
npm run build                      # once; the script uses the compiled code in dist/
MCP_HIDE_USERNAMES_KEY=<the key> node scripts/reveal-usernames.mjs --in ~/Desktop/claude-report.md
```

Output:

```text
4 codes replaced, 0 codes not matched.
Wrote /Users/you/Desktop/claude-report.revealed.md (readable only by you).
```

| Flag | Meaning |
|---|---|
| `--in <file>` | Required. A plain text file: `.md .txt .csv .tsv .json .html .htm .log`. PDF and Word files are refused; reveal the source text instead. |
| `--out <file>` | Where to write. Default: next to the input, `<name>.revealed<ext>`. An existing file is never overwritten. The file is owner-only. |
| `--key-file <file>` | Read the key from a file instead of `MCP_HIDE_USERNAMES_KEY`. The 64-character line in it is used, so a file with label lines works. |
| `--reports <folder>` | Where to look for `users.csv` files. Default: `reports/` (or `MCP_REPORTS_DIR`). |
| `--names <file>` | Extra names, one per line (`#` lines ignored), for people who are in no `users.csv`. |

**Where it gets the names.** The codes are one-way, so the script rebuilds them: it takes every name from the `users.csv` files under `reports/` (run an inventory report to create one) plus your `--names` list, computes each name's code with your key, and swaps matching codes. When report files are coded, a report's own `users.csv` holds codes, so the names come from `hidden-names.txt` instead: copy it from the server into your `reports/` folder first (`fly ssh console -a <app> -C "cat /app/reports/hidden-names.txt" > reports/hidden-names.txt`), and keep it as private as the key.

**Examples.**

```bash
# the key lives in a file (the admin token file works if the server uses it as the key)
node scripts/reveal-usernames.mjs --in summary.md --key-file reports/fly-<app>-hide-key.txt

# a person who is in no report: put the names in a file, one per line
printf 'jsmith\nlroe\n' > names.txt
node scripts/reveal-usernames.mjs --in summary.md --names names.txt --key-file hide-key.txt

# choose the output path
node scripts/reveal-usernames.mjs --in notes.txt --out ~/Documents/notes-with-names.txt --key-file hide-key.txt
```

**In the Docker image.** The image carries the reveal script, so you need no Node install. Mount your reports folder (where it finds the `users.csv` files) and a work folder that holds your text file, and pass the key as an environment variable:

```bash
docker run --rm \
  -e MCP_HIDE_USERNAMES_KEY \
  -v "$PWD/reports:/app/reports" -v "$PWD:/work" \
  simplemdm-mcp node scripts/reveal-usernames.mjs --in /work/claude-report.md
# writes ./claude-report.revealed.md next to your file; prints only a count
```

Run it yourself in a terminal, not through Claude. `-e MCP_HIDE_USERNAMES_KEY` with no value passes along the variable from your shell, so the key never appears on the command line.

**"N codes not matched"** means one of: the key is not the one the server uses, or the person is in no `users.csv` and not in `--names`. Add the names and run again.

## The key

- **On Fly** it is the secret `MCP_HIDE_USERNAMES_KEY`. The server reads it into memory at startup and never writes it to disk. Fly can show only a fingerprint, so keep your own copy.
- **Keep it as private as the admin token.** Anyone with the key can test guessed names against the codes.
- **Using the admin token as the key** works (set `MCP_HIDE_USERNAMES_KEY` to the same value) and means one thing to guard, but a leak of either exposes both, and rotating the admin token changes every code. A separate key is the safer default.
- **Changing the key changes every code.** Notes, reports and chats that contain old codes can no longer be matched to people.

## Limits

- Only user fields and user columns are coded. A username written in free text, in a log line, or in a column with an unusual name (an SQL alias such as `AS "Admin Account"`) is **not** hidden, unless the server has already learned that name and the text is an error message or one of the report file types that are swept.
- Anything you type into the chat has already gone to the AI provider.
- Non-text report files cannot be filtered, so `read_report_file` refuses them.
- It is a privacy filter on results, not a guarantee. Check the output of the tools you rely on (below).

## Check that it works

1. Turn it on and let the app restart.
2. Call `get_device_users` on a Mac that has users. The `username` values should be `user-…` codes.
3. Call it on a second Mac with the same user: the same codes should appear.
4. Restart the app and call it again: the codes should be unchanged (they will be, if `MCP_HIDE_USERNAMES_KEY` is set).
5. Run `scripts/reveal-usernames.mjs` on a file containing one of the codes and confirm it counts one replacement.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| A report's device names show people's names | `no_users` does not change device names. They are hidden from Claude once the person is learned; to remove them from the files, rename the devices (see [Device names that contain a person's name](#device-names-that-contain-a-persons-name)). |
| Names still show in a device name or log line | That person has not appeared in a user field since the last restart. Call a tool that lists users (such as `get_device_users`) first, or run the inventory report (its `users.csv` is learned automatically). |
| Codes change after every restart | `MCP_HIDE_USERNAMES_KEY` is not set, so the server made a random key. Set it. |
| Codes changed after using **Make a new key** | Expected. Every code is rebuilt from the key. |
| `read_report_file` says the file is not plain text | A PDF, Word or spreadsheet file cannot be filtered. Open it yourself, or read the CSV or Markdown version. |
| The reveal script says `not matched` | Wrong key, or the person is in no `users.csv`. Pass `--names`. |
| The reveal script says the compiled code is missing | Run `npm run build` first. |
| The admin page has no Hide usernames card | The page is connected to a server by URL. Start it for a Fly app (`FLY_APP=<app>`). |
