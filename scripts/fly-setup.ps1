<#
.SYNOPSIS
  One-command Fly.io setup for simplemdm-mcp (remote HTTP mode), for Windows PowerShell 5.1+ and PowerShell 7.

.DESCRIPTION
  Run from the repository root:
    .\scripts\fly-setup.ps1 -App my-simplemdm-mcp
    $env:SIMPLEMDM_API_KEY = '...'; .\scripts\fly-setup.ps1 -App my-simplemdm-mcp -Org personal -Region iad -Yes

  Checks flyctl and login, validates your SimpleMDM key, creates the Fly app, generates a bearer
  token, stores both as Fly secrets (via stdin, never on a command line), deploys, verifies
  /healthz and the token, saves the token to reports\fly-<app>-token.txt (gitignored) and prints
  how to connect each client. It never prints the token or the SimpleMDM key.

  If scripts are blocked, run once in this window: Set-ExecutionPolicy -Scope Process Bypass

  Environment (testing only; leave unset): FLY_BIN, SIMPLEMDM_API_URL, FLY_APP_URL,
  HEALTH_ATTEMPTS, HEALTH_DELAY.
#>
[CmdletBinding()]
param(
  [string]$App = $env:FLY_APP,
  [string]$Org = $(if ($env:FLY_ORG) { $env:FLY_ORG } else { 'personal' }),
  [string]$Region = $(if ($env:FLY_REGION) { $env:FLY_REGION } else { 'iad' }),
  [switch]$Yes
)

$ErrorActionPreference = 'Stop'
$Fly = if ($env:FLY_BIN) { $env:FLY_BIN } else { 'fly' }
$ApiUrl = if ($env:SIMPLEMDM_API_URL) { $env:SIMPLEMDM_API_URL } else { 'https://a.simplemdm.com/api/v1' }
$HealthAttempts = if ($env:HEALTH_ATTEMPTS) { [int]$env:HEALTH_ATTEMPTS } else { 18 }
$HealthDelay = if ($env:HEALTH_DELAY) { [int]$env:HEALTH_DELAY } else { 5 }
$Interactive = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected

function Fail([string]$Message) { Write-Host "Error: $Message" -ForegroundColor Red; exit 1 }
function Step([string]$Message) { Write-Host ''; Write-Host "==> $Message" }

function Get-HttpStatus([string]$Uri, [string]$Method = 'GET', [hashtable]$Headers = @{}, [string]$Body = $null) {
  try {
    $params = @{ Uri = $Uri; Method = $Method; Headers = $Headers; UseBasicParsing = $true; TimeoutSec = 60 }
    if ($Body) { $params.Body = $Body; $params.ContentType = 'application/json' }
    return [int](Invoke-WebRequest @params).StatusCode
  } catch {
    if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }
    return 0
  }
}

if (-not ((Test-Path 'fly.toml') -and (Test-Path 'Dockerfile'))) {
  Fail 'run this from the repository root (fly.toml and Dockerfile not found).'
}

Step 'Checking flyctl'
if (-not (Get-Command $Fly -ErrorAction SilentlyContinue)) {
  Write-Host 'flyctl is not installed. Install it, open a NEW PowerShell window, then run this script again:' -ForegroundColor Yellow
  Write-Host '  iwr https://fly.io/install.ps1 -useb | iex'
  exit 1
}

Step 'Checking Fly login'
& $Fly auth whoami *> $null
if ($LASTEXITCODE -ne 0) {
  if ($Interactive) {
    Write-Host 'Not logged in. Opening Fly login (approve it in your browser)...'
    & $Fly auth login
    if ($LASTEXITCODE -ne 0) { Fail 'Fly login failed.' }
  } else {
    Fail "not logged in to Fly. Run 'fly auth login' first."
  }
}

if (-not $App -and $Interactive) { $App = Read-Host 'Fly app name (globally unique, e.g. yourname-simplemdm-mcp)' }
if ($App -notmatch '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$') { Fail 'app name must be 3-30 chars: lowercase letters, digits and dashes, not starting or ending with a dash.' }
if ($Region -notmatch '^[a-z]{3}$') { Fail "region must be a 3-letter code such as iad, lhr or syd (see 'fly platform regions')." }
if (-not $Org) { Fail 'organization slug is empty.' }

$Key = $env:SIMPLEMDM_API_KEY
if (-not $Key -and $Interactive) {
  $secure = Read-Host 'SimpleMDM API key (input hidden; use a READ-ONLY key)' -AsSecureString
  $Key = [System.Net.NetworkCredential]::new('', $secure).Password
}
if (-not $Key) { Fail 'set $env:SIMPLEMDM_API_KEY (or run interactively to be prompted).' }

Step 'Validating the SimpleMDM API key'
$basic = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("${Key}:"))
$status = Get-HttpStatus -Uri "$ApiUrl/account" -Headers @{ Authorization = "Basic $basic" }
if ($status -ne 200) { Fail "SimpleMDM rejected the API key (HTTP $status). Check it and try again." }
Write-Host 'Key accepted.'

Write-Host ''
Write-Host "About to create Fly app '$App' in org '$Org', region '$Region', and deploy it."
Write-Host 'Fly may bill for the machine (about $3-4/month always-on; it stops when idle).'
if (-not $Yes) {
  if (-not $Interactive) { Fail 'not interactive: pass -Yes to confirm.' }
  if ((Read-Host 'Continue? [y/N]') -notmatch '^[Yy]$') { Fail 'cancelled.' }
}

