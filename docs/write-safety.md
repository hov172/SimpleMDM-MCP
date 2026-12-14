# Write Safety — Deep Dive

The write-safety layer (added in 0.36.0) makes write-enabled operation safe by
default: every one of the 87 write tools (84 SimpleMDM plus 3 MunkiReport) is risk-tiered, previewable via
`dry_run`, audit-logged, and — for the dangerous tiers — impossible to execute
in a single call. It exists so that an LLM client (or a confused human) can
never wipe, unenroll, or delete anything without an explicit second step.

## Every gate, in order

| Gate | Set by | Effect |
|---|---|---|
| `SIMPLEMDM_ALLOW_WRITES` | environment | Unset: every write is refused (87 SimpleMDM and MunkiReport tools, which is 84 SimpleMDM plus 3 MunkiReport module writes). |
| `MCP_HTTP_ALLOW_WRITES` | HTTP operator | Remote callers are read-only unless `true`. |
| `SIMPLEMDM_TOOL_ALLOWLIST` / `_DENYLIST` | environment | A tool outside the lists is hidden from `tools/list` and refused. |
| API key scope | upstream | The service answers 403 when the right is missing. |
| `dry_run: true` | caller | Returns the plan only; no API call. |
| Tier high/critical with `SIMPLEMDM_CONFIRM_MODE` on | environment + caller | A plan first, then a single-use confirm token (120 s, at most 600). |
| Audit log writable (`MCP_WRITE_AUDIT_DIR`) | environment | If the log cannot be written, high and critical writes are refused. |
| `show_secrets` | caller | Always refused over HTTP. |

**With `SIMPLEMDM_ALLOW_WRITES` unset (the default), none of this activates** —
every write tool refuses to run with "Write actions are disabled", exactly as in
earlier releases. The gate only engages once writes are deliberately enabled.

---

## Risk tiers

