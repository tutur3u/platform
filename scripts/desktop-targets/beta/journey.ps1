param([string]$Digest,[string]$EngineHash, [string]$Journey = 'standard')
. "$PSScriptRoot\windows-report.ps1"
$env:PSModulePath = "$PSHOME\Modules"
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$report = "$PSScriptRoot\report"
function Record-Step([string]$Name) {
    $script:lastStep = $Name
    [IO.File]::WriteAllText("$report\stage", $Name, [Text.Encoding]::ASCII)
}
function Folder-State([string]$Actual, [string]$Expected) {
    if (!$Actual) { return 'empty' }
    if ($Actual -eq $Expected) { return 'own' }
    return 'other'
}

try {
Record-Step 'controls'
. "$PSScriptRoot\controls.ps1"
Record-Step 'account-identity'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
Record-Step 'account-admin'
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Standard account required' }
Record-Step 'account-name'
$userName = $identity.Name.Split('\')[-1]
if ($userName -notmatch '^Desk[a-f0-9]{12}$' -or $userName -ne (Split-Path $PSScriptRoot -Leaf)) { throw 'Wrong account' }
Record-Step 'folders-home'
$homeDir = [Environment]::GetFolderPath('UserProfile')
Record-Step 'folders-local'
$local = [Environment]::GetFolderPath('LocalApplicationData')
Record-Step 'folders-roaming'
$roaming = [Environment]::GetFolderPath('ApplicationData')
Record-Step 'folders-check'
$homeState = Folder-State ([IO.Path]::GetFileName($homeDir)) $userName
$localState = Folder-State $local "$homeDir\AppData\Local"
$roamingState = Folder-State $roaming "$homeDir\AppData\Roaming"
if ($homeState -ne 'own' -or $localState -ne 'own' -or $roamingState -ne 'own') {
    Record-Step "folders-$homeState-$localState-$roamingState"
    throw 'Wrong profile'
}
Record-Step 'folders-temp'
$env:LOCALAPPDATA = $local
$env:APPDATA = $roaming
$env:USERPROFILE = $homeDir
$env:TEMP = $env:TMP = "$local\Temp"
[IO.Directory]::CreateDirectory($env:TEMP) | Out-Null
Record-Step 'foreground-helper'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DesktopFocus {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr handle, out uint pid);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);

    [DllImport("user32.dll", EntryPoint="GetWindowLongW", ExactSpelling=true)]
    static extern uint GetStyle(IntPtr handle, int index);
    public static string FrameBits(IntPtr handle, int expected) {
        uint pid;
        if (GetWindowThreadProcessId(handle, out pid) == 0 || pid != (uint)expected) return "unknown";
        uint style = GetStyle(handle, -16);
        if (style == 0) return "unknown";
        string bits = "";
        foreach (uint mask in new uint[] { 0xC00000, 0x80000, 0x20000, 0x10000 })
            bits += (style & mask) == mask ? "1" : "0";
        return bits;
    }

    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr window);
    public static int ContentWidth(IntPtr window, int expected) {
        IntPtr previous = SetThreadDpiAwarenessContext(new IntPtr(-4));
        if (previous == IntPtr.Zero) throw new InvalidOperationException("DPI context unavailable");
        try {
            uint pid;
            Rect rect;
            uint dpi = GetDpiForWindow(window);
            if (GetWindowThreadProcessId(window, out pid) == 0 || pid != (uint)expected ||
                dpi == 0 || !GetClientRect(window, out rect) || rect.Right <= rect.Left)
                throw new InvalidOperationException("Content width unavailable");
            return (int)Math.Round((rect.Right - rect.Left) * 96.0 / dpi);
        } finally { SetThreadDpiAwarenessContext(previous); }
    }
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point point, uint flags);
    [DllImport("user32.dll", ExactSpelling=true)]
    static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, IntPtr wParam,
        IntPtr lParam, uint flags, uint timeout, out IntPtr result);

    static int Hit(IntPtr window, int x, int y) {
        Point point = new Point { X = x, Y = y };
        if (x < -32768 || x > 32767 || y < -32768 || y > 32767 ||
            MonitorFromPoint(point, 0) == IntPtr.Zero || WindowFromPoint(point) != window) return 0;
        IntPtr result;
        // WM_NCHITTEST takes signed screen coordinates in the low and high words.
        IntPtr coords = new IntPtr((y << 16) | (x & 0xffff));
        if (SendMessageTimeoutW(window, 0x84, IntPtr.Zero, coords, 0x22, 100, out result) == IntPtr.Zero)
            throw new InvalidOperationException("Caption query timed out");
        return result.ToInt32();
    }

    public static int CloseCenter(int left, int right, Func<int,int> hit) {
        int state = 0, first = 0, last = 0;
        for (int x = left; x < right; x += 3) {
            int code = hit(x);
            if (state == 3 && code != 20) break;
            if (code == 8) state = 1;
            else if (code == 9 && state == 1) state = 2;
            else if (code == 20 && state >= 2) {
                if (state == 2) first = x;
                state = 3;
                last = x;
            }
        }
        return state == 3 && last > first ? first + (last - first) / 2 : int.MinValue;
    }

    public static void CloseCaption(IntPtr window, int expected) {
        IntPtr previous = SetThreadDpiAwarenessContext(new IntPtr(-4));
        if (previous == IntPtr.Zero) throw new InvalidOperationException("DPI context unavailable");
        try {
            Rect rect;
            uint pid;
            if (GetWindowThreadProcessId(window, out pid) == 0 || pid != (uint)expected ||
                !GetWindowRect(window, out rect) || GetForegroundWindow() != window)
                throw new InvalidOperationException("Main window unavailable");
            var clock = System.Diagnostics.Stopwatch.StartNew();
            foreach (int offset in new int[] { 20, 14, 28, 36, 44, 52 }) {
                int y = rect.Top + offset;
                int center = CloseCenter(Math.Max(rect.Left, rect.Right - 480), rect.Right, x => {
                    if (clock.ElapsedMilliseconds > 3000) throw new TimeoutException();
                    return Hit(window, x, y);
                });
                if (center == int.MinValue) continue;
                Click(expected, center, y, window);
                return;
            }
            throw new InvalidOperationException("Missing caption controls");
        } finally { SetThreadDpiAwarenessContext(previous); }
    }

    public static void Click(int expected, int x, int y) {
        Click(expected, x, y, IntPtr.Zero);
    }

    static void Click(int expected, int x, int y, IntPtr caption) {
        // UI Automation bounds are physical pixels. Use per-monitor DPI awareness
        // for the cursor operations and restore the host thread afterwards.
        IntPtr previous = SetThreadDpiAwarenessContext(new IntPtr(-4));
        if (previous == IntPtr.Zero) throw new InvalidOperationException("DPI context unavailable");
        try {
            Point point;
            uint pid;
            if (!SetCursorPos(x, y) || !GetCursorPos(out point) || point.X != x || point.Y != y ||
                GetWindowThreadProcessId(WindowFromPoint(point), out pid) == 0 ||
                pid != (uint)expected || !OwnsForeground(expected))
                throw new InvalidOperationException("Menu target changed");
            if (caption != IntPtr.Zero && (GetForegroundWindow() != caption || Hit(caption, x, y) != 20))
                throw new InvalidOperationException("Close target changed");
            mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
            mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
        } finally {
            SetThreadDpiAwarenessContext(previous);
        }
    }

    public static bool OwnsForeground(int expected) {
        uint pid;
        return GetWindowThreadProcessId(GetForegroundWindow(), out pid) != 0 && pid == (uint)expected;
    }
}
'@
$folder = "$local\Programs\Tuturuuu Desktop"
$file = "$folder\Tuturuuu.exe"
$data = "$roaming\Tuturuuu Desktop"
$scheme = 'HKCU:\Software\Classes\com.tuturuuu.desktop'
$legacy = @("$local\Programs\Tuturuuu","$roaming\Tuturuuu\Tuturuuu")
foreach ($path in $legacy) {
    if ($path -eq $legacy[0]) { Record-Step 'earlier-data-local' }
    else { Record-Step 'earlier-data-roaming' }
    New-Item -ItemType Directory -Path $path | Out-Null
    if ($path -eq $legacy[0]) { Record-Step 'earlier-marker-local' }
    else { Record-Step 'earlier-marker-roaming' }
    Set-Content "$path\marker" $Digest
}
Record-Step 'checksum'
$setup = "$PSScriptRoot\setup.exe"
if ((Get-FileHash $setup).Hash -ne $Digest) { throw 'Unexpected installer' }
function Run-Setup([string]$Program) {
    $process = Start-Process -FilePath $Program -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP-' -PassThru
    $null = $process.Handle
    if (!$process.WaitForExit(90000) -or $process.ExitCode -ne 0) { throw 'Setup failed' }
    foreach ($path in $legacy) {
        if ((Get-Content "$path\marker") -ne $Digest) { throw 'Earlier data changed' }
    }
}
Record-Step 'install'
Run-Setup $setup
Record-Step 'executable'
if (!(Test-Path $file)) { throw 'Missing executable' }
Record-Step 'handler'
function Assert-LinkHandler {
    if ((Get-Item "$scheme\shell\open\command").GetValue('') -ne ('"'+$file+'" -- "%1"')) {
        throw 'Wrong protocol handler'
    }
}
Assert-LinkHandler
New-Item -ItemType File -Path "$report\installed" | Out-Null
Record-Step 'wait-for-validation'
$deadline = (Get-Date).AddSeconds(120)
while (!(Test-Path "$PSScriptRoot\ready")) {
    if ((Get-Date) -gt $deadline) { throw 'Validation incomplete' }
    Start-Sleep -Seconds 2
}
if ($Journey -ne 'standard') {
    . "$PSScriptRoot\file-journey.ps1"
    try {
        if ($Journey -eq 'copy') { Test-PlannerCopy }
        elseif ($Journey -eq 'reveal' -and !(Test-Path "$PSScriptRoot\no-explorer")) { Test-PlannerFolder }
        elseif ($Journey -ne 'reveal') { throw 'Unknown file check' }
    } finally {
        Run-Setup "$folder\unins000.exe"
    }
    if ((Test-Path $file) -or (Test-Path $scheme)) { throw 'Removal incomplete' }
    Record-Step 'files-finished'
    New-Item -ItemType File -Path "$report\passed" | Out-Null
    return
}
foreach ($variable in 'BUN_OPTIONS','BUN_INSPECT_PRELOAD','BUN_BE_BUN','BUN_INSTALL_CACHE_DIR','bun_options','bun_inspect_preload','bun_be_bun','ELECTRON_OZONE_PLATFORM_HINT') {
    $case = if ($variable -cmatch '^[a-z]') { 'lower' } else { 'upper' }
    $refusalStep = 'refuse-'+$case+'-'+$variable.ToLowerInvariant().Replace('_','-')
    Record-Step $refusalStep
    if (Test-Path "Env:\$variable") { throw 'Unexpected inherited variable' }
    try {
        [Environment]::SetEnvironmentVariable($variable,'1','Process')
        Assert-Refused $file ('Tuturuuu could not start safely\. Remove ' + [regex]::Escape($variable) + ' and reopen the app\.') -Step $refusalStep
    } finally {
        [Environment]::SetEnvironmentVariable($variable,$null,'Process')
    }
    Record-Step ('no-data-'+$case+'-'+$variable.ToLowerInvariant().Replace('_','-'))
    foreach ($name in 'This Mac','Lumen','Partitions','started') {
        if (Test-Path "$data\$name") { throw 'Unexpected preflight data' }
    }
}
$engineFailed = $false
if ($EngineHash -ne 'none') {
    Record-Step 'startup-time'
    & "$PSScriptRoot\node.exe" "$PSScriptRoot\windows-startup.mjs" ([Environment]::SystemDirectory) $report
    if ($LASTEXITCODE -notin 0,1) { throw 'Startup supervision incomplete' }
    $startupFailed = $LASTEXITCODE -ne 0
    Record-Step 'installed-engine-tests'
    $testApp = "$local\engine-tests"
    Copy-Item -Recurse -LiteralPath "$PSScriptRoot\source" -Destination $testApp
    & "$PSScriptRoot\node.exe" "$PSScriptRoot\real-native.mjs" $testApp "$folder\resources\lumen\lumen.exe" $report
    $engineFailed = $startupFailed -or ($LASTEXITCODE -ne 0)
}
function Check-Service($App) {
    Record-Step 'lumen'
    Open-GoMenu $App
    Record-Step 'lumen-menu'
    $timer = [Diagnostics.Stopwatch]::new()
    Invoke-Control $App '^Lumen$' 'MenuItem' -Timer $timer
    if ($EngineHash -eq 'none') {
        $null = Find-Control $App "Lumen isn't included in this version yet"
        if (Test-Path "$folder\resources\lumen") { throw 'Unexpected service' }
        return
    }
    Record-Step 'service-pid'
    $note = "$data\Lumen\data\lumen.pid"
    try {
        while (!(Test-Path $note)) {
            if ($App.HasExited -or $timer.ElapsedMilliseconds -ge 120000) { throw 'Service did not start' }
            Start-Sleep -Milliseconds 750
        }
    } finally {
        [IO.File]::AppendAllText("$report\timings", "start $($timer.ElapsedMilliseconds)`n", [Text.Encoding]::ASCII)
    }
    Record-Step 'service-state'
    $state = Get-Content $note -Raw | ConvertFrom-Json
    if ($state.open -isnot [bool] -or $state.open -or [int]$state.pid -le 1) { throw 'Wrong service state' }
    $engine = "$folder\resources\lumen\lumen.exe"
    Record-Step 'service-checksum'
    if ((Get-FileHash $engine).Hash -ne $EngineHash) { throw 'Service checksum changed' }
    $parent = [int]$state.pid
    foreach ($role in 'service','guardian') {
        Record-Step ('process-'+$role)
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$parent"
        if ($proc.ExecutablePath -ne $engine) { throw "Unexpected $role path" }
        $parent = $proc.ParentProcessId
    }
    Record-Step 'service-parent'
    if ($parent -ne $App.Id) { throw 'Service started outside installed app' }
    Record-Step 'installed-data-access'
    & "$PSScriptRoot\node.exe" --input-type=module -e "import { checkPrivate } from './windows-lifecycle.mjs'; checkPrivate(process.argv[1]);" "$data\Lumen\data"
    if ($LASTEXITCODE -ne 0) { throw 'Installed data is not private' }
    Record-Step 'chat'
    $null = Find-Control $App '^Ask a question$'
    $needs = '^Chat needs an AI model on this computer$'
    foreach ($attempt in 1,2) {
        Record-Step 'choose-model'
        Invoke-Control $App '^Choose a model$' 'Button' -AllowExpand
        Start-Sleep -Milliseconds 500
        Send-AppKeys $App '{ESC}'
        if ($attempt -eq 1) {
            Record-Step 'model-lookup'
            $notice = Find-Control $App "$needs|^No model is set up for Chat"
            if (($notice.Current.Name -replace '\s+', ' ') -notmatch $needs) { continue }
        }
        break
    }
    Record-Step 'model-empty'
    $null = Find-Control $App $needs
    Record-Step 'model-help'
    $null = Find-Control $App '^Show how$'
    Record-Step 'chat-empty'
    Assert-EmptyChat $App
    Send-AppKeys $App '^,'
    Record-Step 'models'
    # Narrow settings windows show a back button instead of the sidebar.
    $entry = Find-Control $App '^(AI models and keys|All settings)$' 'Button'
    if ($entry.Current.Name -eq 'All settings') { Invoke-Control $App '^All settings$' 'Button' }
    Invoke-Control $App '^AI models and keys$' 'Button'
    Record-Step 'models-panel'
    $null = Find-Control $App 'Model for new chats|Check available models|Ollama|OpenAI'
    Record-Step 'projects'
    $entry = Find-Control $App '^(Projects|All settings)$' 'Button'
    if ($entry.Current.Name -eq 'All settings') { Invoke-Control $App '^All settings$' 'Button' }
    Invoke-Control $App '^Projects$' 'Button'
    Record-Step 'projects-panel'
    $null = Find-Control $App 'Opens with Tuturuuu|No projects yet'
}
Record-Step 'probe'
$probe = New-Item -ItemType Directory -Path "$local\bun-probe"
Set-Content "$probe\bunfig.toml" 'preload = ["./marker.js"]' -Encoding ASCII
Set-Content "$probe\marker.js" 'require("node:fs").writeFileSync(require("node:path").join(__dirname,"unexpected"),"loaded")' -Encoding ASCII
$env:BUN_INSTALL = $probe.FullName
$task = 'Garden Workshop'
$eventName = 'Evening Drawing'
foreach ($step in 'create','reopen','reinstall') {
    Record-Step $step
    if ($step -eq 'reinstall') { Run-Setup $setup }
    Record-Step ($step+'-start')
    $app = Start-Process -FilePath $file -PassThru
    $null = $app.Handle
    try {
        if ($step -eq 'create') {
            Record-Step 'first-start'
            Invoke-Control $app '^Start on this computer$' 'Button'
            Record-Step 'task'
            Write-Field $app 'Add a task' ($task+'{ENTER}')
        }
        if ($step -ne 'create') {
            Record-Step 'tasks-tab'
            Invoke-Control $app '^Tasks$'
        }
        Record-Step 'saved-task'
        $null = Find-Control $app $task
        if ($step -ne 'create') {
            # Tasks replaces the app sidebar with its lists.
            Record-Step ($step+'-back')
            Invoke-Control $app '^Back$' 'Button'
        }
        Record-Step ($step+'-calendar')
        Invoke-Control $app '^Calendar$'
        # Home also offers New event. Wait for the Calendar view selector.
        Record-Step ($step+'-calendar-view')
        $null = Find-Control $app '^(Week|Month)$' 'Button'
        if ($step -eq 'create') {
            Record-Step 'new-event'
            Invoke-Control $app '^New event$' 'Button'
            Record-Step 'event-field'
            Write-Field $app 'Title|What is planned' $eventName
            Record-Step 'save-event'
            Invoke-Control $app '^Add event$' 'Button'
        }
        Record-Step 'saved-event'
        $null = Find-Control $app $eventName
        if ($step -eq 'reinstall') {
            Record-Step 'menu-tasks'
            Open-GoMenu $app
            Invoke-Control $app '\ATasks(?: Ctrl\+2)?\z' 'MenuItem'
            # Calendar can also show the saved task. Require the Tasks page itself.
            Record-Step 'menu-tasks-view'
            $null = Find-Control $app '^Tasks$' 'Document'
            $null = Find-Control $app '^Add a task$' 'Edit'
            $null = Find-Control $app $task
            Record-Step 'menu-calendar'
            Open-GoMenu $app
            Invoke-Control $app '\ACalendar(?: Ctrl\+3)?\z' 'MenuItem'
            $null = Find-Control $app '^(Week|Month)$' 'Button'
            $null = Find-Control $app $eventName
        }
        if ($step -eq 'reopen') { Check-Service $app }
        Record-Step ($step+'-close')
        if ($step -eq 'create') {
            Close-ByCaption $app
        } elseif (!$app.CloseMainWindow()) { throw 'Application did not accept close' }
        if (!$app.WaitForExit(25000) -or $app.ExitCode -ne 0) { throw 'Application did not close' }
        if ($step -eq 'create') {
            [IO.File]::AppendAllText("$report\observations", "caption-closed`n", [Text.Encoding]::ASCII)
        }
        Record-Step 'engine-exit'
        if (Get-Process -Name 'lumen' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$folder\resources\lumen\lumen.exe" }) {
            throw 'Service survived application exit'
        }
        Record-Step 'preload'
        if (Test-Path "$probe\unexpected") { throw 'Unexpected preload marker' }
        Record-Step 'databases'
        $databases = @(Get-ChildItem "$data\This Mac" -Filter mac.db -File -Recurse)
        if (!$databases.Count) { throw 'Missing local planner' }
        foreach ($db in $databases) {
            Record-Step 'database-content'
            $raw = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($db.FullName))
            if (!$raw -or $raw.StartsWith('SQLite format 3') -or $raw.Contains($task) -or $raw.Contains($eventName)) { throw 'Unexpected planner contents' }
        }
    } finally {
        if (!$app.HasExited) { $app.Kill() }
    }
}
$link = 'com.tuturuuu.desktop://login-callback?code=sample'
$refusals = [ordered]@{
    'option' = '-- --remote-debugging-port=0'
    'link-and-option' = "-- $link --remote-debugging-port=0"
    'other-link' = '-- com.tuturuuu.desktop://settings'
}
foreach ($name in $refusals.Keys) {
    $refusalStep = 'refuse-'+$name
    Record-Step $refusalStep
    Assert-Refused $file 'Tuturuuu could not start safely\. Open the installed app directly' -Step $refusalStep -Options $refusals[$name]
}
# Windows itself opens these links, as it does after a sign-in in the browser.
# The first one starts the app. The second one has to reach the running app.
Record-Step 'link-start'
Assert-LinkHandler
Start-Process $link
$app = $null
try {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while (!$app) {
        if ($clock.ElapsedMilliseconds -gt 35000) { throw 'Link did not start the app' }
        Start-Sleep -Milliseconds 500
        $app = Get-Process -Name 'Tuturuuu' -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -eq $file -and $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
    }
    $null = $app.Handle
    Record-Step 'link-command'
    $started = (Get-CimInstance Win32_Process -Filter "ProcessId=$($app.Id)").CommandLine
    # Windows may write the same address with a slash after the host.
    $form = if (!$started) { 'unread' } elseif ($started -cnotmatch ' -- "?([^"\s]+)"?\s*\z') { 'no-link' }
        elseif ($Matches[1] -ceq $link) { 'same' }
        elseif ($Matches[1] -ceq $link.Replace('?','/?')) { 'slash' } else { 'other' }
    [IO.File]::AppendAllText("$report\observations", "link-form $form`n", [Text.Encoding]::ASCII)
    if ($form -notin 'same','slash') { throw 'Wrong start by the link' }
    # The planner shows that the app uses its ordinary folder.
    Record-Step 'link-planner'
    Invoke-Control $app '^Tasks$'
    $null = Find-Control $app $task
    Record-Step 'link-running'
    Start-Process 'com.tuturuuu.desktop://open/lumen'
    $page = if ($EngineHash -eq 'none') { "Lumen isn't included in this version yet" } else { '^Ask a question$' }
    $null = Find-Control $app $page -Seconds 90
    Record-Step 'link-one-app'
    $clock.Restart()
    do {
        $others = @(Get-CimInstance Win32_Process -Filter "Name='Tuturuuu.exe'" |
            Where-Object { $_.ExecutablePath -eq $file -and $_.CommandLine -match ' -- ' -and $_.ProcessId -ne $app.Id })
        if (!$others.Count) { break }
        Start-Sleep -Milliseconds 500
    } while ($clock.ElapsedMilliseconds -lt 15000)
    if ($others.Count) { throw 'Link left a second app' }
    Record-Step 'link-handler-kept'
    Assert-LinkHandler
    Record-Step 'link-close'
    if (!$app.CloseMainWindow()) { throw 'Application did not accept close' }
    if (!$app.WaitForExit(25000) -or $app.ExitCode -ne 0) { throw 'Application did not close' }
    if (Get-Process -Name 'lumen' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$folder\resources\lumen\lumen.exe" }) {
        throw 'Service survived application exit'
    }
    [IO.File]::AppendAllText("$report\observations", "links-arrived`n", [Text.Encoding]::ASCII)
} finally {
    if ($app -and !$app.HasExited) { $app.Kill() }
}
Record-Step 'uninstall'
Run-Setup "$folder\unins000.exe"
Record-Step 'removed'
if ((Test-Path $file) -or (Test-Path $scheme)) { throw 'Removal incomplete' }
Record-Step 'retained'
foreach ($db in $databases) {
    if (!(Test-Path $db.FullName)) { throw 'Planner lost on removal' }
}
if ($engineFailed) {
    Record-Step 'engine-failed-ui-passed'
    throw 'Installed engine checks failed'
}
Record-Step 'passed'
New-Item -ItemType File -Path "$report\passed" | Out-Null
} catch {
    $kind = $_.Exception.GetType().Name
    $line = $_.InvocationInfo.ScriptLineNumber
    $source = if ($_.InvocationInfo.ScriptName -eq "$PSScriptRoot\controls.ps1") { 'controls.ps1' } else { 'journey.ps1' }
    if ($_.InvocationInfo.ScriptName -eq "$PSScriptRoot\file-journey.ps1") { $source = 'file-journey.ps1' }
    [IO.File]::AppendAllText("$report\stage", " $kind $source $line", [Text.Encoding]::ASCII)
    exit 1
}
