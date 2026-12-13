<#
.SYNOPSIS
  Manage per-person MCP bearer tokens for a Fly.io deployment of simplemdm-mcp (PowerShell).

.DESCRIPTION
  Fly hides secret values, so the full list of "name:token" pairs is kept in a local registry
  file (default reports\fly-users.txt, gitignored) and pushed to Fly as MCP_HTTP_TOKENS through
  stdin. Setting the secret restarts the app, which ends live sessions.

    $env:FLY_APP = '<app>'
    .\scripts\fly-users.ps1 add alice      # create a token, apply, print the connect details
    .\scripts\fly-users.ps1 show alice     # reprint the URL, token and command
    .\scripts\fly-users.ps1 remove alice   # revoke
    .\scripts\fly-users.ps1 list           # names only
    .\scripts\fly-users.ps1 apply          # push the registry to Fly again

  Optional: FLY_BIN (path to flyctl), FLY_USERS_FILE (registry path). add/remove/apply need FLY_USERS_LEGACY=1.

  NOT for any server that has started once on 0.39.0 or later (it keeps its own people list): add and remove
  here change only MCP_HTTP_TOKENS, which the server ignores after its first start, so remove does not
  revoke anyone. Use the admin page or /admin/accounts instead (docs/fly-deploy.md).
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)][ValidateSet('add', 'show', 'remove', 'list', 'apply')][string]$Command,
  [Parameter(Position = 1)][string]$Name
)

$ErrorActionPreference = 'Stop'
if (-not $Command) { Get-Help $PSCommandPath; exit 2 }
if (-not $env:FLY_APP) { Write-Host 'Error: set $env:FLY_APP to your Fly app name.' -ForegroundColor Red; exit 1 }
$App = $env:FLY_APP
$Fly = if ($env:FLY_BIN) { $env:FLY_BIN } else { 'fly' }
$Registry = if ($env:FLY_USERS_FILE) { $env:FLY_USERS_FILE } else { Join-Path 'reports' 'fly-users.txt' }

function Fail([string]$Message) { Write-Host "Error: $Message" -ForegroundColor Red; exit 1 }
function Require-Name { if ($Name -notmatch '^[A-Za-z0-9_-]{1,32}$') { Fail 'Name must be letters, digits, - or _ (max 32).' } }

& node (Join-Path $PSScriptRoot "registry-location.mjs") $Registry
if ($LASTEXITCODE -ne 0) { exit 1 }
New-Item -ItemType Directory -Force -Path (Split-Path -Parent ([IO.Path]::GetFullPath($Registry))) | Out-Null
if (-not (Test-Path $Registry)) { New-Item -ItemType File -Path $Registry | Out-Null }
# The registry holds every user's bearer token: owner-only, like fly-setup.ps1 does for its token file.
$RegFull = if ([IO.Path]::IsPathRooted($Registry)) { $Registry } else { Join-Path (Get-Location) $Registry }
if ($env:OS -eq 'Windows_NT') { & icacls $RegFull /inheritance:r /grant:r "${env:USERNAME}:(R,W)" *> $null } else { & chmod 600 $RegFull }

function Get-Entries { @(Get-Content -Path $Registry | Where-Object { $_ -match ':' }) }
function Get-Token([string]$Who) {
  $line = Get-Entries | Where-Object { $_.StartsWith("${Who}:") } | Select-Object -First 1
  if ($line) { return $line.Substring($Who.Length + 1) }
  return $null
}

function Apply-Registry {
  $entries = Get-Entries
  if ($entries.Count -gt 0) {
    $joined = $entries -join ','
    "MCP_HTTP_TOKENS=`"$joined`"" | & $Fly secrets import -a $App
    if ($LASTEXITCODE -ne 0) { Fail 'could not set MCP_HTTP_TOKENS.' }
    Write-Host "Applied $($entries.Count) token(s) to $App (app restarted)."
  } else {
    & $Fly secrets unset -a $App MCP_HTTP_TOKENS
    if ($LASTEXITCODE -ne 0) { Fail 'could not unset MCP_HTTP_TOKENS.' }
    Write-Host "No personal tokens left; MCP_HTTP_TOKENS unset on $App."
  }
}

function Show-Connect([string]$Who) {
  $token = Get-Token $Who
  Write-Host 'Send this person the URL and token through a password manager (not chat or email):'
  Write-Host "  URL:   https://$App.fly.dev/mcp"
  Write-Host "  Token: $token"
  Write-Host 'Their Claude Code command (one line):'
  Write-Host "  claude mcp add --scope user --transport http simplemdm-fly https://$App.fly.dev/mcp --header `"Authorization: Bearer $token`""
}

if ($Command -in 'add', 'remove', 'apply') {
  # This script only edits MCP_HTTP_TOKENS, which a server on 0.39.0 or later copies into its own people
  # list once, on its first start, and ignores afterwards. It cannot see that list, so refuse unless asked.
  if ($env:FLY_USERS_LEGACY -ne '1') {
    Write-Host 'Refusing: this script cannot add or revoke anyone on a server that has already started on 0.39.0 or later (it keeps its own people list). Use the admin page or /admin/accounts (docs/fly-deploy.md). Only for the very first deploy, before the server has ever started, set FLY_USERS_LEGACY=1.' -ForegroundColor Red
    exit 1
  }
  Write-Host 'Note: FLY_USERS_LEGACY=1. This edits MCP_HTTP_TOKENS only; a server that has started once ignores it.' -ForegroundColor Yellow
}
switch ($Command) {
  'add' {
    Require-Name
    if (Get-Token $Name) { Fail "`"$Name`" already exists; use show, or remove first." }
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $token = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
    [IO.File]::AppendAllText($RegFull, "${Name}:$token`n")
    Apply-Registry
    Show-Connect $Name
  }
  'show' {
    Require-Name
    if (-not (Get-Token $Name)) { Fail "No such user `"$Name`"." }
    Show-Connect $Name
  }
  'remove' {
    Require-Name
    if (-not (Get-Token $Name)) { Fail "No such user `"$Name`"." }
    $kept = @(Get-Entries | Where-Object { -not $_.StartsWith("${Name}:") })
    [IO.File]::WriteAllText($RegFull, (($kept | ForEach-Object { "$_`n" }) -join ''))
    Apply-Registry
    Write-Host "`"$Name`" removed from MCP_HTTP_TOKENS. This does NOT revoke access on a server that has started once: use the admin page."
  }
  'list' { Get-Entries | ForEach-Object { $_.Split(':')[0] } }
  'apply' { Apply-Registry }
}
