# Fleet Inventory Reports (`/inventory`)

The **inventory** report builds a **searchable fleet inventory** straight from the
SimpleMDM API (read-only): devices, installed apps, assigned apps **and** assigned
profiles with deployment-gap detection, local users, and groups — selected by a
multi-keyword + field-filter query language, exported as CSVs plus a combined dossier in
Markdown / HTML / Word / PDF.

It is one report in the **unified TypeScript report engine** (`src/reports/`, compiled to
`dist/reports/cli.js`), exposed via the `/inventory` Claude Code skill, the
`run_inventory_report` MCP tool (spawns the CLI as a host-side subprocess, writes files),
and the in-process `generate_report` MCP tool (catalog mode `report: "inventory"`).
Siblings: [`/audit`](fleet-audit.md) (fleet security posture vs SOFA),
[`/logs-audit`](logs-audit.md) (forensic activity logs), and the
`executive-summary` report (leadership one-pager: KPIs, risk, top
recommendations — via `generate_report` with `report: "executive-summary"`).

- **Read-only**: a read-only `SIMPLEMDM_API_KEY` in `.env` is sufficient; zero writes.
- **Local-only output**: `reports/` is gitignored; exports contain live tenant data and
  are never committed.
- **Rendering**: `pandoc` for html/docx; PDF prefers WeasyPrint (A3 landscape,
  real footer page numbers) with headless-Chrome fallback — the same shared engine
  pipeline (`src/reports/engine/`) as the other two reports.

## Example prompts

In Claude Code (inside this repo), the **`/inventory`** skill maps your words to flags:

| Say this to Claude | What it runs |
|--------------------|--------------|
| *"inventory of all faculty and staff devices seen since 2025"* | `--search 'group:faculty,staff seen:>=2025-01-01'` |
| *"which MacBooks are still on macOS 14 or older, excluding loaners?"* | `--search 'type:laptop os:<15 -group:loaners'` |
| *"which devices are assigned Zoom but don't have it installed?"* | `--search 'assigned:zoom -app:zoom' --confirm-all` |
| *"Intel Macs without FileVault, seen in the last 90 days"* | `--search 'arch:intel filevault:off seen:90d'` |
| *"Macs with Remote Desktop enabled"* | `--search 'ard:on type:mac'` |
| *"devices with less than 20 GB free"* | `--search 'storage:<20'` |
| *"inventory the Library group with full app detail as a PDF"* | `--group "Library" --report-detail full --format all` |
| *"full inventory of the 5 most recently seen devices"* | `--last-seen 5 --report-detail full` |
| *"which devices haven't checked in for 90 days?"* | `--search '-seen:90d'` |
| *"FileVault on but recovery key not escrowed"* | `--search 'filevault:on recoverykey:no'` |
| *"who owns MAC address a4:83:e7…?"* | `--search 'mac:a4:83:e7*'` |
| *"a roster of the faculty and staff machines I can hand to the department"* | `--search 'devicegroup:faculty,staff' --report-style roster` |

## CLI

```bash
node dist/reports/cli.js inventory [selector] [--search '<query>'] [flags]
```

At most **one** selector; `--search` may stand alone or combine with a selector.

| Selector | Meaning |
|---|---|
| `--serial A,B,C` | specific devices (comma-separated serials) |
| `--last-seen N` | the N most recently seen devices |
| `--group "Name"` | device **or** assignment group by (case-insensitive) exact name |
| `--all --confirm-all` | whole fleet (apps/profiles/users are fetched per device — heavy) |

