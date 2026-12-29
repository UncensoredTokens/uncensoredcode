param(
  [string]$InstallDir = "$env:LOCALAPPDATA\Programs\UncensoredCode\bin",
  [switch]$NoPath
)

$ErrorActionPreference = "Stop"
$source = Split-Path -Parent $MyInvocation.MyCommand.Path
$files = @("uncensoredcode.exe", "uncensoredcode-daemon.exe", "uc.cmd")

foreach ($file in $files) {
  if (-not (Test-Path -LiteralPath (Join-Path $source $file))) {
    throw "Missing $file next to install.ps1. Run the installer from the extracted release folder."
  }
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
foreach ($file in $files) {
  Copy-Item -LiteralPath (Join-Path $source $file) -Destination (Join-Path $InstallDir $file) -Force
}

if (-not $NoPath) {
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $entries = @()
  if ($userPath) {
    $entries = $userPath.Split(";") | Where-Object { $_ -and $_.Trim() }
  }
  $normalized = $InstallDir.TrimEnd("\")
  $alreadyThere = $entries | Where-Object { $_.TrimEnd("\") -ieq $normalized }
  if (-not $alreadyThere) {
    $next = (@($entries) + $InstallDir) -join ";"
    [Environment]::SetEnvironmentVariable("Path", $next, "User")
  }
  if (-not (($env:Path -split ";") | Where-Object { $_.TrimEnd("\") -ieq $normalized })) {
    $env:Path = "$InstallDir;$env:Path"
  }
}

Write-Host "Installed UncensoredCode to $InstallDir"
& (Join-Path $InstallDir "uncensoredcode.exe") --version
Write-Host ""
Write-Host "Open a new terminal and run 'uncensoredcode' to start, or 'uc' for short."
if (-not $NoPath) {
  Write-Host "To uninstall later, remove $InstallDir from your user PATH and delete the folder."
}
