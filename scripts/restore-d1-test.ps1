param(
    [Parameter(Mandatory=$true)][string]$BackupPath,
    [Parameter(Mandatory=$true)][ValidatePattern('^fox-digital-restore-test-[a-z0-9-]+$')][string]$Database
)
$ErrorActionPreference = 'Stop'
$productionId = 'b2188c94-3497-49e8-bd93-d741f457f26a'
$repo = Split-Path -Parent $PSScriptRoot
$infoOutput = & node (Join-Path $repo 'node_modules/wrangler/bin/wrangler.js') d1 info $Database --json 2>$null
if ($LASTEXITCODE -ne 0) { throw 'Refusing restoration: the target database is unavailable.' }
$infoText = $infoOutput -join "`n"
if ($infoText -notmatch '(?s)\{\s*"uuid"\s*:\s*"([^"]+)"') { throw 'Could not verify the target database identity.' }
if ($Matches[1] -eq $productionId) { throw 'Refusing restoration: target resolves to the production database.' }
if ($infoText -notmatch '"num_tables"\s*:\s*(\d+)') { throw 'Could not verify the target database is empty.' }
if ([int]$Matches[1] -ne 0) { throw 'Refusing restoration: the test database must be empty.' }
$plain = Join-Path ([IO.Path]::GetTempPath()) ("fox-digital-restore-" + [Guid]::NewGuid().ToString('N') + '.sql')
$prepared = "$plain.prepared.sql"
try {
    $entropy = [Text.Encoding]::UTF8.GetBytes('FoxDigital-D1-backup-v1')
    $protected = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $BackupPath))
    $data = [Security.Cryptography.ProtectedData]::Unprotect($protected,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [IO.File]::WriteAllBytes($plain,$data)
    python (Join-Path $PSScriptRoot 'prepare-d1-restore.py') $plain $prepared
    if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the SQL export.' }
    & node (Join-Path $repo 'node_modules/wrangler/bin/wrangler.js') d1 execute $Database --remote --file $prepared
    if ($LASTEXITCODE -ne 0) { throw 'The test-database restoration failed.' }
} finally {
    Remove-Item -LiteralPath $plain,$prepared -Force -ErrorAction SilentlyContinue
}
Write-Output "Restored the encrypted export into isolated database $Database. Verify tables and migration rows before using it."
