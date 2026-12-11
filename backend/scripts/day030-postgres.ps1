[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Health', 'Backup')]
  [string]$Action,
  [string]$ConfigPath = (Join-Path $env:LOCALAPPDATA 'Unissential\backend.env'),
  [string]$BackupDirectory = (Join-Path $env:LOCALAPPDATA 'Unissential\day030-backups')
)

$ErrorActionPreference = 'Stop'
$recoveryRoot = Join-Path $env:LOCALAPPDATA 'Unissential\day029-recovery-20261208'
$pgBin = Join-Path $recoveryRoot 'pgsql\bin'
$expectedDatabase = 'unissential_test_day022_cdbe73959190_migration'
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\'))

function Read-DatabaseConfiguration {
  if (-not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
    throw 'Protected backend configuration file is unavailable'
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
  $databaseName = [Uri]::UnescapeDataString($uri.AbsolutePath.TrimStart('/'))
  $approvedTarget = $uri.Port -eq 55436 -and $databaseName -eq $expectedDatabase
  $syntheticTarget = $uri.Port -notin @(55433, 55436) -and
    $databaseName -match '^unissential_test_day\d{3}_[a-f0-9]{12}_migration$'
  if ($uri.Scheme -notin @('postgres', 'postgresql') -or
      $uri.Host -ne '127.0.0.1' -or
      -not ($approvedTarget -or $syntheticTarget)) {
    throw 'Backup requires the approved active database or a named isolated loopback test database'
  }

  $separator = $uri.UserInfo.IndexOf(':')
  if ($separator -lt 1) { throw 'Protected DATABASE_URL has no database user credentials' }
  return @{
    Host = $uri.Host
    Port = $uri.Port
    Database = $databaseName
    Username = [Uri]::UnescapeDataString($uri.UserInfo.Substring(0, $separator))
    Password = [Uri]::UnescapeDataString($uri.UserInfo.Substring($separator + 1))
  }
}

function ConvertTo-PgPassField([string]$Value) {
  return $Value.Replace('\', '\\').Replace(':', '\:')
}

function New-ProtectedPassFile($DatabaseConfiguration, [int]$Port, [string]$Database) {
  $passFile = Join-Path $env:TEMP ('unissential-day030-' + [Guid]::NewGuid().ToString('N') + '.pgpass')
  $line = @(
    (ConvertTo-PgPassField '127.0.0.1'),
    $Port,
    (ConvertTo-PgPassField $Database),
    (ConvertTo-PgPassField $DatabaseConfiguration.Username),
    (ConvertTo-PgPassField $DatabaseConfiguration.Password)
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
  [IO.File]::WriteAllText($passFile, $line, (New-Object System.Text.UTF8Encoding($false)))
  return $passFile
}

foreach ($tool in @('pg_isready.exe', 'psql.exe', 'pg_dump.exe', 'pg_restore.exe')) {
  if (-not (Test-Path -LiteralPath (Join-Path $pgBin $tool) -PathType Leaf)) {
    throw "Required PostgreSQL tool is missing: $tool"
  }
}

$configuration = Read-DatabaseConfiguration
$passFile = New-ProtectedPassFile $configuration $configuration.Port $configuration.Database
$previousPassFile = $env:PGPASSFILE
$env:PGPASSFILE = $passFile

try {
  if ($Action -eq 'Health') {
    & (Join-Path $pgBin 'pg_isready.exe') --host $configuration.Host --port $configuration.Port --username $configuration.Username --dbname $configuration.Database
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL is not accepting connections' }
    & (Join-Path $pgBin 'psql.exe') --no-password --no-psqlrc --host $configuration.Host --port $configuration.Port --username $configuration.Username --dbname $configuration.Database --command "SELECT current_database(), current_setting('server_version');"
    if ($LASTEXITCODE -ne 0) { throw 'Authenticated PostgreSQL health query failed' }
    return
  }

  $resolvedBackupDirectory = [IO.Path]::GetFullPath($BackupDirectory)
  $repositoryPrefix = $repositoryRoot.TrimEnd('\') + '\'
  if ($resolvedBackupDirectory.Equals($repositoryRoot, [StringComparison]::OrdinalIgnoreCase) -or
      $resolvedBackupDirectory.StartsWith($repositoryPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Database backups must be stored outside the repository'
  }
  New-Item -ItemType Directory -Path $resolvedBackupDirectory -Force | Out-Null

  $timestamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
  $dumpName = "unissential_day030_$timestamp.dump"
  $dumpPath = Join-Path $resolvedBackupDirectory $dumpName
  if (Test-Path -LiteralPath $dumpPath) { throw 'Refusing to overwrite an existing backup' }

  & (Join-Path $pgBin 'pg_dump.exe') --no-password --format=custom --no-owner --no-acl --host $configuration.Host --port $configuration.Port --username $configuration.Username --dbname $configuration.Database --file $dumpPath
  if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed; any partial file was preserved for inspection' }

  $null = & (Join-Path $pgBin 'pg_restore.exe') --list $dumpPath
  if ($LASTEXITCODE -ne 0) { throw 'Backup archive validation failed; the archive was preserved' }

  $hash = (Get-FileHash -LiteralPath $dumpPath -Algorithm SHA256).Hash
  [IO.File]::WriteAllText("$dumpPath.sha256", "$hash  $dumpName`r`n", [Text.Encoding]::ASCII)
  $inventoryPath = Join-Path $resolvedBackupDirectory 'inventory.csv'
  [PSCustomObject]@{
    CreatedUtc = (Get-Date).ToUniversalTime().ToString('o')
    Database = $configuration.Database
    Archive = $dumpName
    Bytes = (Get-Item -LiteralPath $dumpPath).Length
    SHA256 = $hash
    ArchiveValidated = $true
  } | Export-Csv -LiteralPath $inventoryPath -Append -NoTypeInformation -Encoding UTF8

  Write-Output "Backup created and validated: $dumpPath"
  Write-Output "SHA256: $hash"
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
