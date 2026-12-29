param([Parameter(Mandatory)][array]$Packages, [Parameter(Mandatory)][string]$EngineHash, [Parameter(Mandatory)][string]$Work)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:HOST_TYPE -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or $Packages.Count -ne 2) {
    throw 'Requires two builds on a disposable Windows runner'
}
$name = 'Tuturuuu.Tuturuuu'
$family = 'Tuturuuu.Tuturuuu_3fbz370g3eega'
$publisher = 'CN=0AC0922B-9A14-4E11-AC48-1A1AC49C81E1'
if (Get-AppxPackage -Name $name) { throw 'Refusing to replace another installation' }
$tools = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
$sign = Get-ChildItem $tools -Filter signtool.exe -Recurse |
    Where-Object { $_.Directory.Name -eq 'x64' } | Sort-Object FullName -Descending | Select-Object -First 1
if (!$sign) { throw 'Missing Windows SDK SignTool' }

function Test-Window($Installed) {
    $path = Join-Path $Installed.InstallLocation 'Tuturuuu.exe'
    $start = Get-Date
    Start-Process explorer.exe "shell:AppsFolder\$family!Tuturuuu"
    $app = $null
    try {
        do {
            Start-Sleep -Milliseconds 750
            $app = Get-Process -Name Tuturuuu -ErrorAction SilentlyContinue |
                Where-Object { $_.Path -eq $path -and $_.StartTime -ge $start -and $_.MainWindowHandle -ne 0 } |
                Select-Object -First 1
        } until ($app -or (Get-Date) -ge $start.AddSeconds(60))
        if (!$app) { throw 'No visible installed app window' }
        if ($app.WaitForExit(3500)) { throw 'Installed app closed during startup' }
        $app.Refresh()
        if (!$app.Responding -or !$app.MainWindowHandle) { throw 'Unresponsive window' }
        Write-Host "Responsive installed window $($Installed.Version)"
        if (!$app.CloseMainWindow() -or !$app.WaitForExit(20000)) { throw 'App did not close' }
    } finally {
        if ($app -and !$app.HasExited) { $app.Kill($true) }
    }
}

$cert = $null
$owned = @()
try {
    $cert = New-SelfSignedCertificate -Type Custom -Subject $publisher -KeyUsage DigitalSignature -KeyExportPolicy NonExportable -CertStoreLocation 'Cert:\CurrentUser\My' -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3','2.5.29.19={text}')
    $cer = Join-Path $Work 'test.cer'
    Export-Certificate -Cert $cert -FilePath $cer | Out-Null
    Import-Certificate -FilePath $cer -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null
    foreach ($item in $Packages) {
        $signed = "$Work/test-$($item.Version).msix"
        Copy-Item -LiteralPath $item.Path -Destination $signed
        & $sign.FullName sign /fd SHA256 /sha1 $cert.Thumbprint $signed
        if ($LASTEXITCODE) { throw 'MSIX test signature failed' }
        & $sign.FullName verify /pa $signed
        if ($LASTEXITCODE) { throw 'MSIX verification failed' }
        $owned += "Tuturuuu.Tuturuuu_$($item.Version)_x64__3fbz370g3eega"
        Add-AppxPackage -Path $signed
        $app = Get-AppxPackage -Name $name
        if (!$app -or $app.PackageFullName -cne $owned[-1] -or $app.PackageFamilyName -cne $family -or
            $app.Publisher -cne $publisher -or $app.Status -ne 'Ok' -or $app.IsDevelopmentMode) {
            throw 'Unexpected installed package'
        }
        $resources = Join-Path $app.InstallLocation 'resources'
        Assert-Hash "$resources/app.asar" $item.AppHash
        Assert-Hash "$resources/lumen/lumen.exe" $EngineHash
        Write-Host "Installed and verified $($item.Version)"
        Test-Window $app
        $profile = "$env:LOCALAPPDATA/Packages/$family/LocalState/engine-check"
        $stage = if ($owned.Count -eq 1) { 'create' } else { 'updated' }
        node "$PSScriptRoot/service.mjs" "$resources/lumen/lumen.exe" $EngineHash $profile $stage
        if ($owned.Count -eq 1) {
            Test-Window $app
            node "$PSScriptRoot/service.mjs" "$resources/lumen/lumen.exe" $EngineHash $profile restart
        }
    }
} finally {
    try {
        $installed = Get-AppxPackage -Name $name
        if ($installed -and $owned -ccontains $installed.PackageFullName) {
            Remove-AppxPackage -Package $installed.PackageFullName
            if (Get-AppxPackage -Name $name) { throw 'Package remains installed' }
            Write-Host 'Verified uninstall'
        }
    } finally {
        if ($cert) {
            $trust = "Cert:\LocalMachine\TrustedPeople\$($cert.Thumbprint)"
            $private = "Cert:\CurrentUser\My\$($cert.Thumbprint)"
            try { if (Test-Path $trust) { Remove-Item $trust } }
            finally { Remove-Item $private -DeleteKey }
            if ((Test-Path $trust) -or (Test-Path $private)) { throw 'Temporary certificate remains' }
        }
    }
}
