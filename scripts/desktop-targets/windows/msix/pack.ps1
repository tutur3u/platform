# Packs the built app as MSIX. Without -Certificate the file is unsigned, which is
# what the Store takes: Microsoft signs it.
param(
    [Parameter(Mandatory)][string]$Build,
    [Parameter(Mandatory)][string]$Icon,
    [Parameter(Mandatory)][string]$Version,
    [Parameter(Mandatory)][string]$Out
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($Version -notmatch '\A[1-9]\d*\.\d+\.\d+\.0\z') { throw 'Invalid Store package version' }

$stage = Join-Path ([IO.Path]::GetTempPath()) ('msix-' + [guid]::NewGuid())
Copy-Item -Recurse $Build $stage
try {
    (Get-Content "$PSScriptRoot\AppxManifest.xml" -Raw).Replace('__VERSION__', $Version) |
        Set-Content "$stage\AppxManifest.xml" -Encoding utf8NoBOM
    New-Item -ItemType Directory "$stage\Assets" | Out-Null
    Add-Type -AssemblyName System.Drawing
    $source = [Drawing.Image]::FromFile((Resolve-Path $Icon))
    try {
        foreach ($logo in @{ StoreLogo = 50; Square150x150Logo = 150; Square44x44Logo = 44 }.GetEnumerator()) {
            $picture = [Drawing.Bitmap]::new($logo.Value, $logo.Value)
            $graphics = [Drawing.Graphics]::FromImage($picture)
            try {
                $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.DrawImage($source, 0, 0, $logo.Value, $logo.Value)
                $picture.Save("$stage\Assets\$($logo.Key).png", [Drawing.Imaging.ImageFormat]::Png)
            } finally { $graphics.Dispose(); $picture.Dispose() }
        }
    } finally { $source.Dispose() }
    $kits = "${env:ProgramFiles(x86)}\Windows Kits\10\bin"
    $makeappx = Get-ChildItem $kits -Filter makeappx.exe -Recurse |
        Where-Object { $_.Directory.Name -eq 'x64' } | Sort-Object FullName -Descending | Select-Object -First 1
    # It lists every file, so its words are shown only when it fails.
    $PSNativeCommandUseErrorActionPreference = $false
    $said = & $makeappx.FullName pack /d $stage /p $Out /o 2>&1
    if ($LASTEXITCODE) {
        $said | Select-Object -Last 15 | Write-Host
        throw 'The package was not made'
    }
} finally { Remove-Item $stage -Recurse -Force }
