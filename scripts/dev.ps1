Set-Location (Join-Path $PSScriptRoot '..')
node scripts/local.mjs
exit $LASTEXITCODE
