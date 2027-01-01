Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

function Find-Control($Process, [string]$Pattern, [string]$Kind = '', [int]$Seconds = 35, [hashtable]$Observation = $null, [switch]$RequireInvoke, [switch]$AllowExpand, [switch]$MenuBar) {
    $traceLabels = $false
    try { $traceLabels = $null -ne (Get-Command Record-Step -CommandType Function -ErrorAction SilentlyContinue) } catch { }
    $missingTypes = 0
    $goItem = $Kind -ceq 'MenuItem'
    $menuSeen = $plainSeen = $shortcutSeen = 0
    try {
        $until = (Get-Date).AddSeconds($Seconds)
        $root = [System.Windows.Automation.AutomationElement]::RootElement
        $matchProcess = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$Process.Id)
        $all = [System.Windows.Automation.Condition]::TrueCondition
        do {
            $visible = @{}
            $unknown = 0
            if ($Process.HasExited) { throw 'Application closed early' }
            try {
                foreach ($window in $root.FindAll([System.Windows.Automation.TreeScope]::Children,$matchProcess)) {
                    if ($null -ne $Observation -and $Observation.State -eq 'window-none') {
                        $Observation.State = 'text-none'
                    }
                    if ($MenuBar) {
                        # Never substitute a Go button from the page or an open panel.
                        $Process.Refresh()
                        if (!$Process.MainWindowHandle.ToInt64() -or $window.Current.NativeWindowHandle -ne $Process.MainWindowHandle.ToInt64()) { continue }
                        $types = [System.Windows.Automation.ControlType]
                        $tree = [System.Windows.Automation.TreeScope]
                        $bar = $types::MenuBar
                        $depth = $tree::Descendants
                        $property = [System.Windows.Automation.AutomationElement]::ControlTypeProperty
                        $match = [System.Windows.Automation.PropertyCondition]::new($property,$bar)
                        $button = [System.Windows.Automation.PropertyCondition]::new($property,$types::Button)
                        $controls = foreach ($scope in $window.FindAll($depth,$match)) {
                            $scope.FindAll($tree::Descendants,$button)
                        }
                    } else {
                        $controls = $window.FindAll([System.Windows.Automation.TreeScope]::Subtree,$all)
                    }
                    foreach ($control in $controls) {
                        $info = $control.Current
                        $typeName = $null
                        try {
                            $type = $info.ControlType
                            if ($null -ne $type) { $typeName = $type.ProgrammaticName }
                        } catch { }
                        if (!$typeName) { $missingTypes++; continue }
                        $name = [string]$info.Name
                        $text = ($name -replace '\s+', ' ')
                        if ($goItem) {
                            $matchesName = $name -cmatch $Pattern
                            if ($typeName -eq 'ControlType.MenuItem' -and !$info.IsOffscreen) {
                                if ($text -ceq 'Lumen' -or $matchesName) { $menuSeen = 1 }
                                if ($matchesName) {
                                    if ($text.Contains(' Ctrl+')) { $shortcutSeen = 1 }
                                    else { $plainSeen = 1 }
                                }
                            }
                        } else { $matchesName = $text -match $Pattern }
                        if ($traceLabels) {
                            try {
                                $labelId = [array]::IndexOf($labels,($text -replace '\u2026','...'))
                                $kindId = [array]::IndexOf($kinds,($typeName -replace '^ControlType\.', ''))
                                if ($labelId -ge 0 -and $kindId -ge 0) {
                                    $off = [int]$info.IsOffscreen
                                    $enabled = [int]$info.IsEnabled
                                    $visible["label $labelId $kindId $off $enabled"] = $true
                                } elseif (!$info.IsOffscreen -and $kindId -ge 0 -and $text) {
                                    $unknown++
                                }
                            } catch { }
                        }
                        if ($null -ne $Observation -and !$info.IsOffscreen -and $text -and
                            $typeName -eq 'ControlType.Text') {
                            if ($text -match '^(Tuturuuu could not start safely|Open Tuturuuu as a standard user)\b') {
                                $Observation.State = 'text-partial'
                            } elseif ($Observation.State -ne 'text-partial') {
                                $Observation.State = 'text-other'
                            }
                        }
                        if ($matchesName -and (!$Kind -or $typeName -eq "ControlType.$Kind") -and !$info.IsOffscreen -and $info.IsEnabled) {
                            if ($RequireInvoke) {
                                $invoke = $null
                                if (!$control.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)) {
                                    if ($AllowExpand -and $control.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$invoke)) {
                                        return $invoke
                                    }
                                    continue
                                }
                                return $invoke
                            }
                            return $control
                        }
                    }
                }
            } catch [System.Windows.Automation.ElementNotAvailableException] { }
            Start-Sleep -Milliseconds 600
        } while ((Get-Date) -lt $until)
        if ($traceLabels) {
            if (!$visible.Count) { $visible['none'] = $true }
            if ($script:lastStep -like 'file-*') { $visible["unlisted $unknown"] = $true }
            try { [IO.File]::AppendAllText("$report\observations", (($visible.Keys -join "`n") + "`n"), [Text.Encoding]::ASCII) } catch { }
        }
        throw "No accessible control matching $Pattern"
    } finally {
        if ($traceLabels -and $goItem -and $script:lastStep -cin 'menu-tasks','menu-calendar') {
            try { [IO.File]::AppendAllText("$report\observations", "$script:lastStep $menuSeen $plainSeen $shortcutSeen`n", [Text.Encoding]::ASCII) } catch { }
        }
        if ($traceLabels -and $missingTypes) {
            try { [IO.File]::AppendAllText("$report\observations", "missing $missingTypes`n", [Text.Encoding]::ASCII) } catch { }
        }
    }
}

