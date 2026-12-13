#!/usr/bin/env bash
# Register SimpleMDM-MCP with Claude Code (read-only).
# Replace YOUR_API_KEY and the absolute path before running.

claude mcp add simplemdm \
  -e SIMPLEMDM_API_KEY=YOUR_API_KEY \
  -- node /absolute/path/to/SimpleMDM-MCP/dist/index.js

# To enable write tools (lock/sync/restart/wipe/etc.), add:
#   -e SIMPLEMDM_ALLOW_WRITES=true
#
# Writes are gated by the server: low and medium tiers run directly; high and critical tiers
# return a plan and a single-use confirm_token first (SIMPLEMDM_CONFIRM_MODE=on by default).
# Your client may also prompt per call from the destructiveHint annotation (high and critical only).

# Verify the connection:
#   claude mcp list
