# Opens the built app as a new standard user, which the app requires, takes a
# picture, closes the window and opens it again. The account is thrown away.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted Windows only' }
$seen = (New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP 'seen')).FullName
Set-DisplayResolution -Width 1920 -Height 1080 -Force -ErrorAction Continue

$name = 'Desk' + [guid]::NewGuid().ToString('N').Substring(0, 12)
$folder = (New-Item -ItemType Directory -Path (Join-Path $env:ProgramData $name)).FullName
$password = ConvertTo-SecureString ('Aa1!' + [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))) -AsPlainText -Force
$account = New-LocalUser -Name $name -Password $password -AccountExpires (Get-Date).AddHours(1)
$child = $null
try {
    $users = Get-LocalGroup -SID 'S-1-5-32-545'
    if (!(Get-LocalGroupMember -Group $users | Where-Object { $_.SID -eq $account.SID })) {
        Add-LocalGroupMember -Group $users -Member $account
    }
    Copy-Item -Recurse $env:TUTURUUU_BUILT "$folder\app"
    Copy-Item "$PSScriptRoot\user.ps1" $folder
    $report = (New-Item -ItemType Directory -Path "$folder\report").FullName
    icacls.exe $folder /grant "*$($account.SID.Value):(OI)(CI)RX" | Out-Null
    icacls.exe $report /grant "*$($account.SID.Value):(OI)(CI)M" | Out-Null
    $child = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
        -ArgumentList "-NoLogo -NoProfile -NonInteractive -File `"$folder\user.ps1`"" `
        -Credential ([pscredential]::new("$env:COMPUTERNAME\$name", $password)) `
        -WorkingDirectory $folder -LoadUserProfile -UseNewEnvironment -PassThru
    $null = $child.Handle

    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    function Save-Picture([string]$File) {
        $size = [Windows.Forms.SystemInformation]::VirtualScreen
        $picture = [Drawing.Bitmap]::new($size.Width, $size.Height)
        $graphics = [Drawing.Graphics]::FromImage($picture)
        try {
            $graphics.CopyFromScreen($size.Location, [Drawing.Point]::Empty, $size.Size)
            $picture.Save((Join-Path $seen $File))
        } finally { $graphics.Dispose(); $picture.Dispose() }
    }
    foreach ($start in 'first-start', 'second-start') {
        $until = (Get-Date).AddSeconds(150)
        while (!(Test-Path "$report\$start")) {
            if ($child.HasExited -or (Get-Date) -gt $until) {
                Save-Picture "$start-failed.png"
                if (Test-Path "$report\why") { Get-Content "$report\why" | Write-Host }
                throw "The $start did not show a window"
            }
            Start-Sleep -Seconds 2
        }
        Start-Sleep -Seconds 20
        Save-Picture "$start.png"
        $running = @(Get-Process -Name Tuturuuu -ErrorAction SilentlyContinue)
        if (!$running) { throw "The app ended after the $start" }
        Write-Host "The app opened and stayed open ($start)"
        New-Item -ItemType File -Path "$folder\$start-seen" | Out-Null
    }
    if (!$child.WaitForExit(90000)) { throw 'The app did not end' }
    if (Test-Path "$report\why") { Get-Content "$report\why" | Write-Host }
    if ($child.ExitCode -ne 0) { throw 'The app did not end cleanly' }
    Write-Host 'Closing the window ended the app'
} finally {
    Get-Process -IncludeUserName | Where-Object { $_.UserName -eq "$env:COMPUTERNAME\$name" } |
        Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
    Remove-LocalUser -SID $account.SID -ErrorAction Continue
}
