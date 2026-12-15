# Tools

The server registers **205 tools** in its static registry: 142 SimpleMDM API tools, 31 derived fleet-analytics tools, 16 MunkiReport tools and 16 Apple schema helper tools. Reads are always available; writes require `SIMPLEMDM_ALLOW_WRITES=true`. Every tool ships with MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`) so compatible clients can render the correct confirmation UI.

## Write-safety gate

Every write tool carries a risk tier (`low` / `medium` / `high` / `critical`, shown as a
`[risk tier: X]` suffix on the tool description; the map lives in
[`src/safety/tiers.ts`](../src/safety/tiers.ts)) and accepts two extra optional parameters:

- **`dry_run: true`** — returns a plan of what would change (targets, tier, redacted args)
  without calling the SimpleMDM write API. Works on every write tool, any tier.
- **`confirm_token`** — high/critical tools do **not** execute on first call; they return a
  plan with a single-use token bound to the exact arguments. Re-call with identical
  arguments plus `confirm_token` to execute. Low/medium tiers execute directly.

Over the HTTP transport, remote callers are read-only (write tools are hidden from `tools/list` and refused) unless the operator sets `MCP_HTTP_ALLOW_WRITES=true`, and `show_secrets` is always refused for remote callers.

Every write invocation (plan / dry_run / execute / blocked) is appended to a JSONL audit
log (`MCP_WRITE_AUDIT_DIR`, default `audit_log/`) queryable via `get_write_audit_log`.
Related env vars: `SIMPLEMDM_CONFIRM_MODE` (default `on` when writes are enabled; `off`
executes directly and logs a startup stderr warning) and `SIMPLEMDM_CONFIRM_TTL_SECONDS`
(default `120`, malformed values fail closed). Deep dive: [`write-safety.md`](write-safety.md);
quick walkthrough with a `wipe_device` example: [README — Write safety](../README.md#write-safety).

## Read tools (always available)

**Account & fleet**
| Tool | Description |
|------|-------------|
| `get_account` | Account info: name, App Store country, subscription license counts |
| `get_fleet_summary` | Total devices, enrolled/unenrolled, posture counts, OS breakdown |
| `get_device_full_profile` | **Compound** — device + profiles + installed apps + users + recent logs in parallel (device_id or serial_number) |
| `get_security_posture` | **Compound** — fleet-wide percentages for supervised, DEP, FileVault, firmware/recovery lock, activation lock, UAMDM, passcode compliance |
| `get_api_coverage` | Static introspection: tool counts exposed by capability area (no API call — reads the registered tool list) |
| `check_for_update` | Compare the running server version against the latest GitHub release; reports `update_available` + the host-side upgrade steps (the container cannot self-update) |
| `run_fleet_audit` | Run the SOFA macOS security audit via the unified report engine CLI (`node dist/reports/cli.js audit`) as a host-side subprocess; writes CSV/md/html/docx/pdf to `reports/` and returns a text summary. Relative output paths resolve under the installed package root. Supports `page_size: a3\|a4`. Optional: `publish` (boolean) and `scan_id` (string) to push audit findings to MunkiReport in the same call. |
| `run_device_logs_audit` | Run the forensic device-logs audit via the unified report engine CLI (`node dist/reports/cli.js logs`) as a host-side subprocess; writes dossiers + CSVs to `reports/` and returns a text summary. Relative output paths resolve under the installed package root |
| `run_inventory_report` | Run the searchable fleet inventory report via the unified report engine CLI (`node dist/reports/cli.js inventory`) as a host-side subprocess; writes CSVs + a md/html/docx/pdf dossier to `reports/` and returns a text summary. Relative output paths resolve under the installed package root Option `no_users: true` skips the per-device user accounts, so no usernames are fetched and no `users.csv` is written (see [`hide-usernames.md`](hide-usernames.md)). |
| `run_report_diff` | Compare two local inventory report run dirs (both under the install root's `reports/`): devices added/removed, meaningful field changes, findings new vs resolved; writes `diff-vs-<before>.md` into the after dir. Purely local — no API calls |
| `run_config_backup` | Disaster-recovery export: downloads every custom profile's mobileconfig + custom declarations, plus scripts/groups/attributes records, with a sha256 manifest, to `reports/config-backup-<ts>/` under the installed package root |
| `generate_report` | Generate a fleet dossier **in-process** (audit/inventory/logs/executive-summary) and return `WriteResult` metadata (out_dir + per-file sha256). Relative output paths resolve under the installed package root. Two modes: catalog (`report` + `scope`, same registry as the CLI) or dynamic (`spec`, a declarative report rendered in the house style over a chosen data adapter) |
| `list_report_files` | List the report files the server has written (newest first, with sizes and free disk space). Over HTTP each file also gets a short-lived signed download link. |
| `read_report_file` | Read one report file in pages through the normal tool channel: text as text, anything else (docx, pdf, archives) as base64. Call again with `offset` = the previous `next_offset` until it is null. `length` sets bytes per page (default 60000, max 200000). |

**Apple schema helpers**

See [Apple Schema Helpers](apple-schema-helpers.md) for the end-to-end workflow: search Apple's local schema cache, validate/build a payload, then create the SimpleMDM custom profile or declaration. See [Apple Device Management Schema Cache](../data/apple-device-management/README.md) for cache refresh and fixture-sync details.

| Tool | Description |
|------|-------------|
| `search_apple_device_management_schemas` | Search the local Apple `device-management` schema cache for profile payloads and DDM declarations |
| `get_apple_device_management_schema` | Get required keys, enum values, platforms, availability, and source path for one Apple payload/declaration identifier |
| `validate_apple_payload` | Validate a profile payload or DDM declaration payload object before creating a SimpleMDM custom profile/declaration |
| `build_mobileconfig` | Build `.mobileconfig` XML from one or more validated Apple profile payload objects |
| `build_custom_declaration_payload` | Build declaration JSON from a validated DDM declaration payload |
| `build_wifi_profile_payload` | Build a validated `com.apple.wifi.managed` payload |
| `build_firewall_profile_payload` | Build a validated macOS firewall payload |
| `build_passcode_profile_payload` | Build a validated passcode policy payload |
| `build_software_update_settings_declaration` | Build a validated DDM software update settings declaration |
| `build_restrictions_profile_payload` | Build a validated restrictions payload |
| `build_scep_profile_payload` | Build a validated SCEP payload with nested `PayloadContent` |
| `build_certificate_profile_payload` | Build a validated root certificate payload |
| `build_vpn_profile_payload` | Build a validated VPN payload |
| `build_webclip_profile_payload` | Build a validated web clip payload |
| `build_content_filter_profile_payload` | Build a validated content filter payload |
| `build_filevault_escrow_profile_payload` | Build a validated FileVault escrow payload |

**Devices**
| Tool | Description |
|------|-------------|
| `list_devices` | Search/filter devices by name, serial, UDID, IMEI, MAC (auto-paginates). Args: `search`, `include_awaiting_enrollment`, `fields` (return only these attributes; id and type are kept), `limit` (max devices; `has_more` is set when truncated), `show_secrets` (needs the Device Secrets permission; refused for remote callers) |
| `get_device` | Full device detail — hardware, OS, posture, battery, storage. `show_secrets: true` includes FileVault key, firmware/recovery-lock passwords, Activation Lock bypass codes, admin passwords, lock/erase PINs (Device Secrets permission required) |
| `get_activation_lock_status` | Whether Activation Lock is enabled on a device (`is_activation_lock_enabled`), with the device `name`, `serial_number`, supervision, and DEP status |
| `get_device_profiles` | Installed configuration profiles on a device |
| `get_device_installed_apps` | Installed apps with managed/unmanaged state |
| `get_device_users` | User accounts on a device (macOS) |
| `get_device_logs` | MDM command logs for a device by serial |
| `list_device_groups` | Legacy device groups |
| `get_device_group` | Detail for a legacy device group |

**Apps**
| Tool | Description |
|------|-------------|
| `list_apps` | Full app catalog (App Store, enterprise, shared) |
| `get_app` | Single app detail |
| `list_app_installs` | Install records for an app across the fleet |
| `get_installed_app` | Detail for a specific installed-app record |
| `list_managed_app_configs` | Managed app configurations |
| `get_managed_app_config_templates` | Retrieve managed app configuration templates (Chrome, Zoom, Teams) |

**Profiles & declarations**
| Tool | Description |
|------|-------------|
| `list_profiles` | All profiles |
| `get_profile` | Single profile detail |
| `list_custom_configuration_profiles` | Custom `.mobileconfig` profiles |
| `download_custom_configuration_profile` | Download the actual mobileconfig XML of a custom profile (list/get return metadata only) |
| `download_custom_declaration` | Download the raw content of a custom DDM declaration |
| `list_custom_declarations` | DDM declarations |
| `get_custom_declaration` | Single DDM declaration detail |

**Assignment groups**
| Tool | Description |
|------|-------------|
| `list_assignment_groups` | All assignment groups |
| `get_assignment_group` | Group detail including apps/devices/profiles |

**Custom attributes**
| Tool | Description |
|------|-------------|
| `list_custom_attributes` | All custom attributes |
| `get_custom_attribute` | Single attribute definition |
| `get_device_attribute_values` | Attribute values set on a device |
| `get_group_attribute_values` | Attribute values set on a group |

**Scripts**
| Tool | Description |
|------|-------------|
| `list_scripts` | Script library |
| `get_script` | Single script detail |
| `list_script_jobs` | Script jobs, filterable by status |
| `get_script_job` | Single script job detail |

**Enrollment & DEP**
| Tool | Description |
|------|-------------|
| `list_enrollments` | Active enrollment configs |
| `get_enrollment` | Single enrollment detail |
| `list_dep_servers` | Registered DEP/ABM servers |
| `get_dep_server` | Single DEP server detail |
| `list_dep_devices` | DEP devices for a server |
| `get_dep_device` | Single DEP device detail |
| `get_dep_device_status` | Search for a DEP device by serial across all DEP servers |

**Logs & certificates**
| Tool | Description |
|------|-------------|
| `list_logs` | Account-wide audit logs |
| `get_log` | Single log entry |
| `get_push_certificate` | APNs push certificate info |
| `get_signed_csr` | Signed CSR for push certificate renewal |
| `verify_webhook_payload` | Validate incoming SimpleMDM webhook JSON payload schema |

**Fleet analytics (derived — iterate the fleet)**

These tools answer questions the raw API can't in a single call. They iterate every enrolled device under a bounded worker pool (`SIMPLEMDM_FLEET_CONCURRENCY`, default 8). Slow on large fleets but bounded; results are cached in-memory with a configurable TTL (default 5 min, see `SIMPLEMDM_CACHE_TTL_MS`). Full per-tool reference: [`aggregation-tools-roadmap.md`](aggregation-tools-roadmap.md).

| Tool | Description |
|------|-------------|
| `get_top_installed_apps` | Apps ranked by install count across the fleet |
| `get_app_coverage` | For one bundle ID: install pct + list of devices missing it |
| `get_app_version_drift` | Version distribution + per-device rows for one bundle ID |
| `get_app_install_failures` | Devices where managed app pushes failed (sparse if `install_status` not populated). Returns `_agent_hint` when zero failures may indicate missing data rather than no problems. |
| `get_apps_by_publisher` | Top installs grouped by publisher prefix |
| `get_app_size_footprint` | Fleet-wide storage cost per app |
| `get_unmanaged_apps` | Apps installed on the fleet but not in the SimpleMDM catalog (shadow IT) |
| `get_compliance_violators` | Single call returning enrolled devices failing one or more checks. Returns `_agent_hint` when the OS baseline appears stale (devices running a higher major than the configured baseline). |
| `get_devices_missing_profile` | Coverage check for a configuration profile |
| `get_assignment_group_drift` | Devices whose installed apps diverge from their group's assigned set |
| `get_stale_devices` | Enrolled devices not seen in N days. Devices with no `last_seen_at` are counted in `never_seen_count`, not in `stale_count` or `devices` |
| `get_recently_enrolled` | Devices enrolled in the last N days |
| `get_lost_mode_devices` | Devices currently in lost mode + last known location |
| `get_storage_health` | Devices with low disk and/or low battery |
| `get_battery_health_report` | Battery rollup (level + cycle/capacity flags when populated). Returns `_agent_hint` when only level data is available, warning that aging batteries may be missed. |
| `get_network_summary` | Wi-Fi MAC, ethernet MACs, last IP, carrier breakdown |
| `get_user_attribution` | Device → primary user mapping via custom attribute |
| `get_os_eligibility` | Mac model → max supported macOS major (static table last updated 2026-12 for macOS 27, which supports Apple silicon only; re-check it against Apple's current list, or patch it with `MAC_OS_ELIGIBILITY_OVERRIDE`). Returns `_agent_hint` when unknown models are found, directing the AI to web-search for compatibility info. |
| `get_inactive_assignment_groups` | Assignment groups with zero devices |
| `get_orphaned_profiles` | Profiles not attached to any assignment group |
| `get_orphaned_apps` | Catalog apps not attached to any assignment group |
| `get_dep_unassigned` | DEP devices not yet mapped to a SimpleMDM enrollment |
| `get_dep_drift` | DEP devices whose `profile_uuid` ≠ their dep_server's default |
| `get_pending_commands` | MDM commands sent but not acknowledged in N hours. Returns `_agent_hint` when the logs API isn't surfacing command events for the tenant. |
| `get_supervision_drift` | DEP-enrolled devices that lost supervision |
| `get_device_user_count_outliers` | Macs with unusually many local user accounts |
| `get_certificate_expiration_audit` | APNs push cert renewal warning bands |
| `get_dep_token_audit` | DEP server token renewal warning bands + sync-stale flag |
| `get_enrollment_token_audit` | Stale enrollment URLs (no use in N days) |
| `recommend_fixes` | Prioritized fleet recommendations derived from the certificate, DEP token, compliance, and stale-device audits; each item names the gated workflow prompt or manual step that fixes it |
| `get_write_audit_log` | Query the local write-audit log (JSONL) with filters for since/tool/tier/phase/outcome |

**MunkiReport enrichment (require MunkiReport configuration)**

These tools query a [MunkiReport](https://github.com/munkireport/munkireport-php) instance running the **[SimpleMDM-MunkiReport module](https://github.com/hov172/SimpleMDM-MunkiReport)** — the module provides the `/module/simplemdm/…` routes these tools call (the server's default `MUNKIREPORT_MODULE_PREFIX` is `/module/simplemdm`); a vanilla MunkiReport without it returns 404 for every call. Two of the tools surface **cross-module data** the module aggregates from *other* installed MunkiReport modules (verified in the module source): `get_munkireport_supplemental_overview` (built-in sources: `filevault_status`, `findmymac`, `warranty`/AppleCare, `profile`, `managedinstalls`, plus auto-discovery of any serial-keyed third-party module table) and `get_munkireport_apple_care` (the `warranty` module's table). Sources whose module isn't installed degrade to zeros, never errors. The other tools return the module's own SimpleMDM-synced data, sync telemetry, and MCP findings.

**Setup**: see [MunkiReport Setup](../README.md#munkireport-setup) in the main README for the short version. The details below explain the routes and edge cases:

- The module must be installed in your MunkiReport instance.
- Set `MUNKIREPORT_BASE_URL` to the instance root and leave `MUNKIREPORT_MODULE_PREFIX` at `/module/simplemdm` unless your install is customized.
- Use `MUNKIREPORT_AUTH_HEADER_NAME=X-SIMPLEMDM-API-KEY` plus `MUNKIREPORT_AUTH_HEADER_VALUE=<the module's SimpleMDM API key>` when the module supports token auth.
- Keep `MUNKIREPORT_COOKIE` available for the admin-session tools (`request_munkireport_sync`, `refresh_munkireport_supplemental`, and the supplemental-status / client-facts / runner-status reads).
- If a call returns MunkiReport's `Authenticate first.` page, the auth header or cookie is wrong.


