# Run in a fresh disposable account after the standard installed journey.
$plannerRoot = Join-Path $data 'This Mac'
$copyPath = Join-Path $local 'Garden.jsonl'
$sampleTask = 'Garden Workshop'

function Record-FileObservation([string]$Line) {
    [IO.File]::AppendAllText("$report\observations", "$Line`n", [Text.Encoding]::ASCII)
}

function Use-FileApp([scriptblock]$Action) {
    $program = Start-Process -FilePath $file -PassThru
    $null = $program.Handle
    try {
        & $Action $program
        Record-Step 'file-close'
        $program.Refresh()
        if (!$program.CloseMainWindow() -or !$program.WaitForExit(25000) -or $program.ExitCode -ne 0) {
            throw 'Application did not close'
        }
    } finally {
        if (!$program.HasExited) { $program.Kill() }
        $program.Dispose()
    }
}

# Windows common dialogs expose the name field directly or inside a combo.
# Stay within the app's own dialog and never type into the focused desktop.
function Submit-FileDialog($Program, [string]$Mode) {
    Record-Step "file-$Mode-dialog"
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $scope = [System.Windows.Automation.TreeScope]
    $owned = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$Program.Id)
    $class = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ClassNameProperty,'#32770')
    $dialogFilter = [System.Windows.Automation.AndCondition]::new($owned,$class)
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $windows = $seen = $edits = $buttons = $field = $accept = 0
    try {
        do {
            if ($Program.HasExited) { throw 'App exited during file selection' }
            try {
                # Only descend from app windows. Subtree includes the window itself.
                $top = $root.FindAll($scope::Children,$owned)
                $windows = $top.Count
                $dialogs = foreach ($appWindow in $top) {
                    $appWindow.FindAll($scope::Subtree,$dialogFilter)
                }
                foreach ($window in $dialogs) {
                    if ($window.Current.ClassName -ne '#32770' -or $window.Current.IsOffscreen) { continue }
                    $seen = 1
                    $edits = $buttons = 0
                    $inputBox = $submit = $null
                    foreach ($item in $window.FindAll($scope::Descendants,$owned)) {
                        $info = $item.Current
                        if ($info.IsOffscreen -or !$info.IsEnabled -or !$info.ControlType) { continue }
                        if ($info.ControlType.ProgrammaticName -eq 'ControlType.Edit') {
                            $edits++
                            if ($info.AutomationId -eq '1001' -or $info.Name -match '^File name:?$') { $inputBox = $item }
                        }
                        if ($info.ControlType.ProgrammaticName -eq 'ControlType.Button') {
                            $buttons++
                            if ($info.AutomationId -eq '1' -or $info.Name -eq $Mode) { $submit = $item }
                        }
                    }
                    $field = [int]($null -ne $inputBox)
                    $accept = [int]($null -ne $submit)
                    if ($field -and $accept) {
                        $value = $inputBox.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
                        $invoke = $submit.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
                        $value.SetValue($copyPath)
                        if ($value.Current.Value -cne $copyPath) { throw 'Wrong file name' }
                        $invoke.Invoke()
                        return
                    }
                }
            } catch [System.Windows.Automation.ElementNotAvailableException] { }
            Start-Sleep -Milliseconds 300
        } while ($clock.ElapsedMilliseconds -lt 35000)
        throw 'File dialog unavailable'
    } finally {
        Record-FileObservation "windows $Mode $windows"
        Record-FileObservation "dialog $Mode $seen $edits $buttons $field $accept"
    }
}

