param([switch]$Package)
# Runs the journey of user.ps1 as a new standard user, which the app requires.
# For that journey it takes pictures of the screen and changes the scaling. The
# account is thrown away.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted Windows only' }
$seen = (New-Item -ItemType Directory -Force -Path (Join-Path $env:RUNNER_TEMP 'seen')).FullName
$prefix = if ($Package) { 'msix-' } else { '' }
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Path "$PSScriptRoot\scaling.cs"
[Scaling]::Aware()
Write-Host "Screen of 1920 by 1080: $([Scaling]::Resize(1920, 1080))"
# Windows 11 shows a new account its privacy questions over everything else.
$oobe = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\OOBE'
New-Item $oobe -Force | Out-Null
Set-ItemProperty $oobe DisablePrivacyExperience 1 -Type DWord
# Only the desktop and the app belong in the pictures.
(New-Object -ComObject Shell.Application).MinimizeAll()

function Save-Picture([string]$Name) {
    $size = [Windows.Forms.SystemInformation]::VirtualScreen
    $picture = [Drawing.Bitmap]::new($size.Width, $size.Height)
    $graphics = [Drawing.Graphics]::FromImage($picture)
    try {
        $graphics.CopyFromScreen($size.Location, [Drawing.Point]::Empty, $size.Size)
        $picture.Save((Join-Path $seen "$prefix$Name.png"))
    } finally { $graphics.Dispose(); $picture.Dispose() }
}

$name = 'Desk' + [guid]::NewGuid().ToString('N').Substring(0, 12)
$folder = (New-Item -ItemType Directory -Path (Join-Path $env:ProgramData $name)).FullName
$password = ConvertTo-SecureString ('Aa1!' + [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))) -AsPlainText -Force
$account = New-LocalUser -Name $name -Password $password -AccountExpires (Get-Date).AddHours(1)
$results = @()
try {
    $users = Get-LocalGroup -SID 'S-1-5-32-545'
    if (!(Get-LocalGroupMember -Group $users | Where-Object { $_.SID -eq $account.SID })) {
        Add-LocalGroupMember -Group $users -Member $account
    }
    if ($Package) { Copy-Item "$env:RUNNER_TEMP\msix\package-*.msix" $folder }
    else { Copy-Item -Recurse $env:TUTURUUU_BUILT "$folder\app" }
    Copy-Item "$PSScriptRoot\user.ps1", "$PSScriptRoot\input.cs" $folder
    $report = (New-Item -ItemType Directory -Path "$folder\report").FullName
    icacls.exe $folder /grant "*$($account.SID.Value):(OI)(CI)RX" | Out-Null
    icacls.exe $report /grant "*$($account.SID.Value):(OI)(CI)M" | Out-Null
    $child = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
        -ArgumentList "-NoLogo -NoProfile -NonInteractive -File `"$folder\user.ps1`" $(if ($Package) { '-Package' })" `
        -Credential ([pscredential]::new("$env:COMPUTERNAME\$name", $password)) `
        -WorkingDirectory $folder -LoadUserProfile -UseNewEnvironment -PassThru
    $null = $child.Handle

    # The journey asks with a file and waits for the answer.
    $until = (Get-Date).AddMinutes(15)
    do {
        $ended = $child.HasExited
        # Windows 11 may still lay its first-sign-in questions over everything.
        # Closing that window answers none of them.
        Get-Process -Name WWAHost, UserOOBEBroker, CloudExperienceHostBroker -ErrorAction SilentlyContinue |
            Stop-Process -Force -ErrorAction SilentlyContinue
        foreach ($want in Get-ChildItem $report -Filter 'want-*') {
            $ask = $want.Name.Substring(5)
            $got = "$folder\got-$ask"
            if (Test-Path $got) { continue }
            $answer = 'ok'
            if ($ask -match '\Ascale-(\d+)\z') { $answer = [Scaling]::Set([int]$Matches[1]) }
            else { Save-Picture $ask }
            Set-Content $got $answer
        }
        if ((Get-Date) -gt $until) { Save-Picture 'too-long'; throw 'The journey did not end' }
        Start-Sleep -Milliseconds 500
    } until ($ended)
    if (Test-Path "$report\results") { $results = @(Get-Content "$report\results" -Encoding UTF8) }
    $results | ForEach-Object { Write-Host $_; Add-Content $env:GITHUB_STEP_SUMMARY "- $_" }
    if ($child.ExitCode -ne 0 -or ($results -match '\AFAIL')) { throw 'The journey has failures' }
} finally {
    $null = [Scaling]::Set(100)
    Get-Process -IncludeUserName | Where-Object { $_.UserName -eq "$env:COMPUTERNAME\$name" } |
        Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
    Remove-LocalUser -SID $account.SID -ErrorAction Continue
}