& $Fly status -a $App *> $null
if ($LASTEXITCODE -eq 0) { Fail "Fly app '$App' already exists. Pick another name, or deploy to it manually (docs/fly-deploy.md)." }

Step 'Creating the Fly app'
& $Fly apps create $App --org $Org
if ($LASTEXITCODE -ne 0) { Fail 'could not create the Fly app.' }

Step 'Generating the bearer token and setting secrets'
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$Token = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
# A second, separate secret lets you add and revoke people on the server later (the admin page).
$rng.GetBytes($bytes)
$AdminToken = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
$Secrets = "SIMPLEMDM_API_KEY=`"$Key`"`nMCP_HTTP_TOKEN=`"$Token`"`nMCP_ADMIN_TOKEN=`"$AdminToken`""
$Secrets | & $Fly secrets import -a $App --stage
if ($LASTEXITCODE -ne 0) { Fail 'could not set the Fly secrets.' }

New-Item -ItemType Directory -Force -Path 'reports' | Out-Null
$TokenFile = Join-Path 'reports' "fly-$App-token.txt"
# Create the file empty and lock it down BEFORE the token is written, so it is never readable by others.
$TokenPath = Join-Path (Get-Location) $TokenFile
[IO.File]::WriteAllText($TokenPath, "")
if ($env:OS -eq 'Windows_NT') {
  & icacls $TokenPath /inheritance:r /grant:r "${env:USERNAME}:(R,W)" *> $null
  if ($LASTEXITCODE -ne 0) { Fail "Could not restrict $TokenFile to your account (icacls failed). Not writing the token." }
} else {
  & chmod 600 $TokenPath
}
[IO.File]::WriteAllText($TokenPath, "$Token`n")
Write-Host "Token saved to $TokenFile (gitignored, owner-only). Copy it into a password manager."
$AdminFile = Join-Path 'reports' "fly-$App-admin-token.txt"
$AdminPath = Join-Path (Get-Location) $AdminFile
[IO.File]::WriteAllText($AdminPath, "")
if ($env:OS -eq 'Windows_NT') {
  & icacls $AdminPath /inheritance:r /grant:r "${env:USERNAME}:(R,W)" *> $null
  if ($LASTEXITCODE -ne 0) { Fail "Could not restrict $AdminFile to your account (icacls failed). Not writing the admin token." }
} else {
  & chmod 600 $AdminPath
}
[IO.File]::WriteAllText($AdminPath, "$AdminToken`n")
Write-Host "Admin token saved to $AdminFile (gitignored, owner-only). It adds and revokes people; keep it in a password manager."

Step 'Deploying (first build takes a few minutes)'
& $Fly deploy -a $App --ha=false --primary-region $Region
if ($LASTEXITCODE -ne 0) { Fail "deploy failed. Check: fly logs -a $App" }

$Url = if ($env:FLY_APP_URL) { $env:FLY_APP_URL } else { "https://$App.fly.dev" }
Step "Verifying $Url"
$healthy = $false
for ($i = 1; $i -le $HealthAttempts; $i++) {
  if ((Get-HttpStatus -Uri "$Url/healthz") -eq 200) { $healthy = $true; break }
  Start-Sleep -Seconds $HealthDelay
}
if (-not $healthy) { Fail "$Url/healthz did not return 200. Check: fly logs -a $App" }

$init = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"setup-check","version":"1"}}}'
$accept = @{ Accept = 'application/json, text/event-stream' }
if ((Get-HttpStatus -Uri "$Url/mcp" -Method POST -Headers $accept -Body $init) -ne 401) { Fail '/mcp did not reject a request without a token (expected 401).' }
$authed = @{ Accept = 'application/json, text/event-stream'; Authorization = "Bearer $Token" }
if ((Get-HttpStatus -Uri "$Url/mcp" -Method POST -Headers $authed -Body $init) -ne 200) { Fail "/mcp rejected the new token. Check: fly logs -a $App" }
Write-Host 'Health check OK. The token works. Requests without a token are refused.'

Write-Host @"

==> Done. Your server is live at $Url/mcp

Connect a client (the token is in $TokenFile; never paste it into chat or commit it):

  Claude Code (one line, PowerShell):
    claude mcp add --scope user --transport http simplemdm-fly $Url/mcp --header "Authorization: Bearer `$(Get-Content $TokenFile)"

  Codex:
    `$env:SIMPLEMDM_FLY_TOKEN = (Get-Content $TokenFile)
    codex mcp add simplemdm-fly --url $Url/mcp --bearer-token-env-var SIMPLEMDM_FLY_TOKEN

  Claude Desktop: Customize > Connectors > + Add > Add custom connector
    URL: $Url/mcp   Sign-in method: API key   Send as: Authorization: Bearer
    Token: run  Get-Content $TokenFile  and paste it

  Other clients: docs/fly-connect.md

Next steps:
  - Give each person their own token, then retire the shared one above:
      `$env:MCP_ADMIN_TOKEN = (Get-Content $AdminFile); `$env:FLY_APP = '$App'; node scripts\admin-ui.mjs
      fly secrets unset -a $App MCP_HTTP_TOKEN     (after everyone has their own; then delete the token file)
  - Watch usage and who is connected:   fly logs -a $App
  - Add a card in the Fly dashboard before any starter credit expires:
      https://fly.io/dashboard/$Org/billing
  - Rotate, redeploy, take offline:     docs/fly-deploy.md (Operations)
"@