function Start-SamplePlanner([switch]$Export) {
    if ((Test-Path $plannerRoot) -or (Test-Path $copyPath)) { throw 'Expected an empty test profile' }
    Use-FileApp {
        param($program)
        Record-Step 'file-start'
        Invoke-Control $program '^Start on this computer$' 'Button'
        Record-Step 'file-task'
        Write-Field $program 'Add a task' ($sampleTask+'{ENTER}')
        $null = Find-Control $program $sampleTask
        if ($Export) {
            Record-Step 'file-menu'
            Click-AppControl $program (Find-Control $program '^File$' 'Button' -MenuBar)
            Record-Step 'file-export'
            Invoke-Control $program '\AExport a copy(?:\u2026|\.\.\.)?\z' 'MenuItem'
            Submit-FileDialog $program save
            Record-Step 'file-confirm'
            $null = Find-Control $program 'Exported and checked'
            Invoke-Control $program '^OK$' 'Button'
            Record-Step 'file-content'
            if (![IO.File]::ReadAllText($copyPath).Contains($sampleTask)) { throw 'Missing exported task' }
            Record-FileObservation 'copy exported'
        }
    }
    # Preserve the original outside the test planner and leave just its
    # current identifier. Places.which() must offer recovery on next start.
    Record-Step 'file-recovery'
    $saved = Join-Path $local 'Saved planner'
    [IO.Directory]::Move($plannerRoot,$saved)
    $null = [IO.Directory]::CreateDirectory($plannerRoot)
    [IO.File]::Copy("$saved\current","$plannerRoot\current")
}

function Test-PlannerCopy {
    Start-SamplePlanner -Export
    Use-FileApp {
        param($program)
        Record-Step 'file-import'
        Invoke-Control $program '^Import into a new planner$' 'Button'
        Submit-FileDialog $program open
        Record-Step 'file-preview'
        $null = Find-Control $program 'Check before importing'
        $null = Find-Control $program 'Garden\.jsonl'
        Invoke-Control $program '^Import into a new planner$' 'Button'
        Record-Step 'file-imported'
        Invoke-Control $program '^Tasks$'
        $null = Find-Control $program $sampleTask
        Record-FileObservation 'copy imported'
    }
}

# Explorer can publish a window before the folder view or selection is ready.
function Get-FolderState($Window) {
    $state = 'pending'
    try {
        $view = $Window.Document
        if ($view.Folder.Self.Path -ne $data) { return $state }
        $state = 'parent'
        $items = $view.SelectedItems()
        if ($items.Count -eq 1 -and $items.Item(0).Path -eq $plannerRoot) { return 'selected' }
    } catch {
        # Only the view read is transient. The caller still requires a match.
        return $state
    }
    return $state
}

function Test-PlannerFolder {
    Start-SamplePlanner
    Use-FileApp {
        param($program)
        Record-Step 'file-backup'
        Invoke-Control $program '^Use a backup$' 'Button'
        Record-Step 'file-explorer'
        $newWindow = $sameUser = $parent = $selected = 0
        try {
            $shell = New-Object -ComObject Shell.Application
            $prior = @($shell.Windows() | ForEach-Object { $_.HWND })
            Invoke-Control $program '^Show the files$' 'Button'
            $clock = [Diagnostics.Stopwatch]::StartNew()
            do {
                foreach ($window in $shell.Windows()) {
                    try { $handle = $window.HWND } catch [Runtime.InteropServices.COMException] { continue }
                    if (!$handle -or $handle -in $prior) { continue }
                    $newWindow = 1
                    try {
                        $element = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$handle)
                        if ($element.Current.IsOffscreen) { continue }
                        $ownerId = $element.Current.ProcessId
                    } catch [System.Windows.Automation.ElementNotAvailableException] { continue }
                    $processInfo = Get-CimInstance Win32_Process -Filter "Name='explorer.exe' AND ProcessId=$ownerId"
                    if (!$processInfo) { continue }
                    $owner = Invoke-CimMethod -InputObject $processInfo -MethodName GetOwnerSid
                    if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne $identity.User.Value) { continue }
                    $sameUser = 1
                    $state = Get-FolderState $window
                    if ($state -eq 'pending') { continue }
                    $parent = 1
                    if ($state -ne 'selected') { continue }
                    $selected = 1
                    $window.Quit()
                    return
                }
                Start-Sleep -Milliseconds 400
            } while ($clock.ElapsedMilliseconds -lt 35000)
            throw 'Planner folder not selected'
        } finally {
            Record-FileObservation "explorer $newWindow $sameUser $parent $selected"
        }
    }
}
