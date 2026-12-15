param([string]$OutputDirectory = "$env:USERPROFILE\Documents\FoxDigitalBackups")
$ErrorActionPreference = 'Stop'
$productionId = 'b2188c94-3497-49e8-bd93-d741f457f26a'
$repo = Split-Path -Parent $PSScriptRoot
$wrangler = Join-Path $repo 'node_modules/wrangler/bin/wrangler.js'
$infoOutput = & node $wrangler d1 info fox-digital --json 2>$null
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the production database.' }
$infoText = $infoOutput -join "`n"
if ($infoText -notmatch '(?s)\{\s*"uuid"\s*:\s*"([^"]+)"' -or $Matches[1] -ne $productionId) { throw 'Production database identity did not match the expected Fox Digital D1 database.' }
if ($infoText -notmatch '"num_tables"\s*:\s*(\d+)') { throw 'Could not read the production table count.' }
$tableCount = [int]$Matches[1]

if (!(Test-Path -LiteralPath $OutputDirectory)) { New-Item -ItemType Directory -Path $OutputDirectory | Out-Null }
$account = (whoami).Trim()
$aclOutput = & icacls $OutputDirectory /inheritance:r /grant:r "$account`:(OI)(CI)F" 'SYSTEM:(OI)(CI)F'
if ($LASTEXITCODE -ne 0) { throw 'Could not restrict backup directory permissions.' }
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$base = "fox-digital-prod-$stamp"
$plain = Join-Path $OutputDirectory "$base.sql"
$sealed = "$plain.dpapi"
$manifestPath = Join-Path $OutputDirectory "$base.manifest.json"
if ((Test-Path -LiteralPath $plain) -or (Test-Path -LiteralPath $sealed) -or (Test-Path -LiteralPath $manifestPath)) { throw 'Refusing to overwrite a previous backup.' }

try {
    # Wrangler's export can briefly make this D1 database unavailable; its signed download URL is captured, not printed.
    $exportOutput = & node $wrangler d1 export fox-digital --remote --output $plain --compatibility d1 2>&1
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $plain)) { throw 'D1 export failed. Review Wrangler logs without sharing signed URLs.' }
    $outputText = $exportOutput -join "`n"
    if ($outputText -match 'Logs were written to "([^"]+)"') {
        $logPath = $Matches[1]
        if (Test-Path -LiteralPath $logPath) {
            $logText = Get-Content -LiteralPath $logPath -Raw
            $redactedLog = [regex]::Replace($logText, 'https://[^\s"''<>]+X-Amz-Signature=[^\s"''<>]+', '[REDACTED TEMPORARY D1 EXPORT URL]')
            if ($redactedLog -ne $logText) { Set-Content -LiteralPath $logPath -Value $redactedLog -Encoding utf8 }
        }
    }
    $data = [IO.File]::ReadAllBytes($plain)
    $entropy = [Text.Encoding]::UTF8.GetBytes('FoxDigital-D1-backup-v1')
    $protected = [Security.Cryptography.ProtectedData]::Protect($data,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [IO.File]::WriteAllBytes($sealed,$protected)
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $sealed).Hash
    $manifest = [ordered]@{
        database = 'fox-digital'
        databaseId = $productionId
        createdUtc = (Get-Date).ToUniversalTime().ToString('o')
        backupFile = (Split-Path -Leaf $sealed)
        format = 'Cloudflare D1 Wrangler SQL export'
        encryption = 'Windows DPAPI CurrentUser'
        plainSqlBytes = $data.Length
        encryptedSha256 = $hash
        tableCount = $tableCount
    } | ConvertTo-Json
    Set-Content -LiteralPath $manifestPath -Value $manifest -Encoding utf8
    Remove-Item -LiteralPath $plain -Force
    Write-Output "Encrypted D1 export created: $sealed"
    Write-Output "Manifest: $manifestPath"
    Write-Output "SHA-256: $hash"
} catch {
    Remove-Item -LiteralPath $plain -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $sealed -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $manifestPath -Force -ErrorAction SilentlyContinue
    throw
}
