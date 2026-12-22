# Run from PowerShell or choose Run with PowerShell in File Explorer.
param(
    [switch]$NoStart,
    [switch]$NoDesktop,
    [switch]$NoOpen,
    [ValidateRange(0, 65535)][int]$Port = 4747
)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    $bun = (Get-Command bun.exe -CommandType Application -ErrorAction Stop).Source
    $entry = Join-Path $PSScriptRoot 'src\cli.ts'
    $version = & $bun --version
    if ($LASTEXITCODE -ne 0 -or [version]($version.Split('-')[0]) -lt [version]'1.3.0') {
        throw 'Lumen needs Bun 1.3 or newer.'
    }
    & $bun install --frozen-lockfile --ignore-scripts --production
    if ($LASTEXITCODE -ne 0) { throw 'Could not install Lumen dependencies.' }
    & $bun $entry setup
    if ($LASTEXITCODE -ne 0) { throw 'Could not set up Lumen.' }
    if (!$NoDesktop) {
        & $bun $entry desktop install --auto --port $Port
        if ($LASTEXITCODE -ne 0) { Write-Warning 'Desktop setup was incomplete. See docs/desktop.md.' }
    }
    if (!$NoStart) {
        $options = @('start', '--port', $Port)
        if ($NoOpen) { $options += '--no-open' }
        & $bun $entry @options
        if ($LASTEXITCODE -ne 0) { throw 'Could not start Lumen.' }
    }
} finally {
    Pop-Location
}
