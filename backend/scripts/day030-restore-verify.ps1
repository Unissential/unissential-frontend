[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$BackupFile,
  [Parameter(Mandatory = $true)]
  [ValidateRange(1, 65535)]
  [int]$TargetPort,
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^unissential_restore_verify_[a-z0-9_]+$')]
  [string]$TargetDatabase,
  [string]$ConfigPath = (Join-Path $env:LOCALAPPDATA 'Unissential\backend.env')
)

$ErrorActionPreference = 'Stop'
$recoveryRoot = Join-Path $env:LOCALAPPDATA 'Unissential\day029-recovery-20261208'
$pgBin = Join-Path $recoveryRoot 'pgsql\bin'
if ($TargetPort -eq 55433 -or $TargetPort -eq 55436) {
  throw 'Restore verification requires an isolated database port, never 55433 or the active port 55436'
}

$resolvedBackup = (Resolve-Path -LiteralPath $BackupFile).Path
$checksumFile = "$resolvedBackup.sha256"
if (-not (Test-Path -LiteralPath $checksumFile -PathType Leaf)) {
  throw 'Backup checksum file is missing'
}
$checksum = (Get-Content -LiteralPath $checksumFile -Raw).Trim()
if ($checksum -notmatch '^([a-fA-F0-9]{64})  ([^\r\n]+)$' -or
    $Matches[2] -ne [IO.Path]::GetFileName($resolvedBackup)) {
  throw 'Backup checksum file is invalid'
}
if ((Get-FileHash -LiteralPath $resolvedBackup -Algorithm SHA256).Hash -ne $Matches[1]) {
  throw 'Backup checksum does not match the archive'
}
$archive = Join-Path $pgBin 'pg_restore.exe'
$psql = Join-Path $pgBin 'psql.exe'
$pgIsReady = Join-Path $pgBin 'pg_isready.exe'
foreach ($tool in @($archive, $psql, $pgIsReady)) {
  if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { throw "Required PostgreSQL tool is missing: $tool" }
}

$line = Get-Content -LiteralPath $ConfigPath |
  Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } |
  Select-Object -First 1
if (-not $line) { throw 'DATABASE_URL is missing from protected backend configuration' }
$value = ($line -split '=', 2)[1].Trim()
if ($value.Length -ge 2 -and $value[0] -eq '"' -and $value[$value.Length - 1] -eq '"') {
  $value = $value.Substring(1, $value.Length - 2)
} elseif ($value.Length -ge 2 -and $value[0] -eq "'" -and $value[$value.Length - 1] -eq "'") {
  $value = $value.Substring(1, $value.Length - 2)
}
try { $uri = [Uri]$value } catch { throw 'Protected DATABASE_URL is invalid' }
$sourceDatabase = [Uri]::UnescapeDataString($uri.AbsolutePath.TrimStart('/'))
$approvedConfiguration = $uri.Port -eq 55436 -and
  $sourceDatabase -eq 'unissential_test_day022_cdbe73959190_migration'
