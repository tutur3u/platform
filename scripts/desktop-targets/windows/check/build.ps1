# Builds the unsigned Windows app from Stable's source and engine. It holds no
# secret, signs nothing and offers nothing.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (!$IsWindows -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted Windows only' }

$here = $PSScriptRoot
$targets = Split-Path (Split-Path $here)
$work = (New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP 'w')).FullName
node --test "$targets\store\system-store.test.mjs" "$targets\source.test.mjs" "$targets\windows\gate.test.mjs"
$source, $engine = (node "$here\commits.mjs").Split(' ')

function Get-Pinned([string]$Name, [string]$Url, [string]$Sha256, [string]$To) {
    $file = Join-Path $work "$Name.zip"
    curl.exe -qfsSL --proto '=https' --proto-redir '=https' --retry 2 --max-time 240 -o $file $Url
    if ((Get-FileHash $file).Hash -ne $Sha256) { throw "Unexpected download: $Name" }
    New-Item -ItemType Directory -Path $To -Force | Out-Null
    tar.exe -xf $file -C $To
}
$pins = Get-Content "$targets\..\lumen-release\runtimes.json" -Raw | ConvertFrom-Json
$runtime = 'bun-windows-x64-baseline'
Get-Pinned $runtime "https://github.com/oven-sh/bun/releases/download/bun-v$($pins.bun)/$runtime.zip" $pins.files.$runtime.archive $work
$electron = 'electron-v45.8.2-win32-x64'
Get-Pinned $electron "https://github.com/electron/electron/releases/download/v45.8.2/$electron.zip" '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3' "$work\electron"
$env:PATH = "$work\$runtime;$env:PATH"

function Get-Source([string]$Folder, [string]$Commit, [string[]]$Paths) {
    git init -q $Folder
    git -C $Folder config core.longpaths true
    git -C $Folder remote add origin https://github.com/tutur3u/platform.git
    git -C $Folder fetch -q --depth 1 --filter=blob:none origin $Commit
    git -C $Folder sparse-checkout set --no-cone @Paths
    git -C $Folder checkout -q --detach $Commit
}
Get-Source "$work\src" $source @('/apps/desktop/app/', '/apps/lumen/app/', '/apps/*/src/app/**/page.*', '/apps/*/src/app/page.*', '/packages/')
Get-Source "$work\engine" $engine @('/apps/lumen/app/')

Push-Location "$work\engine\apps\lumen\app"
$env:LUMEN_OFFLINE = '1'
bun install --frozen-lockfile --ignore-scripts
bun release/service.ts lumen-windows-x64.exe
Remove-Item Env:LUMEN_OFFLINE
Pop-Location
$program = "$work\engine\apps\lumen\app\dist\service\lumen-windows-x64.exe"

node "$targets\beta\prepare.mjs" "$work\src" "$work\staged" $source
$app = "$work\staged\apps\desktop\app"
Copy-Item $program "$app\engine\lumen.exe"
$digest = (Get-FileHash $program).Hash.ToLowerInvariant()
& "$targets\beta\helper.ps1" -App $app
$version = node "$here\commits.mjs" engine-version
node "$targets\beta\stage.mjs" $app win32 $digest $version $source
node "$here\engine-record.mjs" $app $digest
node "$here\..\msix\store-texts.mjs" $app

Push-Location $app
bun install --frozen-lockfile --ignore-scripts
bun run type-check
bun run build
bun run build:pages
$config = Get-Content packaging/electron-builder.json -Raw | ConvertFrom-Json -AsHashtable
$config.win = @{ extraResources = @(
        @{ from = 'windows-session.exe'; to = 'windows-session.exe' }
        @{ from = 'engine'; to = 'lumen'; filter = @('lumen.exe', 'guardian.cjs') }
    ) }
# Windows shows this as the version of the program.
$config.buildVersion = (Get-Content package.json -Raw | ConvertFrom-Json).version
$config | ConvertTo-Json -Depth 32 | Set-Content packaging/windows-check.json -Encoding utf8NoBOM
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
bun run electron-builder --config packaging/windows-check.json --win dir --x64 --publish never "-c.electronDist=$work\electron"
Pop-Location
if (!(Test-Path "$app\release\win-unpacked\Tuturuuu.exe")) { throw 'Missing Windows app' }
"TUTURUUU_BUILT=$app\release\win-unpacked" >> $env:GITHUB_ENV
