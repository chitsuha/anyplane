# AnyPlane native installer for Windows.
#   irm https://anyplane.run/install.ps1 | iex
#
# What it does (idempotent, user-scope only, no admin):
#   1. downloads anyplane-windows-x64.zip from GitHub Releases (+ checksums.txt, SHA256-verified)
#   2. expands into %LOCALAPPDATA%\Programs\anyplane
#   3. appends that dir to the user PATH (new terminals pick it up)
#   4. creates Start Menu + desktop shortcuts (WScript.Shell)
#   5. warns about conflicting bun/npm global installs (never removes anything itself)
#
# Update = run the same command again. Unsigned binary: expect one SmartScreen
# prompt on first run (code signing is a TODO).
#
# Params:
#   -Version x.y.z        install a specific release instead of latest
#   -InstallDir <path>    override %LOCALAPPDATA%\Programs\anyplane
#   -NoDesktopShortcut    keep the Start Menu shortcut only
#   -ZipPath <file>       dev/self-test: install from a local zip (skips download + checksum)
#Requires -Version 5.1
param(
  [string]$Version = 'latest',
  [string]$InstallDir = "$env:LOCALAPPDATA\Programs\anyplane",
  [switch]$NoDesktopShortcut,
  [string]$ZipPath = ''
)

$ErrorActionPreference = 'Stop'
# PS 5.1 defaults to TLS 1.0; GitHub requires 1.2+
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Die($msg) { Write-Host "[install] ERROR: $msg" -ForegroundColor Red; exit 1 }

# Get-FileHash cannot be assumed present (verified missing on a Win11 Enterprise 26100
# PS 5.1 install during the v0.3.2 rehearsal) - use a plain .NET implementation instead.
# NOTE: this file must stay PURE ASCII (PS 5.1 reads BOM-less files as ANSI/GBK;
# non-ASCII comments can swallow newlines and break parsing - bitten in rehearsal).
function Get-Sha256([string]$Path) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $fs = [System.IO.File]::OpenRead($Path)
  try { return ([BitConverter]::ToString($sha.ComputeHash($fs))).Replace('-', '').ToLower() }
  finally { $fs.Dispose(); $sha.Dispose() }
}

if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { Die "only windows-x64 is published for now (arm64 is a TODO)." }

# Refuse to overwrite a running exe (Windows locks it)
if (Get-Process anyplane -ErrorAction SilentlyContinue) {
  Die "anyplane is running. Close it (Ctrl+C in its window) and re-run the installer."
}

