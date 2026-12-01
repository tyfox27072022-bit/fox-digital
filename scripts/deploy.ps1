# Deploy to Cloudflare. Run:  powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1
Set-Location (Join-Path $PSScriptRoot '..')
if (-not (Test-Path 'node_modules\wrangler')) {
    npm.cmd install
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
node scripts/deploy.mjs
exit $LASTEXITCODE