$isolatedConfiguration = $uri.Port -eq $TargetPort -and $sourceDatabase -eq $TargetDatabase
if ($uri.Scheme -notin @('postgres', 'postgresql') -or
    $uri.Host -ne '127.0.0.1' -or -not ($approvedConfiguration -or $isolatedConfiguration)) {
  throw 'Configuration must identify the approved source or the explicitly named isolated target'
}
$separator = $uri.UserInfo.IndexOf(':')
if ($separator -lt 1) { throw 'Protected DATABASE_URL has no database user credentials' }
$username = [Uri]::UnescapeDataString($uri.UserInfo.Substring(0, $separator))
$password = [Uri]::UnescapeDataString($uri.UserInfo.Substring($separator + 1))
$escape = { param([string]$Field) $Field.Replace('\', '\\').Replace(':', '\:') }
$passFile = Join-Path $env:TEMP ('unissential-day030-restore-' + [Guid]::NewGuid().ToString('N') + '.pgpass')
$passLine = @(
  (& $escape '127.0.0.1'),
  $TargetPort,
  (& $escape $TargetDatabase),
  (& $escape $username),
  (& $escape $password)
) -join ':'
New-Item -ItemType File -Path $passFile | Out-Null
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$security = New-Object System.Security.AccessControl.FileSecurity
$security.SetAccessRuleProtection($true, $false)
$security.SetOwner($identity.User)
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
  $identity.User,
  [Security.AccessControl.FileSystemRights]::FullControl,
  [Security.AccessControl.AccessControlType]::Allow
)
$security.AddAccessRule($rule)
Set-Acl -LiteralPath $passFile -AclObject $security
[IO.File]::WriteAllText($passFile, $passLine, (New-Object System.Text.UTF8Encoding($false)))
$previousPassFile = $env:PGPASSFILE
$env:PGPASSFILE = $passFile

try {
  $null = & $archive --list $resolvedBackup
  if ($LASTEXITCODE -ne 0) { throw 'Backup archive validation failed' }

  & $pgIsReady --host 127.0.0.1 --port $TargetPort --username $username --dbname $TargetDatabase
  if ($LASTEXITCODE -ne 0) { throw 'Isolated restore target is not accepting connections' }

  $restoreVersion = & $archive --version
  if ($LASTEXITCODE -ne 0 -or $restoreVersion -notmatch 'PostgreSQL\)\s+(\d+)') {
    throw 'Could not determine pg_restore version'
  }
  $restoreMajor = [int]$Matches[1]
  $serverVersion = & $psql --no-password --no-psqlrc --host 127.0.0.1 --port $TargetPort --username $username --dbname $TargetDatabase --tuples-only --no-align --command 'SHOW server_version_num;'
  if ($LASTEXITCODE -ne 0 -or "$serverVersion".Trim() -notmatch '^\d+$') {
    throw 'Could not determine isolated target PostgreSQL version'
  }
  if ($restoreMajor -gt [math]::Floor([int]("$serverVersion".Trim()) / 10000)) {
    throw 'The target PostgreSQL major version is older than pg_restore; use matching compatible tools and server'
  }

  $existingTables = & $psql --no-password --no-psqlrc --host 127.0.0.1 --port $TargetPort --username $username --dbname $TargetDatabase --tuples-only --no-align --command "SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public';"
  if ($LASTEXITCODE -ne 0) { throw 'Could not verify the restore target database' }
  if ([int]("$existingTables".Trim()) -ne 0) {
    throw 'Restore target is not empty; refusing to overwrite or clean existing data'
  }

  & $archive --exit-on-error --no-owner --no-acl --host 127.0.0.1 --port $TargetPort --username $username --dbname $TargetDatabase $resolvedBackup
  if ($LASTEXITCODE -ne 0) { throw 'Restore failed; inspect the isolated target before retrying' }

  $verificationQuery = @"
SELECT
  current_database(),
  current_setting('server_version'),
  (SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public'),
  (SELECT count(*) FROM pg_catalog.pg_constraint WHERE contype = 'f' AND convalidated AND connamespace = 'public'::regnamespace),
  (SELECT count(*) FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND i.indisvalid),
  (SELECT count(*) FROM public."_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL);
"@
  $result = & $psql --no-password --no-psqlrc --host 127.0.0.1 --port $TargetPort --username $username --dbname $TargetDatabase --tuples-only --no-align --field-separator '|' --command $verificationQuery
  if ($LASTEXITCODE -ne 0) { throw 'Post-restore schema and migration verification failed' }
  Write-Output 'Restore verified in the explicitly named isolated target:'
  Write-Output $result
  Write-Output 'The target database was left intact for inspection; this script never drops databases or cleans restored data.'
} finally {
  if ($null -eq $previousPassFile) {
    Remove-Item Env:PGPASSFILE -ErrorAction SilentlyContinue
  } else {
    $env:PGPASSFILE = $previousPassFile
  }
  if (Test-Path -LiteralPath $passFile) {
    Remove-Item -LiteralPath $passFile -Force
  }
}