function Invoke-Control($Process,[string]$Pattern,[string]$Kind = '',[Diagnostics.Stopwatch]$Timer = $null,[switch]$AllowExpand) {
    try {
        $invoke = Find-Control $Process $Pattern $Kind -RequireInvoke -AllowExpand:$AllowExpand
    } catch {
        if (Get-Command Record-Step -CommandType Function -ErrorAction SilentlyContinue) {
            Record-Step ($script:lastStep+'-no-invoke')
        }
        throw 'no-invoke'
    }
    if ($Timer) { $Timer.Restart() }
    if ($AllowExpand -and $invoke -is [System.Windows.Automation.ExpandCollapsePattern]) {
        $invoke.Expand()
    } else {
        $invoke.Invoke()
    }
}

function Wait-AppForeground($Process) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $attempted = $false
    while (!$Process.HasExited -and $clock.ElapsedMilliseconds -lt 5000) {
        if ([DesktopFocus]::OwnsForeground($Process.Id)) { return }
        if (!$attempted) {
            $Process.Refresh()
            $handle = $Process.MainWindowHandle
            if ($handle -ne [IntPtr]::Zero) {
                $attempted = $true
                $null = [DesktopFocus]::SetForegroundWindow($handle)
            }
        }
        Start-Sleep -Milliseconds 100
    }
    Record-Step ($script:lastStep+'-not-front')
    throw 'not-front'
}

function Click-AppControl($Process,$item) {
    Wait-AppForeground $Process
    $rect = $item.Current.BoundingRectangle
    if ($rect.IsEmpty -or $rect.Width -lt 1 -or $rect.Height -lt 1) { throw 'Empty menu bounds' }
    [DesktopFocus]::Click($Process.Id, [Math]::Floor($rect.Left + $rect.Width / 2), [Math]::Floor($rect.Top + $rect.Height / 2))
}

function Count-FrameControls($Window,$Scope,$Bar,$Kind) {
    $property = [System.Windows.Automation.AutomationElement]::ControlTypeProperty
    $match = [System.Windows.Automation.PropertyCondition]::new($property,$Bar)
    $child = [System.Windows.Automation.PropertyCondition]::new($property,$Kind)
    $bars = $Window.FindAll($Scope,$match)
    $count = 0
    foreach ($item in $bars) {
        $count += $item.FindAll([System.Windows.Automation.TreeScope]::Descendants,$child).Count
    }
    return "$($bars.Count) $count"
}

