# Windows 11 setup. Run:  powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host 'Node.js is not installed. Install it with:  winget install OpenJS.NodeJS.LTS'
    Write-Host 'Then open a new PowerShell window and run this script again.'
    exit 1
}
node scripts/setup.mjs
exit $LASTEXITCODE