Every write tool carries exactly one tier, defined in
[`src/safety/tiers.ts`](../src/safety/tiers.ts) and surfaced as a
`[risk tier: X]` suffix on the tool's description. A build-failing invariant
test keeps the map complete: a write tool without a tier (or a tiered tool that
isn't registered) fails CI.

| Tier | Meaning | Confirm token? | Examples |
|---|---|---|---|
| `low` | Idempotent / trivially repeatable; no user-visible device change | No | `sync_device`, `refresh_device_inventory`, DEP syncs, MunkiReport pushes |
| `medium` | Changes management state; reversible via another API call | No | group/profile/app assignment, custom attribute values, `create_*` catalog objects |
| `high` | User-visible device impact or security-state change | **Yes** | `lock_device`, `restart_device`, `update_os`, lost-mode enable/disable, password/key rotation, `create_script_job` |
| `critical` | Irreversible or destructive | **Yes** | `wipe_device`, `unenroll_device`, `disable_activation_lock`, all `delete_*`, all `clear_*` |

The `high` and `critical` tiers carry the MCP `destructiveHint` annotation, which clients may use to show their own confirmation prompt. Low and medium writes carry no hint.

## The two-step confirm flow (high / critical)

With writes enabled and confirm mode on (the default), the first call to a
high/critical tool does **not** execute. It returns a plan:

```json
{
  "write_gate": "confirmation_required",
  "tool": "wipe_device",
  "tier": "critical",
  "args": { "device_id": "42" },
  "targets": [{ "id": "42", "name": "iPhone-42", "serial": "F2LW1234ABCD" }],
  "would_execute": "Remote wipe. Erases all data on the device. Irreversible. ...",
  "executed": false,
  "confirm_token": "3f9a…",
  "expires_at": "2026-07-29T05:02:00.000Z",
  "instructions": "…show the user what will happen and get their explicit approval…"
}
```

Re-calling the tool with the **identical arguments** plus `confirm_token`
executes it. Semantics that matter:

- **Single-use** — a token is deleted the moment it is redeemed.
- **Bound to the exact arguments** — the token wraps a SHA-256 hash of the tool
  name + canonicalized arguments (key order doesn't matter; `confirm_token` and
  `dry_run` are excluded). Change any argument and the token is rejected.
- **Expiring** — TTL defaults to 120 s (`SIMPLEMDM_CONFIRM_TTL_SECONDS`); values above 600 are capped at 600.
- **Per account** — over HTTP a token can be redeemed only by the account that asked for the plan.
  Malformed TTL values **fail closed** to 120 with a stderr warning.
- **In-memory** — a server restart clears tokens; the only consequence is
  requesting a fresh plan.
- Rejected tokens (unknown / expired / argument mismatch) return a clear error
  and are audit-logged as `blocked`; they never create MunkiReport findings.

The **execute response is the raw SimpleMDM API result** — there is no
`executed: true` wrapper. The absence of a `write_gate` field is what indicates
the write actually ran. `targets` resolve only for writes that name devices
(`device_id`/`device_ids`, first 25 resolved via a read call; unresolvable ids are flagged `unresolved: true`); other writes show `targets: []` with `args` as the
source of truth.

## What the gate does not stop

The confirm token is returned to the model that asked for it, so the gate proves a plan was shown and the same arguments were repeated, not that a person clicked anything. Text injected through a device name, a report or a script's output could steer a model through both steps. The barriers that hold are `SIMPLEMDM_ALLOW_WRITES` (off by default), `MCP_HTTP_ALLOW_WRITES` (off by default for remote callers), the tool allow and deny lists, and your MCP client's own per-call approval prompt (keep it on for write tools; `destructiveHint` is set for the high and critical tiers so clients show it). For shared remote use leave `MCP_HTTP_ALLOW_WRITES` unset. The server also tells clients to treat tool results as data, which helps but is not a guarantee. Medium and low tiers need no token, including `create_script`, `update_script` and profile assignment: deny them with `SIMPLEMDM_TOOL_DENYLIST` if a deployment should never change them.

## `dry_run`

Every write tool — any tier — accepts `dry_run: true` and returns the same plan
shape (`write_gate: "dry_run"`) without ever calling the SimpleMDM write API.
Dry runs never require or consume tokens and are audit-logged as phase
`dry_run`.

## Audit log

With confirm mode on, a high or critical plan is refused when the audit log cannot be written (bad `MCP_WRITE_AUDIT_DIR`, full disk), so the write cannot start. With `SIMPLEMDM_CONFIRM_MODE=off`, or if the log fails after the plan, the write still runs and only a stderr warning records the failed log write. Secrets in argument keys are redacted at every depth before anything is written; redaction is by key name only, so a secret inside a text value (for example a script's contents) is not masked, and every remote token holder can read the log with `get_write_audit_log`.

Every write invocation is appended to a JSONL file — one line per event:

| Field | Values / meaning |
|---|---|
| `phase` | `plan` \| `dry_run` \| `execute` \| `blocked` |
| `outcome` | `success` \| `error` \| `blocked` |
| `tool`, `tier`, `ts`, `event_id` | what, how risky, when, unique id |
| `args` | redacted — keys containing pin/password/passcode/secret/token/key/cookie/auth become `[REDACTED]` |
| `args_hash`, `token_id` | correlate a plan with its execution |
| `caller` | account name of the remote person who made the call; absent for local (stdio) use |
| `http_status`, `error`, `duration_ms` | execute-path details |

Files are daily (`audit-YYYYMMDD.jsonl`) under `MCP_WRITE_AUDIT_DIR` (default
`audit_log/`, resolved against the install root), which makes retention a
simple delete-old-files operation. The writer **never throws** — an unwritable
directory degrades to a stderr warning rather than failing the tool call.

Query it with the `get_write_audit_log` tool (filters: `since`, `tool`, `tier`,
`phase`, `outcome`, `limit`) or the `simplemdm://audit/recent-writes` resource.

**Docker:** the default directory lives inside the per-session `--rm`
container. Mount it to keep the trail: `-v "$PWD/audit_log:/app/audit_log"`
(the image pre-creates the directory for the container user; every documented
Docker example includes the mount).

## Environment variables

| Var | Default | Notes |
|---|---|---|
| `SIMPLEMDM_ALLOW_WRITES` | unset | Master switch — unset means every write refuses to run |
| `SIMPLEMDM_CONFIRM_MODE` | `on` (when writes enabled) | `off` executes high/critical directly; read per-call; `off` logs a startup stderr warning |
| `SIMPLEMDM_CONFIRM_TTL_SECONDS` | `120` | Token lifetime; malformed values fail closed to 120 |
| `MCP_WRITE_AUDIT_DIR` | `audit_log/` | JSONL audit destination |
| `MCP_HTTP_ALLOW_WRITES` | unset | HTTP transport only — remote callers are read-only unless this is `true` (on top of `SIMPLEMDM_ALLOW_WRITES`) |

## Interactions worth knowing

- **Findings middleware** — plan/dry-run/blocked paths return before the tool
  handler runs, so cache invalidation and MunkiReport auto-publish fire only on
  real executions. Gate rejections are plain client errors and never become
  fleet findings.
- **API-key scope is an independent second gate** — a read-only SimpleMDM key
  403s every write even when the server-side gate approves. Running with a
  read-only key plus `SIMPLEMDM_ALLOW_WRITES=true` is a safe way to exercise
  the gate end-to-end (plans issue, executions 403).
- **Remote (HTTP) callers are read-only by default** — with `MCP_TRANSPORT=http`,
  write tools are hidden from `tools/list` and refused on `tools/call` unless the
  operator also sets `MCP_HTTP_ALLOW_WRITES=true`; when allowed, the same gate
  (tiers, `dry_run`, confirm tokens, audit log) applies. `show_secrets` is
  refused for every remote caller regardless.
- **The 9 gated workflow prompts** walk the client through this machinery in a
  fixed order — see [`workflow-prompts.md`](workflow-prompts.md).

## Renaming devices

`update_device` (a medium-tier write) sets two different names: `name` is the label in SimpleMDM only, while `device_name` is pushed to the device itself and renames the Mac. Send only `name` for a first step. It runs without a confirm token once writes are on, so your approval is the only gate; build the `PATCH /devices/<id>` request first and check the ids. See [Device names that contain a person's name](hide-usernames.md#device-names-that-contain-a-persons-name).

## See also

- [`tools.md`](tools.md) — the Write-safety gate summary + full tool catalog
- [`workflow-prompts.md`](workflow-prompts.md) — the playbooks built on the gate
- [README — Write safety](../README.md#write-safety) — quick-start walkthrough