function Record-Frame($Process) {
    $found = 0
    $title = $menu = $bits = 'unknown'
    try {
        $Process.Refresh()
        $handle = $Process.MainWindowHandle
        if ($handle -eq [IntPtr]::Zero) { return }
        try { $bits = [DesktopFocus]::FrameBits($handle,$Process.Id) } catch { }
        $window = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
        if ($window.Current.ProcessId -ne $Process.Id -or $window.Current.NativeWindowHandle -ne $handle.ToInt64()) { return }
        $found = 1
        $kind = [System.Windows.Automation.ControlType]
        $scope = [System.Windows.Automation.TreeScope]
        try { $title = Count-FrameControls $window $scope::Descendants $kind::TitleBar $kind::Button } catch { }
        try { $menu = Count-FrameControls $window $scope::Descendants $kind::MenuBar $kind::Button } catch { }
    } finally {
        [IO.File]::AppendAllText("$report\observations", "frame $found $title $menu $bits`n", [Text.Encoding]::ASCII)
    }
}

function Find-GoButton($Process) {
    try { return Find-Control $Process '^Go$' 'Button' -MenuBar }
    catch {
        try { Record-Frame $Process } catch { }
        throw
    }
}

function Open-GoMenu($Process) {
    $item = Find-GoButton $Process
    Click-AppControl $Process $item
}

function Record-WindowSize($Process) {
    $Process.Refresh()
    $handle = $Process.MainWindowHandle
    if ($handle -eq [IntPtr]::Zero) { return }
    # UI Automation supplies physical coordinates. Use the same units for the monitor.
    $previous = [DesktopFocus]::SetThreadDpiAwarenessContext([IntPtr](-4))
    if ($previous -eq [IntPtr]::Zero) { return }
    try {
        $window = [System.Windows.Automation.AutomationElement]::FromHandle($handle).Current
        if ($window.ProcessId -ne $Process.Id) { return }
        $rect = $window.BoundingRectangle
        $screen = [System.Windows.Forms.Screen]::FromHandle($handle).Bounds
        $size = @($screen.Width, $screen.Height, [int]$rect.Width, [int]$rect.Height,
            [int]($rect.Left - $screen.Left), [int]($rect.Top - $screen.Top)) -join ' '
        [IO.File]::AppendAllText("$report\observations", "size $size`n", [Text.Encoding]::ASCII)
    } finally {
        $null = [DesktopFocus]::SetThreadDpiAwarenessContext($previous)
    }
}

function Close-ByCaption($Process) {
    try { Record-WindowSize $Process } catch { }
    Record-Step 'menu-go'
    $null = Find-GoButton $Process
    Record-Step 'caption-hit-test'
    Wait-AppForeground $Process
    try { Record-Frame $Process } catch { }
    $Process.Refresh()
    $handle = $Process.MainWindowHandle
    Record-Step 'caption-style'
    if ([DesktopFocus]::FrameBits($handle,$Process.Id) -cne '1111') { throw 'Missing caption styles' }
    Record-Step 'caption-click'
    [DesktopFocus]::CloseCaption($handle,$Process.Id)
}

function Send-AppKeys($Process,[string]$Keys) {
    Wait-AppForeground $Process
    [System.Windows.Forms.SendKeys]::SendWait($Keys)
}

function Write-Field($Process,[string]$Pattern,[string]$Value) {
    $item = Find-Control $Process $Pattern 'Edit'
    $item.SetFocus()
    Send-AppKeys $Process $Value
}

function Assert-Refused([string]$File,[string]$Reason,[string]$Step = '',[string]$Options = '') {
    $start = @{ FilePath = $File; PassThru = $true }
    if ($Options) { $start.ArgumentList = $Options }
    $program = Start-Process @start
    $null = $program.Handle
    try {
        $observation = @{ State = 'window-none' }
        try {
            $null = Find-Control $program $Reason -Observation $observation
        } catch {
            if ($Step) { Record-Step ($Step+'-'+$observation.State) }
            else { Write-Host ('Administrator refusal '+$observation.State) }
            throw
        }
        if ($Step) { Record-Step ($Step+'-dismiss') }
        Invoke-Control $program '^OK$' 'Button'
        if ($Step) { Record-Step ($Step+'-exit') }
        if (!$program.WaitForExit(15000) -or $program.ExitCode -ne 1) { throw 'Expected startup refusal' }
        Write-Host 'Verified startup refusal'
    } finally {
        if (!$program.HasExited) { $program.Kill() }
    }
}

