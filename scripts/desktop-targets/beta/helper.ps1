param([Parameter(Mandatory)][string]$App)
$ErrorActionPreference = 'Stop'
$compiler = Join-Path ([Environment]::SystemDirectory) '..\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$tool = Get-Item -LiteralPath $compiler
$hash = (Get-FileHash -LiteralPath $tool.FullName -Algorithm SHA256).Hash
Write-Host "C# compiler $($tool.FullName) version $($tool.VersionInfo.FileVersion) SHA256 $hash"
& $compiler /nologo /target:exe /platform:x64 /optimize+ "/out:$App\windows-session.exe" "$PSScriptRoot\windows-session.cs"
if ($LASTEXITCODE) { throw 'Failed to build the Windows identity check' }
$outputHash = (Get-FileHash -LiteralPath "$App\windows-session.exe" -Algorithm SHA256).Hash
Write-Host "windows-session.exe SHA256 $outputHash"
