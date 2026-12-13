#!/usr/bin/env bash
# Build and run SimpleMDM-MCP in Docker, with the version baked into
# org.opencontainers.image.version label so `docker inspect` shows what's installed.

set -euo pipefail

V=$(node -p "require('./package.json').version")

# Tag both the version and :latest. Pin the version tag in client configs, as in
# examples/claude-desktop-docker.json, so a stale :latest never silently serves an old build.
docker build --build-arg VERSION="$V" -t "simplemdm-mcp:$V" -t "simplemdm-mcp:latest" .

# Run with an .env file (recommended). The mounts keep report output and the
# write-safety audit trail on disk after the --rm container exits:
docker run --rm -i --env-file .env \
  -v "$PWD/reports:/app/reports" \
  -v "$PWD/audit_log:/app/audit_log" \
  "simplemdm-mcp:$V"

# Or pass env vars directly:
# docker run --rm -i \
#   -e SIMPLEMDM_API_KEY=your-api-key-here \
#   "simplemdm-mcp:$V"

# Optional: expose only a subset of tools (runtime setting, no rebuild needed) —
# useful for local/small models that cannot ingest the full 200+ tool catalog:
# docker run --rm -i --env-file .env \
#   -e SIMPLEMDM_TOOL_ALLOWLIST=check_for_update,get_fleet_summary,list_devices,get_device \
#   "simplemdm-mcp:$V"

# Inspect the version label of the built image:
# docker inspect "simplemdm-mcp:$V" --format '{{ index .Config.Labels "org.opencontainers.image.version" }}'
