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
Copy-Item apps/lumen/app "$work/lumen" -Recurse -Force
Copy-Item apps/desktop/app "$work/desktop" -Recurse -Force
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
Set-Location "$work/lumen"
bun install --frozen-lockfile --ignore-scripts
# Select only the Windows target in a disposable copy of the release driver.
$driver = Get-Content release/build.ts -Raw
$targets = '(?s)const targets = \{.*?\} as const;'
$entry = "'lumen-windows-x64.exe': 'bun-windows-x64-baseline',"
if ([regex]::Matches($driver, $targets).Count -ne 1 -or
    ![regex]::Match($driver, $targets).Value.Contains($entry)) {
    throw 'Review the engine release target list'
}
$driver -creplace $targets, "const targets = { $entry } as const;" |
    Set-Content release/windows-diagnostic.ts -Encoding utf8NoBOM
bun release/windows-diagnostic.ts --compile-only
$engine = 'dist/preview/lumen-windows-x64.exe'
$hash = (Get-FileHash $engine -Algorithm SHA256).Hash
Write-Host "Engine SHA256 $hash"
Copy-Item $engine "$work/desktop/engine/lumen.exe"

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
$config.win = @{
    extraResources = @(@{ from = 'engine'; to = 'lumen'; filter = @('lumen.exe', 'guardian.cjs') })
}
$config | ConvertTo-Json -Depth 32 | Set-Content packaging/windows-diagnostic.json -Encoding utf8NoBOM
bun run electron-builder --config packaging/windows-diagnostic.json --win dir --x64 --publish never

$folder = 'release/win-unpacked'
Assert-Hash "$folder/resources/lumen/lumen.exe" $hash
Assert-Hash "$folder/resources/lumen/guardian.cjs" (Get-FileHash engine/guardian.cjs).Hash
Get-FileHash "$folder/resources/app.asar"
foreach ($file in "$folder/$($config.productName).exe", "$folder/resources/lumen/lumen.exe") {
    $bytes = [IO.File]::ReadAllBytes((Resolve-Path $file).Path)
    $offset = [BitConverter]::ToInt32($bytes, 60)
    if ([BitConverter]::ToUInt32($bytes, $offset) -ne 0x4550 -or
        [BitConverter]::ToUInt16($bytes, $offset + 4) -ne 0x8664) {
        throw "Expected x64 PE at $file"
    }
    Get-FileHash $file | Format-List
}
