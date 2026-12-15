# Tool names

Every tool this server registers (205). Use these exact names in `SIMPLEMDM_TOOL_ALLOWLIST` and `SIMPLEMDM_TOOL_DENYLIST` (see
[Choosing which tools to expose](tools.md#choosing-which-tools-to-expose)). The list is checked against the real registry by
`test/toolNamesDoc.test.mjs`, so a new or renamed tool fails the test until this file is regenerated.

Kinds: **read** changes nothing; **write (low|medium|high|critical)** changes SimpleMDM or MunkiReport and goes through the
[write-safety gate](write-safety.md) at that tier; **writes a file** saves a report under `reports/` and changes nothing remote.

| Tool | Kind |
|---|---|
| `assign_app_to_group` | write (medium) |
| `assign_custom_profile_to_device` | write (medium) |
| `assign_declaration_to_device` | write (medium) |
| `assign_device_to_group` | write (medium) |
| `assign_profile_to_device` | write (medium) |
| `assign_profile_to_group` | write (medium) |
| `build_certificate_profile_payload` | read |
| `build_content_filter_profile_payload` | read |
| `build_custom_declaration_payload` | read |
| `build_filevault_escrow_profile_payload` | read |
| `build_firewall_profile_payload` | read |
| `build_mobileconfig` | read |
| `build_passcode_profile_payload` | read |
| `build_restrictions_profile_payload` | read |
| `build_scep_profile_payload` | read |
| `build_software_update_settings_declaration` | read |
| `build_vpn_profile_payload` | read |
| `build_webclip_profile_payload` | read |
| `build_wifi_profile_payload` | read |
| `cancel_script_job` | write (medium) |
| `check_for_update` | read |
| `clear_firmware_password` | write (critical) |
| `clear_passcode` | write (critical) |
| `clear_recovery_lock_password` | write (critical) |
| `clear_restrictions_password` | write (critical) |
| `clone_assignment_group` | write (medium) |
| `create_app` | write (medium) |
| `create_assignment_group` | write (medium) |
| `create_custom_attribute` | write (medium) |
| `create_custom_configuration_profile` | write (medium) |
| `create_custom_declaration` | write (medium) |
| `create_device` | write (medium) |
| `create_managed_app_config` | write (medium) |
| `create_safari_bookmarks_declaration` | write (medium) |
| `create_script` | write (medium) |
| `create_script_job` | write (high) |
| `delete_app` | write (critical) |
| `delete_assignment_group` | write (critical) |
| `delete_custom_attribute` | write (critical) |
| `delete_custom_configuration_profile` | write (critical) |
| `delete_custom_declaration` | write (critical) |
| `delete_device` | write (critical) |
| `delete_device_user` | write (critical) |
| `delete_enrollment` | write (critical) |
| `delete_managed_app_config` | write (critical) |
| `delete_script` | write (critical) |
| `disable_activation_lock` | write (critical) |
| `disable_bluetooth` | write (medium) |
| `disable_lost_mode` | write (high) |
| `disable_remote_desktop` | write (high) |
| `download_custom_configuration_profile` | read |
| `download_custom_declaration` | read |
| `enable_bluetooth` | write (medium) |
| `enable_lost_mode` | write (high) |
| `enable_remote_desktop` | write (high) |
| `generate_report` | writes a file |
| `get_account` | read |
| `get_activation_lock_status` | read |
| `get_api_coverage` | read |
| `get_app` | read |
| `get_app_coverage` | read |
| `get_app_install_failures` | read |
| `get_app_size_footprint` | read |
| `get_app_version_drift` | read |
| `get_apple_device_management_schema` | read |
| `get_apps_by_publisher` | read |
| `get_assignment_group` | read |
| `get_assignment_group_drift` | read |
| `get_battery_health_report` | read |
| `get_certificate_expiration_audit` | read |
| `get_compliance_violators` | read |
| `get_custom_attribute` | read |
| `get_custom_declaration` | read |
| `get_dep_device` | read |
| `get_dep_device_status` | read |
| `get_dep_drift` | read |
| `get_dep_server` | read |
| `get_dep_token_audit` | read |
| `get_dep_unassigned` | read |
| `get_device` | read |
| `get_device_attribute_values` | read |
| `get_device_full_profile` | read |
| `get_device_group` | read |
| `get_device_installed_apps` | read |
| `get_device_logs` | read |
| `get_device_profiles` | read |
| `get_device_user_count_outliers` | read |
| `get_device_users` | read |
| `get_devices_missing_profile` | read |
| `get_enrollment` | read |
| `get_enrollment_token_audit` | read |
| `get_fleet_summary` | read |
| `get_group_attribute_values` | read |
| `get_inactive_assignment_groups` | read |
| `get_installed_app` | read |
| `get_log` | read |
| `get_lost_mode_devices` | read |
| `get_managed_app_config_templates` | read |
| `get_munkireport_alerts` | read |
| `get_munkireport_apple_care` | read |
| `get_munkireport_client_facts` | read |
| `get_munkireport_command_status` | read |
| `get_munkireport_compliance` | read |
| `get_munkireport_dashboard_trend` | read |
| `get_munkireport_device_resources` | read |
| `get_munkireport_mcp_findings` | read |
| `get_munkireport_runner_status` | read |
| `get_munkireport_supplemental_data` | read |
| `get_munkireport_supplemental_overview` | read |
| `get_munkireport_supplemental_status` | read |
| `get_munkireport_sync_health` | read |
| `get_network_summary` | read |
| `get_orphaned_apps` | read |
| `get_orphaned_profiles` | read |
| `get_os_eligibility` | read |
| `get_pending_commands` | read |
| `get_profile` | read |
| `get_push_certificate` | read |
| `get_recently_enrolled` | read |
| `get_script` | read |
| `get_script_job` | read |
| `get_security_posture` | read |
| `get_signed_csr` | read |
| `get_stale_devices` | read |
| `get_storage_health` | read |
| `get_supervision_drift` | read |
| `get_top_installed_apps` | read |
| `get_unmanaged_apps` | read |
| `get_user_attribution` | read |
| `get_write_audit_log` | read |
| `list_app_installs` | read |
| `list_apps` | read |
| `list_assignment_groups` | read |
| `list_custom_attributes` | read |
| `list_custom_configuration_profiles` | read |
| `list_custom_declarations` | read |
| `list_dep_devices` | read |
| `list_dep_servers` | read |
| `list_device_groups` | read |
| `list_devices` | read |
| `list_enrollments` | read |
| `list_logs` | read |
| `list_managed_app_configs` | read |
| `list_profiles` | read |
| `list_report_files` | read |
| `list_script_jobs` | read |
| `list_scripts` | read |
| `lock_device` | write (high) |
| `play_lost_mode_sound` | write (low) |
| `push_apps_to_group` | write (medium) |
| `push_managed_app_configs` | write (medium) |
| `push_message` | write (low) |
| `push_munkireport_findings` | write (low) |
| `read_report_file` | read |
| `recommend_fixes` | read |
| `refresh_cellular_plans` | write (low) |
| `refresh_device_inventory` | write (low) |
| `refresh_munkireport_supplemental` | write (low) |
| `request_app_management` | write (medium) |
| `request_munkireport_sync` | write (low) |
| `restart_device` | write (high) |
| `rotate_admin_password` | write (high) |
| `rotate_filevault_recovery_key` | write (high) |
| `rotate_firmware_password` | write (high) |
| `rotate_recovery_lock_password` | write (high) |
| `run_config_backup` | writes a file |
| `run_device_logs_audit` | writes a file |
| `run_fleet_audit` | writes a file |
| `run_inventory_report` | writes a file |
| `run_report_diff` | writes a file |
| `search_apple_device_management_schemas` | read |
| `send_enrollment_invitation` | write (medium) |
| `set_admin_password` | write (high) |
| `set_attribute_for_multiple_devices` | write (medium) |
| `set_device_attribute_value` | write (medium) |
| `set_group_attribute_value` | write (medium) |
| `set_managed_app_config_schema` | write (medium) |
| `set_time_zone` | write (medium) |
| `shutdown_device` | write (high) |
| `sync_dep_server` | write (low) |
| `sync_device` | write (low) |
| `sync_profiles_in_group` | write (medium) |
| `unassign_app_from_group` | write (medium) |
| `unassign_custom_profile_from_device` | write (medium) |
| `unassign_declaration_from_device` | write (medium) |
| `unassign_device_from_group` | write (medium) |
| `unassign_profile_from_device` | write (medium) |
| `unassign_profile_from_group` | write (medium) |
| `unenroll_device` | write (critical) |
| `uninstall_app` | write (high) |
| `update_account` | write (medium) |
| `update_app` | write (medium) |
| `update_apps_in_group` | write (medium) |
| `update_assignment_group` | write (medium) |
| `update_custom_attribute` | write (medium) |
| `update_custom_configuration_profile` | write (medium) |
| `update_custom_declaration` | write (medium) |
| `update_device` | write (medium) |
| `update_installed_app` | write (medium) |
| `update_lost_mode_location` | write (medium) |
| `update_os` | write (high) |
| `update_script` | write (medium) |
| `validate_apple_payload` | read |
| `verify_webhook_payload` | read |
| `wipe_device` | write (critical) |
