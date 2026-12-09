#!/bin/sh
# Fly mounts volumes owned by root. On Fly (FLY_APP_NAME is set) make the report folder writable for
# the app user. Everywhere else leave ownership alone, so a folder mounted from your computer keeps
# its owner. The server itself always runs as the unprivileged node user.
set -e
if [ "$(id -u)" = "0" ]; then
  if [ -n "$FLY_APP_NAME" ]; then
    chown node:node /app/reports
  fi
  HOME=/home/node exec su-exec node "$@"
fi
exec "$@"
