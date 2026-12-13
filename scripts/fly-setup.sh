#!/usr/bin/env bash
# One-command Fly.io setup for simplemdm-mcp (remote HTTP mode).
#
# Run from the repository root:
#   scripts/fly-setup.sh --app my-simplemdm-mcp
#   SIMPLEMDM_API_KEY=... scripts/fly-setup.sh --app my-simplemdm-mcp --org personal --region iad --yes
#
# What it does: checks flyctl and login, validates your SimpleMDM key, creates the Fly app,
# generates a bearer token, stores both as Fly secrets (via stdin, never on a command line),
# deploys, verifies /healthz and the token, saves the token to reports/fly-<app>-token.txt
# (gitignored, owner-only) and prints how to connect each client. It never prints the token
# or the SimpleMDM key.
#
# Options:  --app NAME   globally unique Fly app name (lowercase letters, digits, dashes)
#           --org SLUG   Fly organization slug (default: personal)
#           --region RC  primary region code, e.g. iad, lhr, syd (default: iad)
#           --yes        skip the confirmation prompt
# Environment: SIMPLEMDM_API_KEY (else prompted), FLY_BIN, SIMPLEMDM_API_URL, FLY_APP_URL
#              (the last three exist for testing; leave them unset).
set -euo pipefail

FLY="${FLY_BIN:-fly}"
API_URL="${SIMPLEMDM_API_URL:-https://a.simplemdm.com/api/v1}"
APP="${FLY_APP:-}"
ORG="${FLY_ORG:-personal}"
REGION="${FLY_REGION:-iad}"
YES=0
HEALTH_ATTEMPTS="${HEALTH_ATTEMPTS:-18}"
HEALTH_DELAY="${HEALTH_DELAY:-5}"
NAME_PATTERN='^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$'
REGION_PATTERN='^[a-z]{3}$'

usage() { sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-2}"; }
die() { echo "Error: $*" >&2; exit 1; }
step() { echo; echo "==> $*"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --app) APP="${2:-}"; shift 2 ;;
    --org) ORG="${2:-}"; shift 2 ;;
    --region) REGION="${2:-}"; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    -h|--help) usage 0 ;;
    *) echo "Unknown option: $1" >&2; usage ;;
  esac
done

[[ -f fly.toml && -f Dockerfile ]] || die "run this from the repository root (fly.toml and Dockerfile not found)."

step "Checking flyctl"
if ! command -v "$FLY" >/dev/null 2>&1; then
  echo "flyctl is not installed. Install it, then run this script again:" >&2
  echo "  macOS:  brew install flyctl     Linux: see https://fly.io/docs/flyctl/install/" >&2
  echo "  Windows:      use scripts/fly-setup.ps1 in PowerShell" >&2
  exit 1
fi

step "Checking Fly login"
if ! "$FLY" auth whoami >/dev/null 2>&1; then
  if [[ -t 0 ]]; then
    echo "Not logged in. Opening Fly login (approve it in your browser)..."
    "$FLY" auth login
  else
    die "not logged in to Fly. Run 'fly auth login' first."
  fi
fi

if [[ -z "$APP" && -t 0 ]]; then read -r -p "Fly app name (globally unique, e.g. yourname-simplemdm-mcp): " APP; fi
[[ "$APP" =~ $NAME_PATTERN ]] || die "app name must be 3-30 chars: lowercase letters, digits and dashes, not starting or ending with a dash."
[[ "$REGION" =~ $REGION_PATTERN ]] || die "region must be a 3-letter code such as iad, lhr or syd (see 'fly platform regions')."
[[ -n "$ORG" ]] || die "organization slug is empty."

KEY="${SIMPLEMDM_API_KEY:-}"
if [[ -z "$KEY" && -t 0 ]]; then read -r -s -p "SimpleMDM API key (input hidden; use a READ-ONLY key): " KEY; echo; fi
[[ -n "$KEY" ]] || die "set SIMPLEMDM_API_KEY (or run interactively to be prompted)."

[[ "$KEY" =~ ^[A-Za-z0-9_-]+$ ]] || die "the SimpleMDM API key has unexpected characters; paste the key exactly as SimpleMDM shows it."
step "Validating the SimpleMDM API key"
STATUS="$(printf 'user = "%s:"\n' "$KEY" | curl -s -o /dev/null -w '%{http_code}' -K - "$API_URL/account" || true)"
[[ "$STATUS" == "200" ]] || die "SimpleMDM rejected the API key (HTTP ${STATUS:-none}). Check it and try again."
echo "Key accepted."

echo
echo "About to create Fly app '$APP' in org '$ORG', region '$REGION', and deploy it."
echo "Fly may bill for the machine (about \$3-4/month always-on; it stops when idle)."
if [[ "$YES" -ne 1 ]]; then
  [[ -t 0 ]] || die "not interactive: pass --yes to confirm."
  read -r -p "Continue? [y/N] " ANSWER
  [[ "$ANSWER" =~ ^[Yy]$ ]] || die "cancelled."
