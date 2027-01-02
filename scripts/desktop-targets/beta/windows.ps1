param([string]$App,[string]$OutputDir,[string]$EngineHash)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (!$IsWindows -or $env:HOST_TYPE -ne 'github-hosted' -or $env:RUNNER_ARCH -ne 'X64') {
    throw 'Requires hosted Windows x64'
}
Set-Location $App
& $env:BETA_BUN install --frozen-lockfile --ignore-scripts
& $env:BETA_BUN run build
& $env:BETA_NODE --test "$PSScriptRoot\windows-links.mjs" "$PSScriptRoot\windows-downloads.mjs" "$PSScriptRoot\windows-release.test.mjs"
if ($EngineHash -ne 'none') { & $env:BETA_NODE --test "$PSScriptRoot\windows-environment.mjs" }
& $env:BETA_BUN run build:pages
$config = Get-Content packaging/electron-builder.json -Raw | ConvertFrom-Json -AsHashtable
if ($config.productName -cne 'Tuturuuu' -or $config.appId -cne 'com.tuturuuu.desktop' -or
    $config.Contains('win') -or !$config.electronFuses.enableCookieEncryption -or
    !$config.electronFuses.enableEmbeddedAsarIntegrityValidation) { throw 'Wrong product or runtime policy' }
$files = @(@{from='windows-session.exe'; to='windows-session.exe'})
if ($EngineHash -ne 'none') {
    $files += @{from='engine';to='lumen';filter=@('lumen.exe','guardian.cjs')}
}
$config.win = @{extraResources=$files}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if ($version -cnotmatch '\A\d+\.\d+\.\d+\z') { throw 'Unknown version of the app' }
# Windows shows this as the version of the program. For the Mac it is the number
# of the build, such as 10101, which would become 10101.0.0.0 here.
$config.buildVersion = $version
$config | ConvertTo-Json -Depth 32 | Set-Content packaging/windows-beta.json -Encoding utf8NoBOM
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
& $env:BETA_BUN run electron-builder --config packaging/windows-beta.json --win dir --x64 --publish never "-c.electronDist=$env:BETA_ELECTRON_DIST"
$build = Join-Path $App 'release\win-unpacked'
$resources = Join-Path $build 'resources'
$addon = Join-Path $resources 'app.asar.unpacked\node_modules\better-sqlite3-multiple-ciphers\prebuilds\win32-x64.node'
if (!(Test-Path $addon) -or !(Test-Path "$build\Tuturuuu.exe")) { throw 'Missing Windows app or planner' }
if ($EngineHash -ne 'none') {
    if ((Get-FileHash "$resources\lumen\lumen.exe").Hash -ne $EngineHash -or
        (Get-FileHash "$resources\lumen\guardian.cjs").Hash -ne (Get-FileHash engine\guardian.cjs).Hash) {
        throw 'Wrong engine files'
    }
} elseif (Test-Path "$resources\lumen") { throw 'Unexpected engine' }
$work = (New-Item -ItemType Directory -Path "$env:RUNNER_TEMP\beta-installer").FullName
$compiler = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Inno Setup 6\ISCC.exe'
if (!(Test-Path -LiteralPath $compiler -PathType Leaf)) { throw 'Missing Inno Setup compiler' }
Write-Host "Inno Setup $((Get-Item $compiler).VersionInfo.FileVersion) $((Get-FileHash $compiler).Hash)"
$inno = Split-Path -Parent $compiler
Get-ChildItem -LiteralPath $inno -File -Recurse -Force | Sort-Object FullName | ForEach-Object {
    $relative = [IO.Path]::GetRelativePath($inno, $_.FullName)
    $hash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
    Write-Host "Inno Setup SHA256 $hash  $relative"
}
& $compiler /Qp "/DAppVersion=$version" "/DBuildRoot=$build" "/DOutputRoot=$work" "$PSScriptRoot\installer.iss"
$name = 'Tuturuuu-windows-x64-setup.exe'
$setup = Join-Path $work $name
$checksum = (Get-FileHash $setup).Hash
Write-Host "Installer $checksum $((Get-Item $setup).Length) bytes"
& "$PSScriptRoot\prove.ps1" -Setup $setup -Build $build -Digest $checksum -Version $version -EngineHash $EngineHash
$failed = $false
foreach ($check in 'copy','reveal') {
    $result = @{}
    $label = if ($check -eq 'copy') { 'Export and import a copy' } else { 'Show the files' }
    try {
        & "$PSScriptRoot\prove.ps1" -Setup $setup -Build $build -Digest $checksum -Version $version -EngineHash $EngineHash -Journey $check -Result $result
        $outcome = if ($check -eq 'reveal' -and !$result.Available) { 'not verified' } else { 'passed' }
    } catch {
        $where = $_.InvocationInfo.ScriptLineNumber
        if ($_.InvocationInfo.ScriptName -eq "$PSScriptRoot\prove.ps1") { Write-Host "File check failed in prove.ps1 line $where" }
        $outcome = 'failed'
        $failed = $true
    }
    Write-Host "$label $outcome"
    Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value "- $label $outcome"
}
if ($failed) { throw 'Installed file checks failed' }
if ((Get-FileHash $setup).Hash -ne $checksum) { throw 'Installer changed during proof' }
New-Item -Type Directory -Path $OutputDir | Out-Null
Copy-Item -LiteralPath $setup -Destination $OutputDir
if ((Get-FileHash (Join-Path $OutputDir $name)).Hash -ne $checksum) { throw 'Output mismatch' }
