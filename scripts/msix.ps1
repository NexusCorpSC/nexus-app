# Packs src-tauri/target/release/nexus-app.exe into the MSIX submitted to the
# Microsoft Store. Tauri only makes .exe and .msi installers.
#
# The package is left unsigned: the Store signs it once certified.
# See docs/publication.md.

$ErrorActionPreference = 'Stop'

$root = Split-Path $PSScriptRoot -Parent
$msix = Join-Path $root 'src-tauri/msix'
$release = Join-Path $root 'src-tauri/target/release'
$exe = Join-Path $release 'nexus-app.exe'
$out = Join-Path $release 'bundle/msix'
$stage = Join-Path $out 'layout'

if (-not (Test-Path $exe)) {
  throw "$exe is missing: run ``npm run tauri:build:store``, which compiles it first."
}

# The newest Windows SDK installed.
$sdk = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\makeappx.exe" -ErrorAction SilentlyContinue |
  Sort-Object { [version]$_.Directory.Parent.Name } |
  Select-Object -Last 1
if (-not $sdk) { throw 'No Windows SDK found: makeappx.exe is needed.' }
$makeappx = $sdk.FullName
$makepri = Join-Path $sdk.DirectoryName 'makepri.exe'

# Native commands do not raise on their own.
function Invoke-Tool([string]$tool, [string[]]$arguments) {
  & $tool @arguments
  if ($LASTEXITCODE -ne 0) { throw "$(Split-Path $tool -Leaf) failed ($LASTEXITCODE)." }
}

$identity = Get-Content (Join-Path $msix 'identity.json') -Raw | ConvertFrom-Json
$version = [version](Get-Content (Join-Path $root 'src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json).version

# The Store refuses a first number of 0 and keeps the fourth one for itself.
# Adding one to the first, always, keeps versions growing past 1.0.0:
# 0.69.1 is 1.69.1.0, and 1.0.0 will be 2.0.0.0.
$packageVersion = "$($version.Major + 1).$($version.Minor).$($version.Build).0"

if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item $stage -ItemType Directory -Force | Out-Null

Copy-Item $exe $stage
Copy-Item (Join-Path $msix 'assets') (Join-Path $stage 'Assets') -Recurse

$manifest = Get-Content (Join-Path $msix 'AppxManifest.xml') -Raw -Encoding utf8
$values = @{
  name                 = $identity.name
  publisher            = $identity.publisher
  publisherDisplayName = $identity.publisherDisplayName
  displayName          = $identity.displayName
  version              = $packageVersion
}
foreach ($key in $values.Keys) {
  $manifest = $manifest.Replace("{{$key}}", [Security.SecurityElement]::Escape($values[$key]))
}
$manifestPath = Join-Path $stage 'AppxManifest.xml'
[IO.File]::WriteAllText($manifestPath, $manifest)

# The index that picks an icon by size and screen scale.
Invoke-Tool $makepri @('new', '/pr', $stage, '/cf', (Join-Path $msix 'priconfig.xml'),
  '/mn', $manifestPath, '/of', (Join-Path $stage 'resources.pri'), '/o')

$package = Join-Path $out "Nexus-App_$($version)_x64.msix"
Invoke-Tool $makeappx @('pack', '/d', $stage, '/p', $package, '/o')

Write-Host "$package ($($identity.name) $packageVersion)"
if ($identity.provisional) {
  Write-Warning 'Provisional identity: Partner Center will refuse this package. Fill in src-tauri/msix/identity.json.'
}
