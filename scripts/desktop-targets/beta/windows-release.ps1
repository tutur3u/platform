# The installer, Windows' list of apps, the program and the app inside have to
# name the version of the staged manifest. Runs as the supervisor.
function Assert-Release([string]$Version, [string]$Setup, [string]$Installed, [string]$Sid) {
    if ($Version -cnotmatch '\A\d+\.\d+\.\d+\z') { throw 'Unknown version of the app' }
    $three = { param($File) (Get-Item -LiteralPath $File).VersionInfo.FileVersionRaw.ToString(3) }
    $uninstall = "Registry::HKEY_USERS\$Sid\Software\Microsoft\Windows\CurrentVersion\Uninstall\{149128F7-51F8-4B83-A597-D619492E9C65}_is1"
    $entry = Get-ItemProperty -LiteralPath $uninstall
    $app = & $env:BETA_NODE "$PSScriptRoot\windows-release.mjs" "$Installed\resources\app.asar"
    $found = [ordered]@{
        'installer' = & $three $Setup
        'list of installed apps' = $entry.DisplayVersion
        'program' = & $three "$Installed\Tuturuuu.exe"
        'app' = [string]$app
    }
    Write-Host "Version of the staged manifest: $Version"
    foreach ($place in $found.Keys) { Write-Host "Version of the ${place}: $($found[$place])" }
    Write-Host "Name in the list of installed apps: $($entry.DisplayName)"
    foreach ($place in $found.Keys) {
        if ($found[$place] -cne $Version) { throw "Another version: $place" }
    }
    # Windows may show a mark behind the name, such as "(User)".
    if (!$entry.DisplayName.StartsWith("Tuturuuu $Version Beta", [StringComparison]::Ordinal)) { throw 'Another version: name in the list' }
}
