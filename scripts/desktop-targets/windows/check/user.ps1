# Runs as the standard user. Puts the app where the per-user installer puts it,
# opens it twice and closes its window each time.
$ErrorActionPreference = 'Stop'
$report = "$PSScriptRoot\report"
try {
    $local = [Environment]::GetFolderPath('LocalApplicationData')
    $env:LOCALAPPDATA = $local
    $env:APPDATA = [Environment]::GetFolderPath('ApplicationData')
    $env:USERPROFILE = [Environment]::GetFolderPath('UserProfile')
    $env:TEMP = $env:TMP = "$local\Temp"
    New-Item -ItemType Directory -Force $env:TEMP, "$local\Programs" | Out-Null
    # The app refuses to start beside these.
    Get-ChildItem Env: | Where-Object { $_.Name -match '^(NODE|ELECTRON|BUN|LUMEN|DYLD|LD)_' } |
        ForEach-Object { Remove-Item "Env:$($_.Name)" }
    $installed = "$local\Programs\Tuturuuu Desktop"
    Copy-Item -Recurse "$PSScriptRoot\app" $installed
    foreach ($start in 'first-start', 'second-start') {
        $app = Start-Process "$installed\Tuturuuu.exe" -PassThru
        $null = $app.Handle
        $until = (Get-Date).AddSeconds(90)
        do {
            Start-Sleep -Seconds 1
            if ($app.HasExited) { throw "The app ended, code $($app.ExitCode)" }
            if ((Get-Date) -gt $until) { throw 'No window after 90 seconds' }
            $app.Refresh()
        } until ($app.MainWindowHandle -ne 0)
        "$($app.MainWindowTitle)" | Set-Content "$report\$start"
        while (!(Test-Path "$PSScriptRoot\$start-seen")) { Start-Sleep -Seconds 1 }
        $app.Refresh()
        $null = $app.CloseMainWindow()
        if (!$app.WaitForExit(30000)) {
            "Still running 30 seconds after closing the window ($start)" | Add-Content "$report\why"
            Stop-Process -Id $app.Id -Force
            Get-Process -Name Tuturuuu, lumen -ErrorAction SilentlyContinue | Stop-Process -Force
        }
    }
    if (Test-Path "$report\why") { exit 1 }
} catch {
    "$($_.Exception.Message) (line $($_.InvocationInfo.ScriptLineNumber))" | Add-Content "$report\why"
    exit 1
}