$tmp = Join-Path $env:TEMP ("anyplane-install-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null

try {
  if ($ZipPath) {
    $zip = $ZipPath
    if (-not (Test-Path $zip)) { Die "-ZipPath not found: $zip" }
    Write-Host "[install] using local zip (download + checksum skipped): $zip"
  } else {
    if ($Version -eq 'latest') {
      $zipName = 'anyplane-windows-x64.zip'
      $bases = @('https://anyplane.run/dl', 'https://github.com/OneCuriousLearner/anyplane/releases/latest/download')
    } else {
      $zipName = "anyplane-v$Version-windows-x64.zip"
      $bases = @("https://anyplane.run/dl/v$Version", "https://github.com/OneCuriousLearner/anyplane/releases/download/v$Version")
    }
    $zip = Join-Path $tmp $zipName
    $sumsFile = Join-Path $tmp 'checksums.txt'
    # Mirror-first (Cloudflare edge, reliable from mainland networks), GitHub direct as
    # fallback. 404 (= version does not exist) is reported distinctly from transport
    # errors - telling users to get a proxy for a typo'd version is the wrong advice.
    $downloaded = $false
    foreach ($base in $bases) {
      Write-Host "[install] downloading $base/$zipName"
      try {
        Invoke-WebRequest -Uri "$base/$zipName" -OutFile $zip -UseBasicParsing
        Invoke-WebRequest -Uri "$base/checksums.txt" -OutFile $sumsFile -UseBasicParsing
        $downloaded = $true
        break
      } catch {
        $status = 0
        if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
        if ($status -eq 404) {
          Write-Host "[install] ERROR: $zipName not found (HTTP 404) - does the version exist?" -ForegroundColor Red
          Write-Host '        available versions: https://github.com/OneCuriousLearner/anyplane/releases'
          exit 1
        }
        Write-Host "[install] $base unreachable, trying next source..."
      }
    }
    if (-not $downloaded) {
      Write-Host '[install] ERROR: download failed (all sources unreachable).' -ForegroundColor Red
      Write-Host '        Direct GitHub access is unreliable from some networks (e.g. mainland China):'
      Write-Host '        retry with a proxy/accelerator, or download manually and install offline'
      Write-Host '        https://github.com/OneCuriousLearner/anyplane/releases/latest'
      Write-Host '        Offline install: install.ps1 -ZipPath <path-to-downloaded-zip>'
      exit 1
    }

    $line = Select-String -Path $sumsFile -Pattern "  $([regex]::Escape($zipName))$" | Select-Object -First 1
    if (-not $line) { Die "checksums.txt has no entry for $zipName (release layout changed?)" }
    $expected = $line.Line.Split(' ')[0]
    $actual = Get-Sha256 $zip
    if ($actual -ne $expected.ToLower()) { Die "SHA256 mismatch: expected $expected, got $actual (truncated download? retry)" }
    Write-Host '[install] SHA256 verified'
  }

  Write-Host "[install] installing to $InstallDir"
  New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  Expand-Archive -Path $zip -DestinationPath $InstallDir -Force
  if (-not (Test-Path (Join-Path $InstallDir 'anyplane.exe'))) { Die 'zip did not contain anyplane.exe (unexpected layout)' }

  # User PATH (idempotent; the user-scope Path value may not exist yet - write it fresh then)
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  if ([string]::IsNullOrWhiteSpace($userPath)) {
    [Environment]::SetEnvironmentVariable('Path', $InstallDir, 'User')
    Write-Host '[install] added to user PATH (open a NEW terminal to pick it up)'
  } else {
    $entries = @($userPath -split ';' | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\') })
    if ($entries -notcontains $InstallDir.TrimEnd('\')) {
      [Environment]::SetEnvironmentVariable('Path', ($userPath.TrimEnd(';') + ';' + $InstallDir), 'User')
      Write-Host '[install] added to user PATH (open a NEW terminal to pick it up)'
    } else {
      Write-Host '[install] PATH already contains the install dir'
    }
  }

  # Shortcuts (WScript.Shell COM)
  $ws = New-Object -ComObject WScript.Shell
  $ico = Join-Path $InstallDir 'anyplane.ico'
  function New-Shortcut($lnkPath) {
    $sc = $ws.CreateShortcut($lnkPath)
    $sc.TargetPath = (Join-Path $InstallDir 'anyplane.exe')
    $sc.WorkingDirectory = $InstallDir
    $sc.Description = 'AnyPlane - control plane for local coding agents'
    if (Test-Path $ico) { $sc.IconLocation = $ico }
    $sc.Save()
    Write-Host "[install] shortcut: $lnkPath"
  }
  New-Shortcut (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\AnyPlane.lnk')
  if (-not $NoDesktopShortcut) {
    New-Shortcut (Join-Path ([Environment]::GetFolderPath('Desktop')) 'AnyPlane.lnk')
  }

  # Coexisting channels: warn only, never uninstall on the user's behalf
  $bunShim = Join-Path $env:USERPROFILE '.bun\bin\anyplane.exe'
  $npmShim = Join-Path $env:APPDATA 'npm\anyplane.cmd'
  if ((Test-Path $bunShim) -or (Test-Path (Join-Path $env:USERPROFILE '.bun\bin\anyplane'))) {
    Write-Host '[install] NOTE: bun global install detected (~/.bun/bin/anyplane). Which one wins depends on PATH order.'
    Write-Host '        To remove it: bun remove -g anyplane'
  }
  if ((Test-Path $npmShim) -or (Test-Path (Join-Path $env:APPDATA 'npm\anyplane'))) {
    Write-Host '[install] NOTE: npm global install detected (%APPDATA%\npm\anyplane). Which one wins depends on PATH order.'
    Write-Host '        To remove it: npm uninstall -g anyplane'
  }

  Write-Host ''
  Write-Host '[install] done. Open a NEW terminal and run: anyplane'
  Write-Host '          then visit http://localhost:7480 (a logged-in claude and/or codex CLI is required).'
  Write-Host '          First launch may show a SmartScreen prompt (unsigned binary, signing is a TODO).'
} finally {
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
