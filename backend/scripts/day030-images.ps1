[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Backup', 'Restore')]
  [string]$Action,
  [Parameter(Mandatory = $true)]
  [string]$Directory,
  [Parameter(Mandatory = $true)]
  [string]$Archive,
  [switch]$WritesStopped
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\')).TrimEnd('\')
$directoryPath = (Resolve-Path -LiteralPath $Directory).Path.TrimEnd('\')
$archivePath = [IO.Path]::GetFullPath($Archive)
$archiveParent = (Resolve-Path -LiteralPath (Split-Path -Parent $archivePath)).Path.TrimEnd('\')
$archivePath = Join-Path $archiveParent ([IO.Path]::GetFileName($archivePath))

if (-not (Test-Path -LiteralPath $directoryPath -PathType Container)) {
  throw 'Image directory must already exist'
}
foreach ($candidate in @($directoryPath, $archiveParent)) {
  if ($candidate.Equals($repositoryRoot, [StringComparison]::OrdinalIgnoreCase) -or
      $candidate.StartsWith("$repositoryRoot\", [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Image backups and restore targets must be outside the repository'
  }
  $current = Get-Item -LiteralPath $candidate -Force
  while ($null -ne $current) {
    if (($current.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
      throw 'Image backup paths must not traverse reparse points'
    }
    $current = $current.Parent
  }
}
if ($archiveParent.Equals($directoryPath, [StringComparison]::OrdinalIgnoreCase) -or
    $archiveParent.StartsWith("$directoryPath\", [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Archive must be outside the image directory'
}

if ($Action -eq 'Backup') {
  if (-not $WritesStopped) {
    throw 'Stop image and database writes before taking a coordinated backup'
  }
  if (Test-Path -LiteralPath $archivePath) { throw 'Refusing to overwrite an existing archive' }
  if (Test-Path -LiteralPath "$archivePath.sha256") { throw 'Refusing to overwrite an existing checksum' }
  $entries = @(Get-ChildItem -LiteralPath $directoryPath -Force -Recurse)
  if (@($entries | Where-Object { ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 }).Count -ne 0) {
    throw 'Image directory contains a reparse point'
  }
  [IO.Compression.ZipFile]::CreateFromDirectory($directoryPath, $archivePath)
  $zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
  try {
    foreach ($entry in $zip.Entries) {
      $stream = $entry.Open()
      try { $stream.CopyTo([IO.Stream]::Null) } finally { $stream.Dispose() }
    }
  } finally {
    $zip.Dispose()
  }
  $hash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash
  [IO.File]::WriteAllText("$archivePath.sha256", "$hash  $([IO.Path]::GetFileName($archivePath))`r`n", [Text.Encoding]::ASCII)
  [PSCustomObject]@{
    CreatedUtc = (Get-Date).ToUniversalTime().ToString('o')
    Archive = [IO.Path]::GetFileName($archivePath)
    Files = @($entries | Where-Object { -not $_.PSIsContainer }).Count
    Bytes = (Get-Item -LiteralPath $archivePath).Length
    SHA256 = $hash
  } | Export-Csv -LiteralPath (Join-Path $archiveParent 'image-inventory.csv') -Append -NoTypeInformation -Encoding UTF8
  Write-Output "Image archive and checksum created: $archivePath"
  return
}

if (@(Get-ChildItem -LiteralPath $directoryPath -Force).Count -ne 0) {
  throw 'Restore target must be empty'
}
if (-not (Test-Path -LiteralPath $archivePath -PathType Leaf) -or
    -not (Test-Path -LiteralPath "$archivePath.sha256" -PathType Leaf)) {
  throw 'Image archive and checksum are required'
}
$checksum = (Get-Content -LiteralPath "$archivePath.sha256" -Raw).Trim()
if ($checksum -notmatch '^([a-fA-F0-9]{64})  ([^\r\n]+)$' -or
    $Matches[2] -ne [IO.Path]::GetFileName($archivePath)) {
  throw 'Image checksum file is invalid'
}
$expectedHash = $Matches[1]
if ((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne $expectedHash) {
  throw 'Image archive checksum mismatch'
}
$zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
try {
  $names = @{}
  foreach ($entry in $zip.Entries) {
    $name = $entry.FullName.Replace('/', '\')
    $destination = [IO.Path]::GetFullPath((Join-Path $directoryPath $name))
    if ([IO.Path]::IsPathRooted($name) -or
        -not $destination.StartsWith("$directoryPath\", [StringComparison]::OrdinalIgnoreCase) -or
        $names.ContainsKey($destination)) {
      throw 'Image archive contains an unsafe or duplicate path'
    }
    $names[$destination] = $true
    $unixType = ($entry.ExternalAttributes -shr 16) -band 0xF000
    if ($unixType -eq 0xA000) { throw 'Image archive contains a symbolic link' }
  }
} finally {
  $zip.Dispose()
}
[IO.Compression.ZipFile]::ExtractToDirectory($archivePath, $directoryPath)
Write-Output "Image archive checksum validated and restored to: $directoryPath"
