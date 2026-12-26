# Downloads portable Node.js (official build from nodejs.org) into the "runtime" folder next to this script.
# Nothing is installed system-wide. The download is verified against a pinned SHA-256 hash.
$ErrorActionPreference = 'Stop'
$ver = 'v22.24.0'
$arm = ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') -or ($env:PROCESSOR_ARCHITEW6432 -eq 'ARM64')
if ($arm) { $arch = 'arm64'; $sha = '05f458a6f16a9f035b1ee8e007416892b081fc3e3ce89f8f60feba99a8efae61' }
else      { $arch = 'x64';   $sha = '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366' }
$name = "node-$ver-win-$arch"
$url  = "https://nodejs.org/dist/$ver/$name.zip"
$tmp  = Join-Path $env:TEMP "hifi-node-setup"
$zip  = Join-Path $tmp "$name.zip"
$dest = Join-Path $PSScriptRoot 'runtime'
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $ProgressPreference = 'SilentlyContinue'
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  New-Item -ItemType Directory -Path $tmp | Out-Null
  Write-Host "Downloading $url"
  Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip
  $got = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
  if ($got -ne $sha) { throw "Checksum mismatch (got $got). The file was not used." }
  Write-Host "Unpacking..."
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
  Move-Item (Join-Path $tmp $name) $dest
  Write-Host "Done."
} catch {
  Write-Host "ERROR: $($_.Exception.Message)"
  exit 1
} finally {
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}
