# The standard account writes indexes only. Decode them against the trusted
# copy of this list, never against strings supplied by a window or child.
$labels = @(
    'Home','Tasks','Calendar','Week','Month','New event','Title','What is planned?',
    'Location','All day','Add event','Cancel','Add a task','Garden Workshop','Evening Drawing',
    'Go','Lumen','Ask a question','Choose a model','Chat needs an AI model on this computer',
    'Show how','No chats yet','AI models and keys','Model for new chats','Check available models',
    'Ollama','OpenAI','Projects','Opens with Tuturuuu','No projects yet.','Settings','Start on this computer','All settings',
    'Minimize','Maximize','Close','File','Back',
    'Fold or open the sidebar','Search chats','Resize sidebar','Try again',
    'Export a copy','Export a copy...','Exported and checked','OK','Save','Open',
    'Import into a new planner','Check before importing','Garden.jsonl','Use a backup',
    'Show the files','Your planner is not where it was','The copy was not saved',
    'Everything in this file is already here','Exported','Start a new planner'
)
$kinds = 'Button','Edit','Document','Text','Window','Pane','Group','Tab','TabItem','MenuItem','ListItem','Custom','Hyperlink','ComboBox','CheckBox'
function Show-Observations($Stream, [switch]$RequireStartup, [string]$Files = '') {
    $fileEvents = @()
    $passed = @()
    $missing = 0
    $buffer = [byte[]]::new(8192)
    $length = $Stream.Read($buffer,0,$buffer.Length)
    foreach ($entry in ([Text.Encoding]::ASCII.GetString($buffer,0,$length) -split '\n')) {
        if ($entry -ceq 'caption-closed') { Write-Host 'Go found, Minimize and Maximize in place, app closed by the title bar''s Close' }
        elseif ($entry -cmatch '\Alink-form (same|slash|no-link|other|unread)\z') { Write-Host "Link in the start command $($Matches[1])" }
        elseif ($entry -ceq 'links-arrived') { Write-Host 'A link started the app, and another reached the running app' }
        elseif ($entry -cmatch '\A(menu-tasks|menu-calendar) ([01]) ([01]) ([01])\z') {
            Write-Host "$($Matches[1]) Go menu observed $($Matches[2]) plain name seen $($Matches[3]) shortcut name seen $($Matches[4])"
        }
        elseif ($entry -cmatch '\Acontent ([1-9][0-9]{0,4})\z') {
            Write-Host "Chat content width $($Matches[1]) DIP"
        }
        elseif ($entry -cmatch '\Asidebar (pressed|empty|folded|read-error|missing-button|no-invoke|loading-unknown|unknown)\z') {
            Write-Host "Chat sidebar $($Matches[1])"
        }
        elseif ($entry -cmatch '\Asize ([0-9]{1,5}) ([0-9]{1,5}) ([0-9]{1,5}) ([0-9]{1,5}) (-?[0-9]{1,6}) (-?[0-9]{1,6})\z') {
            Write-Host "Screen $($Matches[1]) x $($Matches[2]) window $($Matches[3]) x $($Matches[4]) relative left $($Matches[5]) top $($Matches[6])"
        }
        elseif ($entry -cmatch '\Aframe ([01]) (unknown|[0-9]{1,5} [0-9]{1,5}) (unknown|[0-9]{1,5} [0-9]{1,5}) (unknown|[01]{4})\z') {
            Write-Host "Frame handle $($Matches[1]) TitleBar Button $($Matches[2]) MenuBar Button $($Matches[3]) WS_CAPTION WS_SYSMENU WS_MINIMIZEBOX WS_MAXIMIZEBOX $($Matches[4])"
        }
        elseif ($entry -cmatch '\Awindows (save|open) ([0-9]{1,5})\z') {
            Write-Host "File $($Matches[1]) app windows $($Matches[2])"
        }
        elseif ($entry -cmatch '\Adialog (save|open) ([01]) ([0-9]{1,5}) ([0-9]{1,5}) ([01]) ([01])\z') {
            Write-Host "File $($Matches[1]) dialog $($Matches[2]) edits $($Matches[3]) buttons $($Matches[4]) name field $($Matches[5]) action $($Matches[6])"
            if ($Matches[2]+$Matches[5]+$Matches[6] -eq '111') { $fileEvents += $Matches[1] }
        }
        elseif ($entry -cmatch '\Acopy (exported|imported)\z') {
            $fileEvents += $Matches[1]
            Write-Host "Sample task $($Matches[1])"
        }
        elseif ($entry -ceq 'copy-sample') { Write-Host 'The import uses our own sample copy' }
        elseif ($entry -cmatch '\Acopy-read (read|missing|denied|busy|other) (read|missing|denied|busy|other) (none|beside|suggested|profile)\z') {
            Write-Host "Exported copy first $($Matches[1]) then $($Matches[2]) another one $($Matches[3])"
        }
        elseif ($entry -cmatch '\Aexplorer ([01]) ([01]) ([01]) ([01])\z') {
            Write-Host "Explorer new window $($Matches[1]) same account $($Matches[2]) parent folder $($Matches[3]) selected folder $($Matches[4])"
            if ($entry -ceq 'explorer 1 1 1 1') { $fileEvents += 'selected' }
        }
        elseif ($entry -cmatch '\Alookup (1|2|4|5) (timeout|spawn|exit) (none|-?[0-9]{1,10}) (none|SIG[A-Z]{1,10})\z') {
            Write-Host "Lookup $($Matches[1]) $($Matches[2]) status $($Matches[3]) signal $($Matches[4])"
        }
        elseif ($entry -cmatch '\Astartup ([0-9]{1,2}) ([01]) ([0-9]{1,6})\z') {
            Write-Host "Startup check $($Matches[1]) pass $($Matches[2]) ms $($Matches[3])"
            $index = [int]$Matches[1]
            if ($Matches[2] -eq '1') { $passed += $index }
            if ($index -in 1,2,4,5 -and [int]$Matches[3] -ge 2000) {
                Write-Host "lookup slow check $index ms $($Matches[3])"
            }
        }
        elseif ($entry -cmatch '\Aunlisted ([0-9]{1,6})\z') { Write-Host "Other visible named controls $($Matches[1])" }
        elseif ($entry -ceq 'none') { Write-Host 'No listed controls found' }
        elseif ($entry -cmatch '\Amissing ([0-9]{1,8})\z') { $missing += [long]$Matches[1] }
        elseif ($entry -cmatch '\Alabel ([0-9]{1,2}) ([0-9]{1,2}) ([01]) ([01])\z') {
            $label = [int]$Matches[1]
            $kind = [int]$Matches[2]
            if ($label -lt $labels.Count -and $kind -lt $kinds.Count) {
                Write-Host "Control $($labels[$label]) $($kinds[$kind]) offscreen $($Matches[3]) enabled $($Matches[4])"
            }
        }
    }
    Write-Host "Control reads without a type $missing"
    if ($Files -eq 'copy' -and ($fileEvents -join ',') -cne 'save,exported,open,imported') { throw 'Incomplete copy check' }
    if ($Files -eq 'reveal' -and ($fileEvents -join ',') -cne 'selected') { throw 'Incomplete folder check' }
    if ($RequireStartup -and (($passed -join ',') -cne '1,2,3,4,5')) {
        throw 'Incomplete startup checks'
    }
}
