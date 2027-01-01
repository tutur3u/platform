param([string]$Node, [string]$TestFile, [int]$Seconds)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
# A new job for each file. Never end a process selected by name or PID.
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class CaseJob {
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr info, int size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job, int kind, IntPtr info, int size, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
    public static IntPtr Create() {
        if (IntPtr.Size != 8) throw new PlatformNotSupportedException();
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Win32Exception();
        // x64 JOBOBJECT_EXTENDED_LIMIT_INFORMATION. Set only KILL_ON_JOB_CLOSE.
        byte[] limits = new byte[144];
        BitConverter.GetBytes(0x2000).CopyTo(limits, 16);
        GCHandle pin = GCHandle.Alloc(limits, GCHandleType.Pinned);
        try {
            if (!SetInformationJobObject(job, 9, pin.AddrOfPinnedObject(), limits.Length))
                throw new Win32Exception();
            return job;
        } catch { CloseHandle(job); throw; }
        finally { pin.Free(); }
    }
    public static long[] Members(IntPtr job) {
        IntPtr buffer = Marshal.AllocHGlobal(65536);
        try {
            if (!QueryInformationJobObject(job, 3, buffer, 65536, IntPtr.Zero))
                throw new Win32Exception();
            int count = Marshal.ReadInt32(buffer, 4);
            long[] ids = new long[count];
            Marshal.Copy(IntPtr.Add(buffer, 8), ids, 0, count);
            return ids;
        } finally { Marshal.FreeHGlobal(buffer); }
    }
}
'@
$job = [CaseJob]::Create()
$child = [Diagnostics.Process]::new()
$code = 1
$output = $errors = $null
try {
    $child.StartInfo.FileName = $Node
    $child.StartInfo.Arguments = '"'+$PSScriptRoot+'\windows-gate.cjs" "'+$TestFile+'"'
    $child.StartInfo.UseShellExecute = $false
    $child.StartInfo.RedirectStandardInput = $true
    $child.StartInfo.RedirectStandardOutput = $true
    $child.StartInfo.RedirectStandardError = $true
    if (!$child.Start()) { throw 'Cannot start case' }
    if (![CaseJob]::AssignProcessToJobObject($job, $child.Handle)) { throw 'Cannot contain case' }
    $output = $child.StandardOutput.ReadToEndAsync()
    $errors = $child.StandardError.ReadToEndAsync()
    $child.StandardInput.WriteLine('run')
    $child.StandardInput.Close()
    if ($child.WaitForExit($Seconds * 1000)) {
        $code = $child.ExitCode
    } else {
        [Console]::Error.WriteLine('proof timeout')
    }
    # Only console hosts and already vanished members can settle. Never
    # clear a failure observed in either snapshot.
    foreach ($look in 1,2) {
        [Console]::Error.WriteLine("proof snapshot $look")
        $ids = [CaseJob]::Members($job)
        $all = @(Get-CimInstance Win32_Process -Property Name,ProcessId,ParentProcessId,ExecutablePath)
        $engines = @($all | Where-Object { $_.Name -eq 'lumen.exe' -and $_.ExecutablePath -eq $env:LUMEN_ENGINE })
        $engineIds = @($engines | ForEach-Object ProcessId)
        $left = @($all | Where-Object { $_.ProcessId -in $ids -or $_.ProcessId -in $engineIds })
        $seen = @($left | ForEach-Object ProcessId)
        foreach ($number in $ids) {
            if ($number -notin $seen) {
                [Console]::Error.WriteLine("proof vanished before identification pid $number")
            }
        }
        foreach ($item in $left) {
            if ($item.Name -ne 'conhost.exe') { $code = 1 }
            $name = if ($item.Name -in 'conhost.exe','node.exe','lumen.exe','taskkill.exe','powershell.exe','windows-session.exe') { $item.Name } else { 'other' }
            if ($item.Name -eq 'lumen.exe') {
                $role = if ($item.ParentProcessId -in $engineIds) { 'service' } elseif ($item.ParentProcessId -in $ids) { 'guardian' } else { 'unknown' }
                $name = "lumen.exe $role"
            }
            [Console]::Error.WriteLine("proof survivor $name pid $($item.ProcessId) parent $($item.ParentProcessId)")
        }
        $listeners = @(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection -Filter 'State=2' -Property OwningProcess,LocalPort |
            Where-Object { $_.OwningProcess -in $ids -or $_.OwningProcess -in $engineIds })
        foreach ($socket in $listeners) {
            [Console]::Error.WriteLine("proof listener pid $($socket.OwningProcess) port $($socket.LocalPort)")
        }
        [Console]::Error.WriteLine("proof remaining $($ids.Length) installed $($engines.Count) listeners $($listeners.Count)")
        if ($engines.Count -or $listeners.Count) { $code = 1 }
        if ($look -eq 2 -and $ids.Length) { $code = 1 }
        if ($look -eq 1 -and $ids.Length -and $code -eq 0) { Start-Sleep -Seconds 3 }
    }
} finally {
    [void][CaseJob]::CloseHandle($job)
    if ($output -and $output.Wait(3000)) { [Console]::Out.Write($output.Result) }
    if ($errors -and $errors.Wait(3000)) { [Console]::Error.Write($errors.Result) }
    $child.Dispose()
}
exit $code