**Deliberately not exposed** (present in the module, excluded here by design): `run_script` (executes commands on the MunkiReport server — blast radius out of proportion to MCP value), `clear_sync_runs` (destroys run history), the `api_devices` device-action passthrough (duplicates this server's own SimpleMDM write tools and would blur which API key acted), `save_config` (module config writes, including secrets), and the sync-runner `ingest`/`ingest_resources`/`ingest_commands`/`ingest_client_facts`/`webhook` endpoints (this server is not the module's sync runner — the one ingest it does use is `ingest_mcp_findings`, purpose-built for `push_munkireport_findings`). Note for module operators: the module accepts its **SimpleMDM API key as the sync token** for `save_config` — treat that key accordingly.
 Configure via `MUNKIREPORT_BASE_URL` and auth env vars (see [Environment variables](../README.md#environment-variables)), or via the optional [Report-SimpleMDM](https://github.com/hov172/Report-SimpleMDM) local app bridge (`LOCAL_APP_MODE=true` with `LOCAL_APP_BASE_URL` and `LOCAL_APP_TOKEN`; `LOCAL_APP_TIMEOUT_MS` sets its timeout).

| Tool | Description |
|------|-------------|
| `get_munkireport_sync_health` | Sync health telemetry from the MunkiReport simplemdm module |
| `get_munkireport_compliance` | Fleet compliance stats from the MunkiReport simplemdm module |
| `get_munkireport_device_resources` | Per-device connected-resource context (by serial number) |
| `get_munkireport_apple_care` | AppleCare coverage stats from the MunkiReport module |
| `get_munkireport_supplemental_overview` | Supplemental fleet overview from the MunkiReport module |
| `get_munkireport_alerts` | Alert/regression EVENTS (13 built-in types + custom rules, severity-filterable) — needs the module's `get_events` route (2026-07-07 build+) |
| `get_munkireport_command_status` | MDM command status distribution from the module's command mirror — no SimpleMDM API equivalent exists |
| `get_munkireport_dashboard_trend` | Daily fleet trend snapshots up to 180 days — historical data the API cannot provide |
| `get_munkireport_supplemental_data` | Per-device cross-module detail (all enrichment sources + client facts, with freshness) |
| `get_munkireport_supplemental_status` | Fleet enrichment health: stale/refresh_failed per source (admin session) |
| `get_munkireport_client_facts` | Option-B endpoint-local facts for one device (admin session) |
| `get_munkireport_runner_status` | Sync runner/cron/Python operational status — the "syncs silently stopped" warning surface (admin session) |
| `request_munkireport_sync` | Module: write — queue a mirror sync run (admin session; acts on the module, never SimpleMDM) |
| `refresh_munkireport_supplemental` | Module: write — recompute cross-module summaries, one device or fleet-wide (admin session) |
| `push_munkireport_findings` | Module: write — push MCP-computed findings (CVE exposure, audit deltas, …) into MunkiReport's MCP Findings widget; sync-token auth, no session needed (module 2026-07-07+ build). Accepts optional `scan_id` to group findings by audit run; findings items may include `category` to classify finding types. This is also the ingest path used by the opt-in [findings auto-publish middleware](findings-middleware.md), which can call it automatically instead of requiring an explicit push. |
| `get_munkireport_mcp_findings` | Read back MCP-pushed findings with per-severity totals |

The three *Module: write* rows above are write tools and need `SIMPLEMDM_ALLOW_WRITES=true`, like the tools under Write tools.

## Write tools (require `SIMPLEMDM_ALLOW_WRITES=true`)

Each write's risk tier (low, medium, high, critical) is defined in `src/safety/tiers.ts`. The destructive marker on a row is exactly the critical tier (17 SimpleMDM tools); high-tier tools such as `lock_device`, `update_os` and the `rotate_*` tools carry no marker here but do carry the `destructiveHint` annotation and need a confirm token.

All tools below modify fleet state. The API permission column tells you what the SimpleMDM API key must be scoped to.

**Device actions**
| Tool | API Permission |
|------|---------------|
| `lock_device` — send the lock MDM command; optional `message` and 6-digit macOS `pin` | Devices: write |
| `sync_device` | Devices: write |
| `restart_device` | Devices: write |
| `shutdown_device` | Devices: write |
| `wipe_device` ⚠️ destructive | Devices: write — supports `preserve_data_plan`, `disable_activation_lock`, `disallow_proximity_setup`, `return_to_service` (+ integer `wifi_network_id`), `obliteration_behavior`, `clear_custom_attributes`, `unassign_direct_profiles`, `preserve_managed_apps` (iOS 17+ — keeps managed apps installed through a wipe) |
| `refresh_device_inventory` | Devices: write — request a device info + app inventory refresh (`POST /devices/{id}/refresh`; SimpleMDM throttles per device; needs the API-key refresh scope) |
| `disable_activation_lock` ⚠️ destructive | Devices: write — disable Activation Lock WITHOUT wiping (`POST /devices/{id}/disable_activation_lock`; needs the API-key write scope) |
| `push_message` | Devices: write — send a message (max 225 chars) via the SimpleMDM mobile app (`POST /devices/{id}/push_message`) |
| `unenroll_device` ⚠️ destructive | Devices: write |
| `update_os` | Devices: write |
| `set_time_zone` | Devices: write |
| `enable_lost_mode` / `disable_lost_mode` | Devices: write |
| `play_lost_mode_sound` / `update_lost_mode_location` | Devices: write |
| `enable_remote_desktop` / `disable_remote_desktop` | Devices: write |
| `enable_bluetooth` / `disable_bluetooth` | Devices: write |
| `clear_passcode` ⚠️ destructive | Devices: write |
| `clear_restrictions_password` ⚠️ destructive | Devices: write |
| `clear_firmware_password` ⚠️ destructive / `rotate_firmware_password` | Devices: write |
| `clear_recovery_lock_password` ⚠️ destructive / `rotate_recovery_lock_password` | Devices: write |
| `rotate_filevault_recovery_key` | Devices: write |
| `rotate_admin_password` / `set_admin_password` | Devices: write |
| `refresh_cellular_plans` | Devices: write — refresh a device's cellular/eSIM plans from the carrier's eSIM server (requires `esim_server_url`) |

> **Notes on Device actions:**
> - `wipe_device` covers the full "advanced wipe" feature set (sometimes referenced as `wipe_device_advanced` in the SimpleMDM spec). All advanced parameters — `return_to_service`, `wifi_network_id`, `obliteration_behavior`, `preserve_managed_apps`, and the rest — are accepted by the single `wipe_device` tool; no separate advanced-wipe tool is needed.
> - **Disabling Activation Lock** can be done two ways: the standalone `disable_activation_lock` tool (`POST /devices/{id}/disable_activation_lock` — verified live 2026-07-06; requires the API key's write scope, 403 otherwise), or the `disable_activation_lock` *parameter* on `wipe_device` (cleared during a wipe). Use `get_activation_lock_status` to check current state.
> - **Sending a device message** IS available via `push_message` (`POST /devices/{id}/push_message`, max 225 chars, delivered through the SimpleMDM mobile app; verified live 2026-07-06). Only the previously guessed endpoint name `send_message` was wrong — hence the earlier removal and the 0.31.0 reinstatement.
> - **Device secrets (`show_secrets`)**: SimpleMDM gates `filevault_recovery_key`, `firmware_password`, `recovery_lock_password`, `activation_lock_bypass_codes`, `admin_passwords`, `device_lock_pins`, and `device_erase_pins` behind a **Device Secrets** API key permission plus a `show_secrets` request argument. `list_devices` and `get_device` forward it. New keys default to hiding secrets; keys created before the change keep returning them.
> - **Binary Restriction / App Privacy Permissions**: SimpleMDM's console profiles for these are built-in profiles (assign by ID via `assign_profile_to_group` / `assign_profile_to_device`). The underlying Apple declaration is `com.apple.configuration.app.settings` (OS **27+**, supervised): binary allow/deny rules live under `Allowed.AllowedBinaries` / `Allowed.DeniedBinaries` (match on `CDHash`, `SigningID`, `TeamID`, `PathPrefix`, `SigningState`; `AlwaysAllowManagedApps` guards the allow list) and app privacy defaults under `Privacy.PermissionDefaults`. It is in the schema cache, so `build_custom_declaration_payload` validates it and `create_custom_declaration` delivers it. Allow mode is aggressive — test on one device first.
> - **Safari Bookmarks**: SimpleMDM has no bookmarks-specific endpoint. Managed Safari bookmarks are an Apple **Declarative Device Management** configuration (`com.apple.configuration.safari.bookmarks`, iOS/macOS/visionOS **26+**). The `create_safari_bookmarks_declaration` tool builds that declaration from a simple `{title, url}` / nested-`folder` tree and delivers it via SimpleMDM's `/custom_declarations` API. Assign the resulting declaration to devices or groups to deploy.

**Device CRUD**
| Tool | API Permission |
|------|---------------|
| `create_device` (optional `group_id`) | Devices: write |
| `update_device` | Devices: write |
| `delete_device` ⚠️ destructive | Devices: write |
| `delete_device_user` ⚠️ destructive | Devices: write |

**Apps**
| Tool | API Permission |
|------|---------------|
| `create_app` · `update_app` · `delete_app` ⚠️ destructive | Apps: write |
| `uninstall_app` | Apps: write |
| `update_installed_app` | Apps: write |
| `request_app_management` | Apps: write |
| `create_managed_app_config` · `delete_managed_app_config` ⚠️ destructive | Apps: write |
| `push_managed_app_configs` | Apps: write |
| `set_managed_app_config_schema` | Apps: write — Configure multiple options (diff and write) and push |

**Profiles**
| Tool | API Permission |
|------|---------------|
| `assign_profile_to_device` / `unassign_profile_from_device` | Profiles: write |
| `assign_custom_profile_to_device` / `unassign_custom_profile_from_device` | Profiles: write |
| `create_custom_configuration_profile` · `update_custom_configuration_profile` · `delete_custom_configuration_profile` ⚠️ destructive | Profiles: write |

**Declarations (DDM)**
| Tool | API Permission |
|------|---------------|
| `assign_declaration_to_device` / `unassign_declaration_from_device` | Profiles: write |
| `create_custom_declaration` · `update_custom_declaration` · `delete_custom_declaration` ⚠️ destructive | Profiles: write — `create`/`update` accept optional `declaration_type` plus JSON `payload` |
| `create_safari_bookmarks_declaration` | Profiles: write — push managed Safari bookmarks (DDM; iOS/macOS/visionOS 26+) |

**Assignment groups**
| Tool | API Permission |
|------|---------------|
| `create_assignment_group` · `update_assignment_group` · `delete_assignment_group` ⚠️ destructive | Assignment Groups: write |
| `clone_assignment_group` | Assignment Groups: write |
| `assign_device_to_group` / `unassign_device_from_group` | Assignment Groups: write |
| `assign_app_to_group` / `unassign_app_from_group` | Assignment Groups: write |
| `assign_profile_to_group` / `unassign_profile_from_group` | Assignment Groups: write |
| `update_apps_in_group` · `push_apps_to_group` · `sync_profiles_in_group` | Assignment Groups: write |

**Custom attributes**
| Tool | API Permission |
|------|---------------|
| `create_custom_attribute` · `update_custom_attribute` · `delete_custom_attribute` ⚠️ destructive | Attributes: write |
| `set_device_attribute_value` · `set_group_attribute_value` | Attributes: write |
| `set_attribute_for_multiple_devices` | Attributes: write |

**Scripts**
| Tool | API Permission |
|------|---------------|
| `create_script` · `update_script` · `delete_script` ⚠️ destructive | Scripts: write |
| `create_script_job` · `cancel_script_job` | Scripts: write |

**Enrollment & DEP**
| Tool | API Permission |
|------|---------------|
| `delete_enrollment` ⚠️ destructive | Enrollment: write |
| `send_enrollment_invitation` | Enrollment: write |
| `sync_dep_server` | Enrollment: write |

**Account**
| Tool | API Permission |
|------|---------------|
| `update_account` | Account: write |

## Choosing which tools to expose

By default every tool is offered. Two settings trim the list. Both take comma-separated tool names, and `*` stands for any run of
characters. Every tool name is in [`tool-names.md`](tool-names.md).

| Setting | Effect |
|---|---|
| `SIMPLEMDM_TOOL_ALLOWLIST` | Only these tools are offered. Empty or unset means all tools. |
| `SIMPLEMDM_TOOL_DENYLIST` | These tools are hidden. If a tool is in both lists, **the deny list wins**. |

How it behaves:

- A hidden tool is left out of the tool list, and a call to it is refused with "not exposed by this server".
- The lists apply to everyone who connects to the server. Giving different people different tools needs a separate server.
- Names are case-sensitive, and spaces around commas are ignored. `*` is the only wildcard: no regular expressions.
- A pattern that matches no tool is accepted, not rejected. The server only logs it at startup, so a typo hides every tool you
  meant to allow. Check the log after you change a list. An allow list made only of commas or spaces counts as empty, so every
  tool is exposed, and the server says so.
- The lists are read when the server starts. Restart it (for Docker, `docker restart <name>`) after a change.
- Turning writes off does not shorten the tool list in a local (stdio) session: write tools are still listed, and a call is refused.
  Over HTTP they are left out unless `MCP_HTTP_ALLOW_WRITES=true`. To remove them from the list, use one of these settings.
- For the admin page's tool lists card, see [`fly-deploy.md`](fly-deploy.md).

### Check that it worked

- **Startup log:** when a list hides anything, the server prints `[tool-allowlist] exposing N of 205 tools`, and, if any pattern
  matched nothing, `patterns matching nothing: ...`.
- **Admin page:** Server settings shows how many tools are exposed out of the total, and the current allow and deny lists.

### Examples

Set these in `.env`, in your client's `env` block, as `-e` flags for Docker, or in `fly.toml`.

```
# Hide the 16 MunkiReport tools: 189 of 205 remain
SIMPLEMDM_TOOL_DENYLIST=*munkireport*
```

```
# Only the get_ and list_ tools, which never write: 91 tools
SIMPLEMDM_TOOL_ALLOWLIST=get_*,list_*
```

```
# Hide the 13 build_ tools that make profile and declaration payloads: 192 of 205 remain
SIMPLEMDM_TOOL_DENYLIST=build_*
```

### Starter sets

Read-only sets for common jobs. They are starting points: add or remove names to suit your setup.

Fleet overview (7 tools):

```
SIMPLEMDM_TOOL_ALLOWLIST=get_fleet_summary,list_devices,get_device,get_stale_devices,get_security_posture,get_compliance_violators,get_recently_enrolled
```

Apps (7 tools):

```
SIMPLEMDM_TOOL_ALLOWLIST=list_apps,get_app,get_app_coverage,get_unmanaged_apps,get_top_installed_apps,get_app_version_drift,get_device_installed_apps
```

Security and tokens (7 tools):

```
SIMPLEMDM_TOOL_ALLOWLIST=get_security_posture,get_compliance_violators,get_certificate_expiration_audit,get_dep_token_audit,get_enrollment_token_audit,get_activation_lock_status,get_lost_mode_devices
```

The examples and starter sets in this section are checked by `test/toolNamesDoc.test.mjs`.

## MCP resources (15)

Read-only `simplemdm://` URIs for clients that support MCP resources — each delegates to
the corresponding tool: `fleet/summary`, `reports/security-posture`, `reports/os-versions`,
`reports/enrollment`, `reports/filevault`, `inventory/devices`,
`inventory/assignment-groups`, `inventory/apps`, `reports/top-apps`,
`reports/unmanaged-apps`, `reports/stale-devices`, `reports/storage-health`,
`fleet/risk` (posture + APNs/DEP status + stale devices + recent write errors),
`audit/recent-writes` (last 50 write-audit entries, local read),
`recommendations` (current `recommend_fixes` output).

## Prompts (14)

Workflow templates exposed over MCP — 5 read-only (fleet-health-dashboard,
security-audit, patch-compliance-review, app-inventory-audit, configure-webhooks-guide)
and 9 write-capable prompts that follow the gated 7-step protocol
(plan → dry-run → present → confirm → execute → verify → report): device-offboarding,
new-device-onboarding, stale-devices-cleanup, compliance-violators-remediation,
profile-coverage-remediation, lost-device-response, emergency-patching,
semester-refresh, lab-provisioning. Full list with arguments:
[README — prompt table](../README.md).
