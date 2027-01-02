# Runs as the standard user, without an account: writes tasks, closes the app,
# opens it again, in light and dark, at 100 and 150 percent. Made-up data only.
$ErrorActionPreference = 'Stop'
$report = "$PSScriptRoot\report"
$plain = 'Made-up task: rice for the kitchen, 12 kilos'
$vietnamese = 'Việc giả: đặt gạo cho bếp trưởng, 12 ký'

function Note([string]$Line) { Add-Content "$report\results" $Line -Encoding UTF8 }
function Ask([string]$What) {
    New-Item -ItemType File -Force "$report\want-$What" | Out-Null
    $until = (Get-Date).AddSeconds(30)
    while (!(Test-Path "$PSScriptRoot\got-$What")) {
        if ((Get-Date) -gt $until) { throw "No answer for $What" }
        Start-Sleep -Milliseconds 300
    }
    Start-Sleep -Milliseconds 300
    Get-Content "$PSScriptRoot\got-$What"
}
function Shot([string]$Name) { $null = Ask $Name }

# The first element in the app's window whose name matches.
function Find([string]$Pattern, [int]$Seconds = 25) {
    $until = (Get-Date).AddSeconds($Seconds)
    $mine = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$script:app.Id)
    do {
        try {
            foreach ($window in [Windows.Automation.AutomationElement]::RootElement.FindAll('Children', $mine)) {
                foreach ($one in $window.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition)) {
                    if ($one.Current.Name -match $Pattern -and !$one.Current.IsOffscreen) { return $one }
                }
            }
        } catch { }
        Start-Sleep -Seconds 1
    } while ((Get-Date) -lt $until)
}
function Press([string]$Pattern, [int]$Seconds = 25) {
    $one = Find $Pattern $Seconds
    if (!$one) { return $false }
    $box = $one.Current.BoundingRectangle
    $null = [Person]::SetForegroundWindow($script:app.MainWindowHandle)
    [Person]::Click([int]($box.X + $box.Width / 2), [int]($box.Y + $box.Height / 2))
    Start-Sleep -Seconds 1
    return $true
}
function Open-App {
    $script:app = Start-Process "$installed\Tuturuuu.exe" -PassThru
    $null = $script:app.Handle
    $until = (Get-Date).AddSeconds(90)
    do {
        Start-Sleep -Seconds 1
        if ($script:app.HasExited) { throw "The app ended, code $($script:app.ExitCode)" }
        if ((Get-Date) -gt $until) { throw 'No window after 90 seconds' }
        $script:app.Refresh()
    } until ($script:app.MainWindowHandle -ne 0)
    $null = [Person]::SetForegroundWindow($script:app.MainWindowHandle)
    Start-Sleep -Seconds 8
}
function Close-App([string]$When) {
    $script:app.Refresh()
    $null = $script:app.CloseMainWindow()
    $null = $script:app.WaitForExit(30000)
    Start-Sleep -Seconds 5
    $left = @(Get-Process -Name Tuturuuu, lumen -ErrorAction SilentlyContinue)
    if ($script:app.HasExited -and !$left) { Note "PASS quit cleanly ($When)" }
    else {
        Note "FAIL processes left after closing the window ($When): $(($left.Name | Sort-Object -Unique) -join ', ')"
        $left | Stop-Process -Force
    }
}
function Check-Tasks([string]$When) {
    foreach ($task in @{ plain = $plain; Vietnamese = $vietnamese }.GetEnumerator()) {
        if (Find ([regex]::Escape($task.Value))) { Note "PASS the $($task.Key) task is there ($When)" }
        else { Note "FAIL the $($task.Key) task is not there ($When)" }
    }
}
function Add-Task([string]$Title, [switch]$Pasted) {
    if (!(Press '\AAdd a task')) { throw 'No field to add a task' }
    if ($Pasted) { Set-Clipboard -Value $Title; [Person]::Paste(); Start-Sleep -Seconds 1 }
    else { [Person]::Write($Title) }
    [Person]::Enter()
    Start-Sleep -Seconds 2
}
function Set-Theme([int]$Light) {
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
    New-Item $key -Force -ErrorAction SilentlyContinue | Out-Null
    Set-ItemProperty $key AppsUseLightTheme $Light -Type DWord
    Set-ItemProperty $key SystemUsesLightTheme $Light -Type DWord
}
function Step([string]$Name, [scriptblock]$Do) {
    try { & $Do }
    catch {
        Note "FAIL $Name`: $($_.Exception.Message)"
        try { Shot "failed-$Name" } catch { }
        Get-Process -Name Tuturuuu, lumen -ErrorAction SilentlyContinue | Stop-Process -Force
        Start-Sleep -Seconds 2
    }
}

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
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    Add-Type -Path "$PSScriptRoot\input.cs"
    [Person]::Aware()
    $installed = "$local\Programs\Tuturuuu Desktop"
    Copy-Item -Recurse "$PSScriptRoot\app" $installed

    Step 'first-use' {
        Set-Theme 1
        Open-App
        Shot 'welcome-light'
        if (Press 'Start on this computer' 20) { Note 'PASS started without an account' }
        else { Note 'FAIL no button to start without an account' }
        Add-Task $plain
        Add-Task $vietnamese -Pasted
        Check-Tasks 'right after writing'
        Shot 'home-light'
        Close-App 'first use'
    }
    Step 'again' {
        Open-App
        Check-Tasks 'after closing and opening again'
        if (Press '\ATasks\z') { Shot 'tasks-light' } else { Note 'FAIL no Tasks button' }
        Close-App 'second start'
    }
    # The app starts its engine when a page needs it.
    Step 'engine' {
        Open-App
        if (!(Press '\ASettings\z')) { throw 'No Settings button' }
        Shot 'settings'
        foreach ($page in 'Models', 'Memory', 'History', 'Data') {
            if (!(Press "\A$page\b" 5)) { continue }
            Start-Sleep -Seconds 6
            Shot "settings-$($page.ToLower())"
            if (Get-Process -Name lumen -ErrorAction SilentlyContinue) { break }
        }
        if (Get-Process -Name lumen -ErrorAction SilentlyContinue) { Note "PASS the app started its engine (Settings, $page)" }
        else { Note 'NOT SHOWN no page of Settings that was tried started the engine' }
        Close-App 'with the engine'
    }
    Step 'dark' {
        Set-Theme 0
        Open-App
        $null = Press '\AHome\z' 10
        Check-Tasks 'dark'
        Shot 'home-dark'
        Close-App 'dark'
    }
    Step 'scaled' {
        Set-Theme 1
        $answer = Ask 'scale-150'
        if ($answer -ne 'ok') { Note "NOT RUN 150 percent: $answer"; return }
        Open-App
        $null = Press '\AHome\z' 10
        Check-Tasks '150 percent'
        Shot 'home-150'
        Close-App '150 percent'
        $null = Ask 'scale-100'
    }
    # Typing with the Vietnamese keyboard of Windows. Server machines may lack it.
    Step 'telex' {
        $language = (New-WinUserLanguageList 'vi-VN')[0]
        $tips = @($language.InputMethodTips)
        Note "Vietnamese keyboards Windows offers here: $($tips -join ' ')"
        $telex = $tips | Where-Object { $_ -match '\{' } | Select-Object -First 1
        if (!$telex) { Note 'NOT RUN Telex typing: no Telex keyboard on this machine'; return }
        $list = Get-WinUserLanguageList
        $list.Add('vi-VN')
        $list[$list.Count - 1].InputMethodTips.Clear()
        $list[$list.Count - 1].InputMethodTips.Add($telex)
        Set-WinUserLanguageList $list -Force
        Set-WinDefaultInputMethodOverride -InputTip $telex
        Open-App
        $null = Press '\AHome\z' 10
        if (!(Press '\AAdd a task')) { throw 'No field to add a task' }
        [Person]::Keys('tieengs vieetj')
        [Person]::Keys(' ')
        [Person]::Enter()
        Start-Sleep -Seconds 2
        if (Find 'tiếng việt' 10) { Note 'PASS Telex keys became Vietnamese words' }
        else { Note 'NOT SHOWN Telex keys did not become Vietnamese words; see the picture' }
        Shot 'telex'
        Close-App 'Telex'
    }
} catch {
    Note "FAIL journey: $($_.Exception.Message) (line $($_.InvocationInfo.ScriptLineNumber))"
    exit 1
}