| Flag | Meaning |
|---|---|
| `--format csv\|md\|docx\|all` | `csv` → CSVs + summary only; `md` adds `report.md`; `docx` adds Word; `all` (default) adds HTML + PDF |
| `--report-detail summary\|table\|full` | per-device dossier tables: `summary` = facts + assigned apps/profiles tables; `table` adds the installed-apps table; `full` adds installed profiles + local users |
| `--report-style roster\|flat` | omit (default) = audit-style dossier (rollups → findings → per-device facts); `roster` = people-facing list — by-group summary with total, type/model breakdowns, then one section per device group with one row per device (model #, marketing name, year, device name, serial, **local users**, **assignment groups**, macOS, last seen); `flat` = one single table with `device_group` as a column — the spreadsheet-like hand-off view. Both roster and flat also write `report-table.csv`, a CSV twin of the report's device rows (same columns, cells, and row order; roster rows follow the section reading order with `device_group` as a column) |
| `--sort <field[:asc\|desc]>` | row order for roster/flat: `seen` `name` `serial` `model` `os` `group` `year` — e.g. `--sort seen:desc` puts the most recently seen devices first. Defaults: roster = oldest-seen first within each group; flat = device group, then last seen. (`os` sorts numerically, so 15.10 > 15.9.) To *filter* by last seen instead, use the `seen:` query field |
| `--no-apps` / `--no-profiles` / `--no-users` | skip a per-device section entirely (its CSV is skipped; a query referencing it errors). The `run_inventory_report` tool exposes `--no-users` as `no_users: true`, for example to keep usernames out of a report (see [`hide-usernames.md`](hide-usernames.md)). |
| `--raw` | write `raw/devices.json` (redacted — see Secrets) |
| `--allow-partial` | exit 0 despite failed per-device fetches (default exit 2 — see Completeness) |
| `--findings-exclude <types>` | drop comma-listed finding types from the report (noise control); excluded counts are disclosed in `summary.txt` |
| `--report-only` | write only the rendered report + `summary.txt` + `manifest.sha256` — plus `report-table.csv` for roster/flat styles; skips all data CSVs (`devices.csv`, rollups, findings, apps/profiles/users, assigned-*). Not valid with `--format csv` |
| `--out <dir>` | output directory (default `reports/inventory-YYYYMMDD-HHMMSS/`; via the `run_inventory_report` MCP tool paths resolve under the install root) |

Exit codes: `0` ok · `1` any fatal error (bad arguments/query, no devices matched,
upstream failure) · `2` partial data (transient per-device fetch failures) without
`--allow-partial`.

## The query language (`--search`)

Tokens split on whitespace; `"double quotes"` glue spaces (and protect commas) inside a
token. Bare keywords match case-insensitively across every indexed field and AND
together. `OR` joins adjacent terms; `-term` negates; `field:value` scopes a term.

Value syntax, per field kind:

- **comma-list = OR**: `group:faculty,staff` — quotes protect embedded commas:
  `model:"iMac (24-inch, M1, 2021)"` stays one alternative
- **wildcards**: `serial:C02*` (anchored glob, case-insensitive)
- **comparators** `>` `<` `>=` `<=` — numeric-aware for versions (`os:<15.5`,
  `15.10 > 15.9`), epoch-aware for dates (`seen:>=2025-01-01`), plain numeric for
  `storage:`/`battery:`
- **ranges**: `os:15.1..15.7`, `enrolled:2025-01-01..2025-06-30` (date ranges include the
  whole end day)
- **relative dates**: `seen:90d` = within the last 90 days
- **booleans**: `on/off` (also `yes/no/true/false/1/0`); a `null` posture (e.g. FileVault
  on an iPad) matches **neither** `on` nor `off`
- **app version tails**: `app:zoom<6.0.10` (name substring across name + bundle id, then
  version compare)

| Field | Kind | Notes |
|---|---|---|
| `name` `devicename` `serial` `udid` `imei` | text | identity |
| `mac` | text | matches WiFi, Bluetooth, and Ethernet MACs |
| `ip` | text | last-seen IP |
| `model` | text | matches the model identifier **and** the marketing name (SOFA feed, with a curated Apple legacy table covering pre-SOFA Macs back to 2009) |
| `type` | text | derived class: `laptop` `imac` `desktop` `ipad` `iphone` `appletv` `other`, plus `mac` (Apple-silicon model whose form factor didn't resolve). **Umbrella aliases:** `mac` / `computer` match **any** Mac form factor (laptop + imac + desktop + the `mac` bucket); `tablet`→`ipad`, `phone`/`mobile`→`iphone`, `tv`→`appletv`. An unrecognized value (e.g. `type:macbook`) is **not** silently dropped — it emits a `Query warning` on stdout and in `summary.txt`. |
| `arch` | text | `processor_architecture`. Matches `intel` for Intel Macs and `apple*` for Apple Silicon (the raw value is `Apple Silicon`, so use the `apple*` wildcard). **`arm` / `arm64` do NOT match** — that string is not what SimpleMDM returns. |
| `os` `build` | version / text | `os` compares numerically |
| `group` | text | device **and** assignment group names |
| `devicegroup` | text | device group name only (use when assignment-group matches would over-select) |
| `assignment` | text | assignment group names only |
| `assigned` | text | apps assigned via the device's assignment groups ("should have") |
| `app` | app | installed apps ("does have"), optional version tail |
| `profile` `user` | text | installed profile names; local usernames/full names |
| `seen` `enrolled` | date | absolute, relative, ranges |
| `storage` | number | GB free |
| `battery` | number | percent |
| `filevault` `recoverykey` `sip` `firewall` `supervised` `dep` `ard` `uamdm` `ddm` `activationlock` `lostmode` `firmwarelock` `recoverylock` `passcode` | bool | security/management posture (`ard` = Remote Desktop, `uamdm` = user-approved MDM, `ddm` = declarative management) |
| `status` | text | enrollment status (`enrolled`, `awaiting enrollment`, …) |
| `attr.<name>` | text | any custom attribute, e.g. `attr.xprotect_version:<5305` |

Unknown fields fail fast with the valid-field list — they are never silently treated as
keywords.

### Query planning (why scoped searches are fast)

After parsing, the query is an AND of units (a unit = one term or one OR group). A unit
is **device-level** only if *every* OR alternative is answerable from the fleet sweep
alone. The engine prefilters on the conjunction of device-level units **before** paying
any per-device API calls, then evaluates per-device units (`app:` `profile:` `user:`,
bare keywords, and any mixed-scope OR group) in a second pass. Mixed OR groups like
`group:faculty OR app:zoom` are never used to prefilter — a device outside the group
could still match via the app branch. A fleet-wide search with **no** device-level unit
must fetch per-device data for every device and therefore requires `--confirm-all`. The
engine prints its plan: `prefilter N unit(s) → M device(s); per-device pass K unit(s)`.

## Assigned vs installed

- **Assigned apps** come from assignment groups (`/assignment_groups` →
  `relationships.apps`, names resolved via `/apps`). Each row reports `installed`
  (yes/no/unknown), `managed` (is the matched installed copy MDM-managed), and
  `installed_as` (the live installed app + version that matched). Matching is a
  case-insensitive substring heuristic against installed name + bundle id — installer
  packages/scripts may legitimately read `installed: no` because they never appear in app
  inventory under their catalog name.
- **Assigned profiles** come from `/profiles` relationships, which carry **three**
  assignment paths (all verified live): `device_groups`, `groups` (= assignment groups),
  and `devices` (direct). Matching uses the exact `profile_identifier` with name-equality
  fallback, so `installed` is reliable.

## Findings

Always written to `findings.csv` (header-only when empty) and rendered in the dossier as
a rollup table plus one compact table per type:

| Type | Trigger |
|---|---|
| `assigned-app-missing` | assigned via an assignment group, no installed match |
| `assigned-profile-missing` | assigned via device group / assignment group / direct, no installed match |
| `low-storage` | < 10 GB free |
| `stale-device` | not seen in 90+ days |
| `recovery-key-missing` | FileVault on but no recovery key escrowed |
| `duplicate-name` | 2+ devices share a name |
| `os-outlier` | mac more than 1 major version behind the fleet's modal major |

## Completeness model (partial data is never silent)

Every per-device section (`apps`, `profiles`, `users`) tracks `ok` / `failed` /
`skipped` / `unavailable`. A deterministic `422 device is not enrolled` (an
unenrolled device still listed by `/devices` — no live MDM channel; retrying
never helps) is recorded as a **known limitation** (`unavailable`): disclosed in
`summary.txt`, but it does **not** mark the export PARTIAL — only transient
failures (429/5xx/network) do. When a fetch **fails**:

- query terms needing that section evaluate to **undetermined** — the device is included
  and flagged (`match_reasons` says why), never silently dropped or counted as a non-match;
- findings that depend on it are emitted with status `unknown`, never asserted;
- the device's `sections_failed` column and the dossier's ⚠ Incomplete callout say so;
- `summary.txt` lists each failure (serial, section, message) and the run **exits 2**
  unless `--allow-partial`.

`--no-apps`-style skips are deliberate exclusions, not unknowns. App-catalog/rollup
exclusions due to incomplete data are disclosed in `summary.txt` and the dossier.

### Unenrolled devices and `422 device is not enrolled`

SimpleMDM still lists a device after it unenrolls (`status: unenrolled`, empty
`enrollment_channels`), but its per-device endpoints (`/devices/<id>/users`,
`installed_apps`, `profiles`) return `422 device is not enrolled` — there is no live
MDM channel to query, and **retrying never helps**.

Since v0.31.0 the engine classifies that deterministic 422 as a **known device
limitation**, not a failure: the section is marked `unavailable`, the device stays in
the report (dependent query terms evaluate to undetermined, dependent findings to
`unknown`), and `summary.txt` discloses each one under
`Known device limitations (not failures)`. The export is **not** stamped PARTIAL and
the run exits 0 — permanently unenrolled stragglers can no longer downgrade every
whole-fleet export forever. Only **transient** errors (429/5xx/network) mark the export
PARTIAL and exit 2 (suppress with `--allow-partial`).

To exclude unenrolled records from the per-device pass entirely, scope with
`--search 'status:enrolled'` or a `seen:>=…` date filter.

## Secrets

`filevault_recovery_key`, `firmware_password`, and `recovery_lock_password` are actual
secret values in the SimpleMDM device payload. They never reach **any** output file: the
normalized record carries only booleans (`recoverykey`, `firmwarelock`, `recoverylock`),
and `--raw` dumps replace the values with `[REDACTED set=yes]`. The engine tests assert
fixture secrets appear in no output.

## Prompt cookbook

Common phrasings and what they translate to. (In Claude Code the `/inventory` skill — or
the `run_inventory_report` MCP tool — does this mapping for you.)

### Everyday inventory

| Say this | Runs |
|---|---|
| "inventory the Faculty group" | `--group "Faculty"` |
| "full inventory of the 10 most recently seen devices" | `--last-seen 10 --report-detail full` |
| "all faculty and staff devices seen since 2025" | `--search 'group:faculty,staff seen:>=2025-01-01'` |
| "which devices haven't checked in for 90 days?" | `--search '-seen:90d'` |
| "every Intel Mac still in service" | `--search 'arch:intel seen:90d'` |
| "all Macs (any form factor)" | `--search 'type:mac'` |
| "Apple Silicon Macs — e.g. eligible for an Apple-silicon-only macOS" | `--search 'type:mac arch:apple*'` |
| "all the M1 iMacs" | `--search 'model:"iMac (24-inch, M1, 2021)"'` |
| "iPads only, as a PDF" | `--search 'type:ipad' --format all` |

### Security & compliance

| Say this | Runs |
|---|---|
| "unencrypted Macs that are actively used" | `--search 'filevault:off seen:30d'` |
| "FileVault on but recovery key not escrowed" | `--search 'filevault:on recoverykey:no'` |
| "Remote Desktop enabled but no firewall" | `--search 'ard:on firewall:off'` |
| "anything still below macOS 15" | `--search 'os:<15 type:mac'` |
| "devices not enrolled through ADE/DEP" | `--search 'dep:no'` |
| "who's not on declarative management yet?" | `--search 'ddm:off'` |

### Deployment gaps & app management

| Say this | Runs |
|---|---|
| "assigned Zoom but don't have it" | `--search 'assigned:zoom -app:zoom' --confirm-all` |
| "who has Zoom older than 6.0?" | `--search 'app:zoom<6.0' --confirm-all` |
| "is the assigned software actually installed in this lab?" | `--group "<Lab>" --report-detail table` → `assigned-apps.csv` (`installed` / `managed` / `installed_as`) |
| "unmanaged copies of assigned apps" | any scope → filter `assigned-apps.csv` for `installed=yes, managed=no` |

### Lifecycle & housekeeping

| Say this | Runs |
|---|---|
| "devices running out of disk" | `--search 'storage:<20 seen:30d'` |
| "laptops with dying batteries" | `--search 'type:laptop battery:<50 seen:7d'` |
| "everything enrolled this semester" | `--search 'enrolled:2026-01-15..2026-06-10'` |
| "hardware age report" | any scope → `by-model.csv` (marketing name + release year) |

### Targeted hunts

| Say this | Runs |
|---|---|
| "who owns MAC address a4:83:e7…?" | `--search 'mac:a4:83:e7*'` (WiFi, Bluetooth, Ethernet) |
| "which device had IP 148.74.x?" | `--search 'ip:148.74.*'` |
| "serials starting C02 or FVFG, on macOS 13" | `--search 'serial:C02* OR serial:FVFG* os:13'` |

Composite phrasings translate directly: *"intel laptops without filevault seen this month,
excluding loaners"* → `arch:intel type:laptop filevault:off seen:30d -group:loaners`.

### Recipe: people-facing roster export

To produce a roster-style report ("Faculty/Staff Device Inventory" — by-group summary,
type/model breakdowns, then one compact section per device group with one row per device:
model #, marketing name, release year, device name, serial, local users, assignment
groups, macOS, last seen) — one command:

```bash
node dist/reports/cli.js inventory \
  --search 'devicegroup:faculty,staff' --report-style roster --format all
```

Add `seen:>=2026-01-01` for an "active this year" variant. Note `devicegroup:` (not
`group:`): the roster is organized by *device* group, and `group:` would also pull in
devices whose *assignment* groups happen to match the keywords. Full data still lands in
the CSVs (`devices.csv` + `users.csv`), and the same roster renders in md/html/docx/pdf.

### Quick command templates

Fill in the `<angle brackets>`; everything else is ready to paste.

```bash
# GENERAL TEMPLATE
node dist/reports/cli.js inventory \
  --search '<query>' \
  [--report-style <roster|flat>] --report-detail <summary|table|full> \
  --format <csv|md|docx|all> [--out reports/<name>]

# COMMON ─────────────────────────────────────────────────────────────────────
# Group roster (people-facing PDF/Word, sectioned by device group)
node dist/reports/cli.js inventory --search 'devicegroup:<groups>' --report-style roster --format all

# Flat one-table export (device_group as a column), most recently seen first
# — roster and flat both also write report-table.csv, the CSV twin of the report table
node dist/reports/cli.js inventory --search 'devicegroup:<groups>' --report-style flat --sort seen:desc --format all

# Full audit dossier for one group
node dist/reports/cli.js inventory --group "<Group>" --report-detail full --format all

# Most recently active devices, everything
node dist/reports/cli.js inventory --last-seen <N> --report-detail full --format all

# Stale sweep: not seen in N days
node dist/reports/cli.js inventory --search '-seen:<N>d' --format csv

# SPECIALIZED ────────────────────────────────────────────────────────────────
# Compliance pack: unencrypted + actively used (leadership-ready PDF)
node dist/reports/cli.js inventory --search 'filevault:off seen:30d' --format all

# Escrow gap: encrypted but no recovery key
node dist/reports/cli.js inventory --search 'filevault:on recoverykey:no' --format csv

# Deployment gap: assigned an app but missing it (fleet-wide per-device scan)
node dist/reports/cli.js inventory --search 'assigned:<app> -app:<app>' --confirm-all

# Refresh planning: old Intel machines still in use
node dist/reports/cli.js inventory --search 'arch:intel seen:30d os:<15' --format all

# Low disk before it bites
node dist/reports/cli.js inventory --search 'storage:<20 seen:30d' --format csv

# Forensic hunt by network identity
node dist/reports/cli.js inventory --search 'mac:<prefix>*' --format csv
node dist/reports/cli.js inventory --search 'ip:<prefix>*' --format csv

# Semester intake: everything enrolled in a window
node dist/reports/cli.js inventory --search 'enrolled:<YYYY-MM-DD>..<YYYY-MM-DD>' --report-style roster --format all
```

When `/inventory` isn't the right tool: what's *vulnerable* (CVEs, upgrade paths) →
[`/audit`](fleet-audit.md); what *happened* (activity timeline, forensic dossier) →
[`/logs-audit`](logs-audit.md).

## Output reference

See the [README section](../README.md#fleet-inventory-reports-inventory) for the
file-by-file table. Every output (summary.txt included) is SHA-256-hashed in
`manifest.sha256`. The dossier's md/html/docx/pdf are rendered from the same `report.md`,
so content is identical across formats; dossier dates are shortened to `YYYY-MM-DD` while
CSVs keep full ISO timestamps.

## Code map

The inventory report is one report in the **unified TypeScript report engine** under
`src/reports/` (compiled to `dist/reports/`):

| File | Responsibility |
|---|---|
| `src/reports/cli.ts` | CLI entrypoint (`dist/reports/cli.js`) + shared `runReport` core: guards (incl. the fleet-wide `--search` confirm gate) → flag parsing → selectors |
| `src/reports/specs/inventory.ts` · `specs/registry.ts` | the inventory report spec (sweeps → prefilter → per-device fetches → evaluate → write) wired into the registry |
| `src/reports/domain/query.ts` | pure query language: tokenizer → parser → planner → tri-state evaluator (no I/O) |
| `src/reports/domain/inventory.ts` | API-shape normalization: searchable record, model enrichment (SOFA `Models` overlaid on a curated legacy table for pre-SOFA Macs back to 2009), assignment maps |
| `src/reports/domain/inventory-render.ts` | CSV row builders, rollups, findings, markdown dossier (incl. roster/flat tables) |
| `src/reports/engine/{theme,document,dossier,extras}.ts` | shared rendering pipeline: A3/A4 theme + PDF, plus always-on bundle artifacts (`manifest.sha256`, `<dir>.zip`, and `report-table.xlsx` for roster/flat) |
| `test/golden-parity.test.mjs` + the `test/golden/inventory/` fixtures | byte-compare the engine output against committed fixtures (no network) |


## Comparing two runs (`diff`)

```bash
node dist/reports/cli.js diff reports/inventory-<older> reports/inventory-<newer>
```

Compares `devices.csv` + `findings.csv` between two run directories and writes
`diff-vs-<older>.md` into the newer one: devices added/removed, meaningful field
changes (OS, FileVault, SIP, firewall, group, supervision, …; volatile fields
like `seen_at`/battery/storage are ignored), and findings new vs resolved.
Purely local — no API calls. Also available as the `run_report_diff` MCP tool
(both paths must live under `reports/`).
