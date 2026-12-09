#!/usr/bin/env bash
# Manage per-person MCP bearer tokens for a Fly.io deployment of simplemdm-mcp.
#
# Fly hides secret values, so the full list of "name:token" pairs is kept in a local
# registry file (default reports/fly-users.txt, gitignored, owner-only) and pushed to
# Fly as MCP_HTTP_TOKENS. Setting the secret restarts the app, which ends live sessions.
#
#   FLY_APP=<app> scripts/fly-users.sh add alice      create a token, apply, print connect command
#   FLY_APP=<app> scripts/fly-users.sh show alice     print that person's connect command
#   FLY_APP=<app> scripts/fly-users.sh remove alice   revoke: drop the token and apply
#   FLY_APP=<app> scripts/fly-users.sh list           names only
#   FLY_APP=<app> scripts/fly-users.sh apply          push the registry to Fly again
#
# Optional: FLY_BIN (path to flyctl), FLY_USERS_FILE (registry path).
set -euo pipefail

APP="${FLY_APP:?set FLY_APP to your Fly app name}"
FLY="${FLY_BIN:-fly}"
REG="${FLY_USERS_FILE:-reports/fly-users.txt}"
NAME_PATTERN='^[A-Za-z0-9_-]{1,32}$'

umask 077
mkdir -p "$(dirname "$REG")"
touch "$REG"
chmod 600 "$REG"

usage() { sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

require_name() {
  [[ "${1:-}" =~ $NAME_PATTERN ]] || { echo "Name must be letters, digits, - or _ (max 32)." >&2; exit 2; }
}

token_for() { grep -m1 "^$1:" "$REG" | cut -d: -f2-; }

apply() {
  if [[ -s "$REG" ]]; then
    # via stdin so tokens never appear in the process list
    printf 'MCP_HTTP_TOKENS="%s"\n' "$(paste -sd, "$REG")" | "$FLY" secrets import -a "$APP" >/dev/null
    echo "Applied $(wc -l < "$REG" | tr -d ' ') token(s) to $APP (app restarted)."
  else
    "$FLY" secrets unset -a "$APP" MCP_HTTP_TOKENS >/dev/null
    echo "No personal tokens left; MCP_HTTP_TOKENS unset on $APP."
  fi
}

connect_command() {
  echo "Send this person the URL and token through a password manager (not chat or email):"
  echo "  URL:   https://${APP}.fly.dev/mcp"
  echo "  Token: $(token_for "$1")"
  echo "Their Claude Code command:"
  echo "  claude mcp add --scope user --transport http simplemdm-fly https://${APP}.fly.dev/mcp --header \"Authorization: Bearer $(token_for "$1")\""
}

case "${1:-}" in
  add)
    require_name "${2:-}"
    [[ -z "$(token_for "$2")" ]] || { echo "\"$2\" already exists; use show, or remove first." >&2; exit 1; }
    echo "$2:$(openssl rand -hex 32)" >> "$REG"
    apply
    connect_command "$2"
    ;;
  show)
    require_name "${2:-}"
    [[ -n "$(token_for "$2")" ]] || { echo "No such user \"$2\"." >&2; exit 1; }
    connect_command "$2"
    ;;
  remove)
    require_name "${2:-}"
    [[ -n "$(token_for "$2")" ]] || { echo "No such user \"$2\"." >&2; exit 1; }
    grep -v "^$2:" "$REG" > "$REG.tmp" || true
    mv "$REG.tmp" "$REG"
    chmod 600 "$REG"
    apply
    echo "\"$2\" revoked."
    ;;
  list)  cut -d: -f1 "$REG" ;;
  apply) apply ;;
  *)     usage ;;
esac