fi

if "$FLY" status -a "$APP" >/dev/null 2>&1; then
  die "Fly app '$APP' already exists. Pick another name, or deploy to it manually (docs/fly-deploy.md)."
fi

step "Creating the Fly app"
"$FLY" apps create "$APP" --org "$ORG"

step "Generating the bearer token and setting secrets"
if command -v openssl >/dev/null 2>&1; then
  TOKEN="$(openssl rand -hex 32)"
else
  TOKEN="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
fi
# A second, separate secret lets you add and revoke people on the server later (the admin page).
if command -v openssl >/dev/null 2>&1; then
  ADMIN_TOKEN="$(openssl rand -hex 32)"
else
  ADMIN_TOKEN="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
fi
SECRETS="$(printf 'SIMPLEMDM_API_KEY="%s"\nMCP_HTTP_TOKEN="%s"\nMCP_ADMIN_TOKEN="%s"\n' "$KEY" "$TOKEN" "$ADMIN_TOKEN")"
printf '%s\n' "$SECRETS" | "$FLY" secrets import -a "$APP" --stage

umask 077
mkdir -p reports
TOKEN_FILE="reports/fly-${APP}-token.txt"
printf '%s\n' "$TOKEN" > "$TOKEN_FILE"
chmod 600 "$TOKEN_FILE"
echo "Token saved to $TOKEN_FILE (gitignored, owner-only). Copy it into a password manager."
ADMIN_FILE="reports/fly-${APP}-admin-token.txt"
printf '%s\n' "$ADMIN_TOKEN" > "$ADMIN_FILE"
chmod 600 "$ADMIN_FILE"
echo "Admin token saved to $ADMIN_FILE (gitignored, owner-only). It adds and revokes people; keep it in a password manager."

step "Deploying (first build takes a few minutes)"
"$FLY" deploy -a "$APP" --ha=false --primary-region "$REGION"

URL="${FLY_APP_URL:-https://${APP}.fly.dev}"
step "Verifying $URL"
HEALTHY=0
for ((i = 1; i <= HEALTH_ATTEMPTS; i++)); do
  if [[ "$(curl -s -o /dev/null -w '%{http_code}' "$URL/healthz" || true)" == "200" ]]; then HEALTHY=1; break; fi
  sleep "$HEALTH_DELAY"
done
[[ "$HEALTHY" -eq 1 ]] || die "$URL/healthz did not return 200. Check: fly logs -a $APP"

INIT='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"setup-check","version":"1"}}}'
mcp_status() {
  local auth_header="${1:-}"
  local args=(-s -o /dev/null -w '%{http_code}' -X POST "$URL/mcp" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d "$INIT")
  if [[ -n "$auth_header" ]]; then
    printf 'header = "%s"\n' "$auth_header" | curl -K - "${args[@]}" || true
  else
    curl "${args[@]}" || true
  fi
}
[[ "$(mcp_status)" == "401" ]] || die "/mcp did not reject a request without a token (expected 401)."
[[ "$(mcp_status "Authorization: Bearer $TOKEN")" == "200" ]] || die "/mcp rejected the new token. Check: fly logs -a $APP"
echo "Health check OK. The token works. Requests without a token are refused."

cat <<EOF

==> Done. Your server is live at $URL/mcp

Connect a client (the token is in $TOKEN_FILE; never paste it into chat or commit it):

  Claude Code:
    claude mcp add --scope user --transport http simplemdm-fly $URL/mcp \\
      --header "Authorization: Bearer \$(cat $TOKEN_FILE)"

  Codex:
    export SIMPLEMDM_FLY_TOKEN="\$(cat $TOKEN_FILE)"
    codex mcp add simplemdm-fly --url $URL/mcp --bearer-token-env-var SIMPLEMDM_FLY_TOKEN

  Claude Desktop: Customize > Connectors > + Add > Add custom connector
    URL: $URL/mcp   Sign-in method: API key   Send as: Authorization: Bearer
    Token: run  cat $TOKEN_FILE  and paste it

  Other clients and Windows details: docs/fly-connect.md

Next steps:
  - Give each person their own token, then retire the shared one above:
      read -rs MCP_ADMIN_TOKEN && export MCP_ADMIN_TOKEN     (paste from $ADMIN_FILE)
      FLY_APP=$APP node scripts/admin-ui.mjs                 (People card; a token is shown once)
      fly secrets unset -a $APP MCP_HTTP_TOKEN               (after everyone has their own;
                                                              then delete $TOKEN_FILE)
  - Watch usage and who is connected:   fly logs -a $APP
  - Add a card in the Fly dashboard before any starter credit expires:
      https://fly.io/dashboard/$ORG/billing
  - Rotate, redeploy, take offline:     docs/fly-deploy.md (Operations)
EOF
