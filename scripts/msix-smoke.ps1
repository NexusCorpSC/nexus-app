# Installs the MSIX and checks that the app starts from it. Meant for CI: it
# trusts a throwaway certificate and writes settings to the user's profile.

$ErrorActionPreference = 'Stop'

$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root 'src-tauri/target/release/bundle/msix'
$identity = Get-Content (Join-Path $root 'src-tauri/msix/identity.json') -Raw | ConvertFrom-Json
$work = Join-Path $out 'smoke'
New-Item $work -ItemType Directory -Force | Out-Null

# Windows only installs signed packages. The copy is signed, not the package
# itself, which goes to the Store as it is.
$test = Join-Path $work 'test.msix'
Copy-Item (Get-ChildItem "$out/*.msix" | Select-Object -First 1).FullName $test

$certificate = New-SelfSignedCertificate -Type Custom -Subject $identity.publisher `
  -KeyUsage DigitalSignature -CertStoreLocation Cert:\CurrentUser\My `
  -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
$cer = Join-Path $work 'test.cer'
Export-Certificate -Cert $certificate -FilePath $cer | Out-Null
Import-Certificate -FilePath $cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null

$signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\signtool.exe" |
  Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1
& $signtool.FullName sign /fd SHA256 /sha1 $certificate.Thumbprint $test
if ($LASTEXITCODE -ne 0) { throw 'signtool failed.' }

# Settings left by the .exe version, which the package must pick up.
$settings = Join-Path $env:APPDATA 'services.nexus.app/settings.json'
New-Item (Split-Path $settings) -ItemType Directory -Force | Out-Null
Set-Content $settings '{"locale":"es"}'

Add-AppxPackage $test
$package = Get-AppxPackage $identity.name
if (-not $package) { throw 'The package is not installed.' }

Start-Process "shell:AppsFolder\$($package.PackageFamilyName)!App"
Start-Sleep -Seconds 25

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds
$shot = New-Object Drawing.Bitmap $bounds.Width, $bounds.Height
[Drawing.Graphics]::FromImage($shot).CopyFromScreen(0, 0, 0, 0, $shot.Size)
$shot.Save((Join-Path $work 'screen.png'))

# New files of a packaged app land in its own folder, not in the real AppData.
$log = Join-Path $env:LOCALAPPDATA "Packages/$($package.PackageFamilyName)/LocalCache/Local/services.nexus.app/logs/nexus-app.log"
if (-not (Test-Path $log)) { throw "No log at ${log}: the app did not start." }
Get-Content $log
Write-Host "settings after the run: $(Get-Content $settings -Raw)"

if (-not (Select-String -Path $log -SimpleMatch $package.PackageFullName -Quiet)) {
  throw 'The app does not know it runs from a package: it would try to update itself.'
}
if (-not (Get-Process nexus-app -ErrorAction SilentlyContinue)) { throw 'The app is no longer running.' }
if (-not (Get-Process msedgewebview2 -ErrorAction SilentlyContinue)) { throw 'The app shows no window.' }

Write-Host "$($package.PackageFullName) runs."
