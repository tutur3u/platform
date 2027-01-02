# Packs the built app twice (this version and the next) and signs both with a key
# that exists only on this hosted machine. Nothing signed leaves the run.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted Windows only' }

$publisher = 'CN=0AC0922B-9A14-4E11-AC48-1A1AC49C81E1'
$out = (New-Item -ItemType Directory -Path "$env:RUNNER_TEMP\msix").FullName
$app = Split-Path (Split-Path $env:TUTURUUU_BUILT)
# The Store's version is the app's version with one added to its first number.
$version = [version](Get-Content "$app\package.json" -Raw | ConvertFrom-Json).version
$versions = "$($version.Major + 1).$($version.Minor).$($version.Build).0",
    "$($version.Major + 1).$($version.Minor).$($version.Build + 1).0"

$key = New-SelfSignedCertificate -Type Custom -Subject $publisher -KeyUsage DigitalSignature `
    -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddHours(2) `
    -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
try {
    Export-Certificate -Cert $key -FilePath "$out\test.cer" | Out-Null
    Import-Certificate -FilePath "$out\test.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
    $signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Filter signtool.exe -Recurse |
        Where-Object { $_.Directory.Name -eq 'x64' } | Sort-Object FullName -Descending | Select-Object -First 1
    foreach ($number in 0, 1) {
        $file = "$out\package-$number.msix"
        & "$PSScriptRoot\pack.ps1" -Build $env:TUTURUUU_BUILT -Icon "$app\assets\app-icons\plain\light.png" `
            -Version $versions[$number] -Out $file
        & $signtool.FullName sign /q /fd SHA256 /sha1 $key.Thumbprint /s My $file
        Write-Host "Packed and test-signed $($versions[$number]), $((Get-Item $file).Length) bytes"
    }
} finally { Remove-Item "Cert:\CurrentUser\My\$($key.Thumbprint)" -DeleteKey }
