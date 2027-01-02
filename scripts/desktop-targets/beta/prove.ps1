param([string]$Setup,[string]$Build,[string]$Digest,[string]$Version,[string]$EngineHash, [ValidateSet('standard','copy','reveal')][string]$Journey = 'standard', [hashtable]$Result)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($env:HOST_TYPE -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true') { throw 'Hosted Windows only' }
# This cache is private to compilation. Do not pass it into the desktop session.
Remove-Item Env:BUN_INSTALL_CACHE_DIR -ErrorAction SilentlyContinue
$engineTests = $EngineHash -ne 'none' -and $Journey -eq 'standard'
$qa = 'Desk' + [guid]::NewGuid().ToString('N').Substring(0,12)
$folder = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) $qa
$work = New-Item -ItemType Directory -Path $folder
$report = (New-Item -ItemType Directory -Path "$folder\report").FullName
$psi = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
$secret = ConvertTo-SecureString ('Aa1!'+[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))) -AsPlainText -Force
$account = $null
$rules = @()
$child = $null
$diagnostic = $null
$stageHandle = $null
$timings = $null
$observations = $null
. "$PSScriptRoot\windows-report.ps1"
. "$PSScriptRoot\windows-release.ps1"
try {
    $account = New-LocalUser -Name $qa -Password $secret -AccountExpires (Get-Date).AddHours(1)
    $users = Get-LocalGroup -SID 'S-1-5-32-545'
    if (!(Get-LocalGroupMember -Group $users | Where-Object { $_.SID -eq $account.SID })) {
        Add-LocalGroupMember -Group $users -Member $account
    }
    $credential = [pscredential]::new("$env:COMPUTERNAME\$qa",$secret)
    Copy-Item $Setup "$folder\setup.exe"
    Copy-Item "$PSScriptRoot\journey.ps1" $folder
    Copy-Item "$PSScriptRoot\controls.ps1" $folder
    if ($Journey -ne 'standard') { Copy-Item "$PSScriptRoot\file-journey.ps1" $folder }
    Copy-Item "$PSScriptRoot\windows-report.ps1" $folder
    if ($engineTests) {
        Copy-Item -LiteralPath $env:BETA_LOOKUP -Destination "$folder\lookup.json"
        Copy-Item "$PSScriptRoot\windows-startup.mjs" $folder
        $node = $env:BETA_NODE
        Copy-Item $node "$folder\node.exe"
        foreach ($name in 'real-engine.mjs','engine-diagnostics.mjs','real-native.mjs','windows-lifecycle.mjs','windows-fixtures.mjs','windows-files.mjs','windows-observe.mjs','windows-case.ps1','windows-gate.cjs') {
            Copy-Item "$PSScriptRoot\$name" $folder
        }
        # Chat's own-calls table imports the planner database module.
        # Copy the locked runtime dependency and its headers from this build.
        $source = New-Item -ItemType Directory -Path "$folder\source"
        foreach ($name in 'src','test','package.json') {
            Copy-Item -Recurse -LiteralPath (Join-Path $PWD $name) -Destination $source.FullName
        }
        $modules = New-Item -ItemType Directory -Path "$source\node_modules"
        foreach ($package in 'better-sqlite3-multiple-ciphers','node-addon-api') {
            $packagePath = Join-Path $PWD "node_modules\$package"
            if ($package -eq 'node-addon-api' -and !(Test-Path $packagePath)) {
                $packagePath = Join-Path $PWD "node_modules\better-sqlite3-multiple-ciphers\node_modules\node-addon-api"
            }
            Copy-Item -Recurse -LiteralPath $packagePath -Destination $modules.FullName
        }
    }
    # Open before the account has write access. Read only this handle,
    # never a path the account could replace with a link.
    if ($engineTests) {
        New-Item -ItemType File -Path "$report\engine.txt" | Out-Null
        $diagnostic = [IO.File]::Open("$report\engine.txt", 'Open', 'Read', 'ReadWrite')
    }
    New-Item -ItemType File -Path "$report\stage" | Out-Null
    $stageHandle = [IO.File]::Open("$report\stage", 'Open', 'Read', 'ReadWrite')
    New-Item -ItemType File -Path "$report\timings" | Out-Null
    New-Item -ItemType File -Path "$report\observations" | Out-Null
    $observations = [IO.File]::Open("$report\observations", 'Open', 'Read', 'ReadWrite')
    $timings = [IO.File]::Open("$report\timings", 'Open', 'Read', 'ReadWrite')
    $icacls = Join-Path ([Environment]::SystemDirectory) 'icacls.exe'
    & $icacls $folder /grant "*$($account.SID.Value):(OI)(CI)RX" | Out-Null
    & $icacls $report /grant "*$($account.SID.Value):(OI)(CI)M" | Out-Null
    if ((Get-FileHash "$folder\setup.exe").Hash -ne $Digest) { throw 'Incorrect test file' }
    $argsForProof = "-NoLogo -NoProfile -NonInteractive -File ""$folder\journey.ps1"" $Digest $EngineHash $Journey"
    $child = Start-Process -FilePath $psi -ArgumentList $argsForProof -Credential $credential -WorkingDirectory $folder -LoadUserProfile -UseNewEnvironment -PassThru
    $null = $child.Handle
    $until = (Get-Date).AddSeconds(150)
    while (!(Test-Path "$report\installed")) {
        if ($child.HasExited) { throw "Standard user child ended, code $($child.ExitCode)" }
        if ((Get-Date) -gt $until) { throw 'Standard user installation incomplete after 150 seconds' }
        Start-Sleep -Seconds 3
    }
    $sid = $account.SID.Value
    $profilePath = (Get-CimInstance Win32_UserProfile -Filter "SID='$sid'").LocalPath
    $installed = Join-Path $profilePath 'AppData\Local\Programs\Tuturuuu Desktop'
    $exe = Join-Path $installed 'Tuturuuu.exe'
    $payload = @('Tuturuuu.exe','resources\app.asar','resources\windows-session.exe')
    if ($EngineHash -ne 'none') { $payload += @('resources\lumen\lumen.exe','resources\lumen\guardian.cjs') }
    foreach ($file in $payload) {
        if ((Get-FileHash "$installed\$file").Hash -ne (Get-FileHash "$Build\$file").Hash) { throw "Installed bytes changed in $file" }
    }
    Assert-Release $Version $Setup $installed $sid
    & $env:BETA_NODE "$PSScriptRoot\fuses.mjs" $exe
    # The administrator control uses the identical packaged executable in
    # the build folder. Never execute files writable by the QA user as admin.
    . "$PSScriptRoot\controls.ps1"
    Assert-Refused "$Build\Tuturuuu.exe" 'standard user without administrator rights'
    if (Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object { !$_.Enabled }) { throw 'Offline isolation unavailable' }
    foreach ($binary in @($exe,"$folder\node.exe","$installed\resources\lumen\lumen.exe")) {
        if (!(Test-Path $binary)) { continue }
        $rules += New-NetFirewallRule -DisplayName "$qa offline" -Direction Outbound -Action Block -Program $binary -RemoteAddress @('0.0.0.0-126.255.255.255','128.0.0.0-255.255.255.255','::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')
    }
    if ($Journey -eq 'reveal') {
        # Decide availability before any app interaction, from the supervisor.
        $shells = @(Get-Process -IncludeUserName | Where-Object {
            $_.ProcessName -eq 'explorer' -and $_.SessionId -eq $child.SessionId
        })
        if ($shells | Where-Object { !$_.UserName }) { throw 'Explorer ownership unknown' }
        $owned = @($shells | Where-Object { $_.UserName -eq "$env:COMPUTERNAME\$qa" })
        Write-Host "Explorer present for test user $([int]($owned.Count -gt 0))"
        $Result.Available = $owned.Count -gt 0
        if (!$Result.Available) { New-Item -ItemType File -Path "$folder\no-explorer" | Out-Null }
    }
    New-Item -ItemType File -Path "$folder\ready" | Out-Null
    if (!$child.WaitForExit(1500000)) { throw 'Standard user journey exceeded 25 minutes' }
    if ($child.ExitCode -ne 0) { throw "Standard user child ended, code $($child.ExitCode)" }
    if (!(Test-Path "$report\passed")) { throw 'Standard user journey did not pass' }
    if ($engineTests) {
        try { Show-Observations $observations -RequireStartup }
        finally { $observations.Dispose(); $observations = $null }
    }
    if ($Journey -eq 'copy' -or ($Journey -eq 'reveal' -and $Result.Available)) {
        try { Show-Observations $observations -Files $Journey }
        finally { $observations.Dispose(); $observations = $null }
    }
    # Check the installed processes before best-effort teardown can hide a leak.
    $targets = @($exe, "$installed\resources\lumen\lumen.exe")
    $live = Get-CimInstance Win32_Process -Filter "Name='Tuturuuu.exe' OR Name='lumen.exe'"
    if ($live | Where-Object { $_.ExecutablePath -in $targets }) {
        throw 'Installed app or engine survived the standard user journey'
    }
    if (Test-Path $exe) { throw 'Installed executable remains' }
    if ($Journey -eq 'standard') { Write-Host 'Verified standard user install, offline planner, restart, removal and earlier data' }
} finally {
    # Report the original outcome even when a worker cannot be stopped.
    try {
        if ($engineTests) {
            if ($diagnostic) {
                try {
                    $bytes = [byte[]]::new(131072)
                    $length = $diagnostic.Read($bytes,0,$bytes.Length)
                    $lines = [Text.Encoding]::UTF8.GetString($bytes,0,$length) -split '\n'
                    foreach ($line in ($lines | Select-Object -First 400)) {
                        if (!$line) { continue }
                        $safe = $line -replace '[^\x20-\x7e]', ' ' -replace '::|##\[', ' '
                        $safe = $safe -replace '(?i)(?:[a-z]:)?[\\/]+(?:users|home)[\\/]+[^\\/\r\n]+', '[home]'
                        $safe = $safe -replace '(?i)(token|password|secret|cookie|authorization|api.?key|bearer|private.?key|key\b).*', '[redacted]'
                        $safe = $safe -replace '[A-Za-z0-9_+/=-]{24,}', '[redacted]'
                        Write-Host ('[engine] ' + $safe.Substring(0,[Math]::Min(512,$safe.Length)))
                    }
                } finally { $diagnostic.Dispose() }
            }
        }
    } catch { Write-Warning 'Engine diagnostics unavailable' }
    try {
        if ($engineTests) {
            $cases = 'local model and refusal','chat','search consent','native chat restart','record restart and ACL','app exit','damaged data','partial copy and exit 74','guardian restart','combined loss','listeners'
            for ($i=0; $i -lt $cases.Count; $i++) {
                $state = if (Test-Path "$report\passed-$i") { 'passed' } else { 'unconfirmed' }
                Write-Host "Windows $($cases[$i]) $state"
            }
        }
    } catch { Write-Warning 'Engine case status unavailable' }
    try {
        if ($stageHandle) {
            $buffer = [byte[]]::new(192)
            $count = $stageHandle.Read($buffer,0,$buffer.Length)
            $stage = [Text.Encoding]::ASCII.GetString($buffer,0,$count)
            if ($stage -cmatch '\A[a-z0-9-]{1,48}(?:-window-none|-text-none|-text-other|-text-partial|-dismiss(?:-no-invoke)?|-exit|-no-invoke|-not-front)?( [A-Za-z0-9_]{1,80} (?:controls|journey|file-journey)\.ps1 [0-9]{1,6})?\z') {
                Write-Host "Last standard-user step $stage"
            }
        }
    } catch { Write-Warning 'Journey status unavailable' }
    finally { if ($stageHandle) { $stageHandle.Dispose() } }

    try {
        if ($timings) {
            $buffer = [byte[]]::new(512)
            $count = $timings.Read($buffer,0,$buffer.Length)
            foreach ($entry in ([Text.Encoding]::ASCII.GetString($buffer,0,$count) -split '\n')) {
                if ($entry -cmatch '\A(start|[0-9]|10) ([0-9]{1,8})\z') {
                    $label = if ($Matches[1] -eq 'start') { 'menu to engine PID' } else { $cases[[int]$Matches[1]] }
                    $ms = [int]$Matches[2]
                    Write-Host "Windows $label elapsed $($ms / 1000)s"
                    if ($Matches[1] -eq 'start' -and $ms -gt 20000) { Write-Warning 'Engine startup exceeded 20 seconds' }
                }
            }
        }
    } catch { Write-Warning 'Timing data unavailable' }
    finally { if ($timings) { $timings.Dispose() } }

    try {
        if ($observations) { Show-Observations $observations }
    } catch { Write-Warning 'Observation report unavailable' }
    finally { if ($observations) { $observations.Dispose() } }

    # Restrict termination to the disposable account. Leave isolation in
    # place if the deadline expires or ownership cannot be checked.
    $clear = $false
    $names = 'unknown'
    try {
        $clock = [Diagnostics.Stopwatch]::StartNew()
        try {
            if ($child -and !$child.HasExited) { $child.Kill() }
        } catch {
            # The account scan below also covers the journey process.
        }
        $owner = "$env:COMPUTERNAME\$qa"
        while ($account -and $clock.ElapsedMilliseconds -lt 15000) {
            $remaining = @(Get-Process -IncludeUserName | Where-Object { $_.UserName -eq $owner })
            if (!$remaining.Count) {
                $clear = !$child -or $child.HasExited
                break
            }
            $names = ($remaining | ForEach-Object {
                $_.ProcessName -replace '[^A-Za-z0-9_.-]', '_'
            } | Sort-Object -Unique) -join ', '
            foreach ($owned in $remaining) {
                if ($clock.ElapsedMilliseconds -ge 15000) { break }
                try {
                    if (!$owned.HasExited) { $owned.Kill() }
                } catch {
                    # Recheck ownership and liveness on the next pass.
                }
            }
            if ($clock.ElapsedMilliseconds -lt 14500) { Start-Sleep -Milliseconds 500 }
            else { break }
        }
    } catch { Write-Warning 'Could not verify test process cleanup' }
    if ($clear) {
        foreach ($rule in $rules) {
            try { Remove-NetFirewallRule -Name $rule.Name }
            catch { Write-Warning 'Test firewall rule retained' }
        }
    } elseif ($account) {
        Write-Warning "Keeping test firewall rules. Last observed processes: $names"
    }
    if ($account) {
        try { Remove-LocalUser -SID $account.SID }
        catch { Write-Warning 'Could not remove the disposable test account' }
    }
    try { $secret.Dispose() }
    catch { Write-Warning 'Could not dispose of the test account password' }
}