# One deadline covers the initial state, at most one press and the empty list.
function Assert-EmptyChat($App) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $App.Refresh()
    $handle = $App.MainWindowHandle
    $width = [DesktopFocus]::ContentWidth($handle,$App.Id)
    $log = "$report\observations"
    [IO.File]::AppendAllText($log, "content $width`n", [Text.Encoding]::ASCII)
    $pressed = $false
    $result = 'unknown'
    try {
        do {
            if ($App.HasExited) { throw 'Application closed early' }
            try {
                $state = Get-ChatSidebar $handle $App.Id
                if ($state.Empty) { $result = 'empty'; return }
                if ($state.Fault) { $result = 'read-error'; break }
                if ($state.Open) {
                    # Loading placeholders have no accessible name.
                    $result = 'loading-unknown'
                } elseif (!$state.Button) {
                    $result = 'missing-button'
                } elseif ($state.Folded -or (!$pressed -and $width -lt 1024)) {
                    $result = 'folded'
                    if (!$pressed) {
                        $pressed = $true
                        $pattern = $null
                        if ($state.Button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)) {
                            $pattern.Invoke()
                        } elseif ($state.Button.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$pattern)) {
                            $pattern.Expand()
                        } else { $result = 'no-invoke'; break }
                        [IO.File]::AppendAllText($log, "sidebar pressed`n", [Text.Encoding]::ASCII)
                    }
                } else { $result = 'unknown' }
            } catch [System.Windows.Automation.ElementNotAvailableException] { }
            Start-Sleep -Milliseconds 600
        } while ($clock.ElapsedMilliseconds -lt 35000)
        throw 'Expected No chats yet'
    } finally {
        [IO.File]::AppendAllText($log, "sidebar $result`n", [Text.Encoding]::ASCII)
    }
}

function Get-ChatSidebar($Handle,[int]$Owner) {
    $window = [System.Windows.Automation.AutomationElement]::FromHandle($Handle)
    if ($window.Current.ProcessId -ne $Owner) { throw 'Unexpected main window' }
    $state = @{ Empty = $false; Open = $false; Folded = $false; Fault = $false; Button = $null }
    $all = [System.Windows.Automation.Condition]::TrueCondition
    foreach ($item in $window.FindAll([System.Windows.Automation.TreeScope]::Descendants,$all)) {
        $info = $item.Current
        if ($info.IsOffscreen -or !$info.IsEnabled) { continue }
        $name = ([string]$info.Name -replace '\s+', ' ')
        if ($name -ceq 'No chats yet') { $state.Empty = $true }
        if ($name -cin 'Search chats','Resize sidebar') { $state.Open = $true }
        if ($info.ControlType -ne [System.Windows.Automation.ControlType]::Button) { continue }
        if ($name -ceq 'Try again') { $state.Fault = $true }
        if ($name -cne 'Fold or open the sidebar' -or $info.BoundingRectangle.IsEmpty) { continue }
        # When folded, the page button is to the right of the rail's hidden focus target.
        if (!$state.Button -or $info.BoundingRectangle.Left -gt $state.Button.Current.BoundingRectangle.Left) {
            $state.Button = $item
        }
    }
    $pattern = $null
    if ($state.Button -and $state.Button.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$pattern)) {
        $expanded = $pattern.Current.ExpandCollapseState
        $state.Folded = $expanded -eq [System.Windows.Automation.ExpandCollapseState]::Collapsed
        if ($expanded -eq [System.Windows.Automation.ExpandCollapseState]::Expanded) { $state.Open = $true }
    }
    return $state
}
