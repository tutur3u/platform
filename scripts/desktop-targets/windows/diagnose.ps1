$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-StrictMode -Version Latest
if (!$IsWindows -or $env:RUNNER_ARCH -ne 'X64' -or $env:HOST_TYPE -ne 'github-hosted') {
    throw 'Requires a hosted Windows x64 runner'
}
foreach ($key in 'ACTIONS_RUNTIME_TOKEN', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN', 'ACTIONS_ID_TOKEN_REQUEST_URL') {
    [Environment]::SetEnvironmentVariable($key, $null, 'Process')
}

# Keep the standalone lockfiles outside the platform workspace.
$work = (New-Item -Type Directory -Path (Join-Path $env:RUNNER_TEMP 'windows-diagnostic')).FullName
$pin = Get-Content scripts/lumen-release/runtimes.json -Raw | ConvertFrom-Json
$target = 'bun-windows-x64-baseline'
$expected = $pin.files.$target
# Keep Git provenance for the service compiler without the root workspace.
$root = $PWD.Path
git worktree add --detach --no-checkout "$work/source" $env:GITHUB_SHA
git -C "$work/source" sparse-checkout set --no-cone '/apps/lumen/app/'
git -C "$work/source" checkout --detach $env:GITHUB_SHA
$desktop = git -C desktop-input rev-parse HEAD
if ($desktop -cne 'd0606708cdaba877d56b7d18cfa827bb23a8fc2a') { throw 'Unexpected desktop source' }
Write-Host "Desktop input $desktop"
Copy-Item desktop-input/apps/desktop/app "$work/desktop" -Recurse -Force
Set-Location $work
Invoke-WebRequest "https://github.com/oven-sh/bun/releases/download/bun-v$($pin.bun)/$target.zip" -OutFile bun.zip
function Assert-Hash($Path, $Digest) {
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Digest) {
        throw "Wrong SHA256 for $Path"
    }
}
Assert-Hash bun.zip $expected.archive
Expand-Archive bun.zip -DestinationPath .
Assert-Hash "$target/bun.exe" $expected.program
$env:PATH = "$work\$target;$env:PATH"
if ((bun --version) -ne $pin.bun) { throw 'Unexpected Bun version' }

Write-Host "Building Windows engine at $env:GITHUB_SHA"
Set-Location "$work/source/apps/lumen/app"
bun install --frozen-lockfile --ignore-scripts
bun release/service.ts lumen-windows-x64.exe
$engine = 'dist/service/lumen-windows-x64.exe'
$record = Get-Content "$engine.json" -Raw | ConvertFrom-Json
if ($record.commit -cne $env:GITHUB_SHA -or $record.target -cne 'windows-x64' -or
    $record.size -ne (Get-Item $engine).Length) { throw 'Incorrect engine manifest' }
$hash = $record.sha256
Assert-Hash $engine $hash
Write-Host "Engine SHA256 $hash"
Copy-Item $engine "$work/desktop/engine/lumen.exe"
Copy-Item "$engine.json" "$work/desktop/windows-service.json"

Set-Location "$work/desktop"
node --test packaging/compiled-code.test.mjs
bun install --frozen-lockfile --ignore-scripts
bun run build
Set-Location pages
bun install --frozen-lockfile --ignore-scripts
bun test ./test/canvas-address.test.ts
bun build.ts
Set-Location ..
$config = Get-Content packaging/electron-builder.json -Raw | ConvertFrom-Json -AsHashtable
if ($config.Contains('win')) { throw 'Review existing Windows settings' }
$config.productName = 'Tuturuuu'
$config.win = @{
    extraResources = @(
        @{ from = 'engine'; to = 'lumen'; filter = @('lumen.exe') }
        @{ from = 'windows-service.json'; to = 'lumen/lumen.exe.json' }
    )
}
$config | ConvertTo-Json -Depth 32 | Set-Content packaging/windows-diagnostic.json -Encoding utf8NoBOM
$sourceVersion = [version](Get-Content package.json -Raw | ConvertFrom-Json).version
$versions = @("$sourceVersion", "$($sourceVersion.Major).$($sourceVersion.Minor).$($sourceVersion.Build + 1)")
$folder = "$work/desktop/release/win-unpacked"
$packages = @()
foreach ($version in $versions) {
    Set-Location "$work/desktop"
    bun run electron-builder --config packaging/windows-diagnostic.json --win dir --x64 --publish never "-c.extraMetadata.version=$version"
    Assert-Hash "$folder/resources/lumen/lumen.exe" $hash
    Assert-Hash "$folder/resources/lumen/lumen.exe.json" (Get-FileHash windows-service.json).Hash
    $native = "$folder/resources/app.asar.unpacked/node_modules/better-sqlite3-multiple-ciphers/prebuilds/win32-x64.node"
    foreach ($file in "$folder/Tuturuuu.exe", "$folder/resources/lumen/lumen.exe", $native) {
        $bytes = [IO.File]::ReadAllBytes((Resolve-Path $file).Path)
        $offset = [BitConverter]::ToInt32($bytes, 60)
        if ([BitConverter]::ToUInt32($bytes, $offset) -ne 0x4550 -or
            [BitConverter]::ToUInt16($bytes, $offset + 4) -ne 0x8664) {
            throw "Expected x64 PE at $file"
        }
        Get-FileHash $file | Format-List
    }
    Set-Location $root
    $out = "$work/$version"
    ./scripts/desktop-deployment/package-windows-store.ps1 -DesktopApp -Bundle $folder -Output $out -Version "$version.0"
    $packages += @{
        Path = "$out/Tuturuuu-windows-store-x64.msix"
        Version = "$version.0"
        AppHash = (Get-FileHash "$folder/resources/app.asar").Hash
    }
}
if ($packages[0].AppHash -eq $packages[1].AppHash) { throw 'Expected two distinct app builds' }
& "$PSScriptRoot/journey.ps1" -Packages $packages -EngineHash $hash -Work $work
