# Run in a fresh disposable account after the standard installed journey.
$plannerRoot = Join-Path $data 'This Mac'
$copyPath = Join-Path $local 'Garden.jsonl'
$sampleTask = 'Garden Workshop'
# The import opens the exported copy, or our own sample if that cannot be read.
$script:openPath = $copyPath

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

# Only ever types while the dialog's own name field has the keyboard.
function Write-SaveName($Program, $Field, [string]$Name) {
    if ($Name -match '[+^%~(){}\[\]]') { throw 'Unexpected character in the file name' }
    Wait-AppForeground $Program
    $Field.SetFocus()
    Start-Sleep -Milliseconds 300
    $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
    if (!$focused -or ![System.Windows.Automation.Automation]::Compare($Field,$focused)) { throw 'Name field without the keyboard' }
    Send-AppKeys $Program ('^a' + $Name)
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
    $wanted = if ($Mode -eq 'open') { $script:openPath } else { $copyPath }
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
                        if ($Mode -eq 'save') {
                            # This dialog can show a value set from outside and
                            # still save under its suggestion. Type like a person.
                            Write-SaveName $Program $inputBox $wanted
                        } else { $value.SetValue($wanted) }
                        $typing = [Diagnostics.Stopwatch]::StartNew()
                        while ($value.Current.Value -cne $wanted) {
                            if ($typing.ElapsedMilliseconds -ge 5000) { throw 'Wrong file name' }
                            Start-Sleep -Milliseconds 100
                        }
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

# Names the reason in one word, so the log needs no path and no message.
function Get-ReadState($Failure) {
    # The first known type counts. It can hold a more general one.
    for ($cause = $Failure.Exception; $cause; $cause = $cause.InnerException) {
        if ($cause -is [IO.FileNotFoundException] -or $cause -is [IO.DirectoryNotFoundException]) { return 'missing' }
        if ($cause -is [UnauthorizedAccessException]) { return 'denied' }
        if ($cause -is [IO.IOException]) { return 'busy' }
    }
    return 'other'
}

# Another program may look at a new file for a moment. Only reading is repeated.
function Read-ExportedCopy {
    $first = $last = 'other'
    $place = 'none'
    $clock = [Diagnostics.Stopwatch]::StartNew()
    try {
        try {
            $text = [IO.File]::ReadAllText($copyPath)
            $first = $last = 'read'
            return $text
        } catch { $first = $last = Get-ReadState $_ }
        while ($clock.ElapsedMilliseconds -lt 10000) {
            Start-Sleep -Milliseconds 300
            try {
                $stream = [IO.File]::Open($copyPath,'Open','Read','ReadWrite,Delete')
                try { $text = [IO.StreamReader]::new($stream).ReadToEnd() }
                finally { $stream.Dispose() }
                $last = 'read'
                return $text
            } catch { $last = Get-ReadState $_ }
        }
        $beside = Get-ChildItem -LiteralPath $local -Filter '*.jsonl*' -File -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -ne $copyPath }
        $others = Get-ChildItem -LiteralPath $homeDir -Filter '*.jsonl*' -File -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -ne $copyPath }
        # Our task under the app's suggested name: saved, but not where we asked.
        $suggested = $others | Where-Object { $_.Name -cmatch '\ATuturuuu \d{4}-\d{2}-\d{2}\.jsonl\z' } |
            Where-Object { Select-String -LiteralPath $_.FullName -SimpleMatch $sampleTask -Quiet }
        if ($beside) { $place = 'beside' }
        elseif ($suggested) { $place = 'suggested' }
        elseif ($others) { $place = 'profile' }
        throw 'Exported copy unreadable'
    } finally {
        Record-FileObservation "copy-read $first $last $place"
    }
}

# Three lines in the app's own format: what follows, one list and one task in it.
function New-SampleCopy {
    $list = '67769066-7042-470e-9924-8dfe93744c96'
    $times = '"created_at":1798002000000,"changed_at":1798002000000,"deleted_at":null,"position":0'
    $lines = @(
        '{"kind":"tuturuuu-this-mac","version":1,"made":"2026-12-23T05:00:00.000Z","lines":2}'
        ('{"list":{"id":"'+$list+'","name":"To do","status":"not_started","colour":"GRAY",'+$times+'}}')
        ('{"task":{"id":"9b784115-ef81-4820-a64c-1315f6f24dc8","name":"'+$sampleTask+'","description":"","list":"'+$list+'","priority":null,"start":null,"end":null,"completed":null,'+$times+'}}')
    )
    $folder = Join-Path $local 'Import sample'
    $null = [IO.Directory]::CreateDirectory($folder)
    $path = Join-Path $folder 'Garden.jsonl'
    [IO.File]::WriteAllText($path, (($lines -join "`n") + "`n"), [Text.Encoding]::ASCII)
    Record-FileObservation 'copy-sample'
    return $path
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
            $text = $null
            try { $text = Read-ExportedCopy } catch { $script:openPath = New-SampleCopy }
            if ($null -ne $text) {
                if (!$text.Contains($sampleTask)) { throw 'Missing exported task' }
                Record-FileObservation 'copy exported'
            }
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
    # The import of our own sample never makes up for the exported copy.
    if ($script:openPath -ne $copyPath) {
        Record-Step 'file-content'
        throw 'Exported copy unreadable'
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
