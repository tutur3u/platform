import { realpathSync } from 'node:fs';
import { win32 } from 'node:path';
import { LumenError } from '../errors';

export function powershell() {
  return win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

export function encodedCommand(script: string) {
  return ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')];
}

// A caller may supply a PID through the instance file. Pass only its validated
// decimal representation, and never log another process's command line.
export function windowsProcess(pid: number) {
  if (!Number.isSafeInteger(pid) || pid < 1 || pid > 0xffffffff) return null;
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    '$p = Get-CimInstance Win32_Process -Filter "ProcessId = ' + pid + '"',
    'if ($p) {',
    '  @{ executable = $p.ExecutablePath; command = $p.CommandLine;',
    "     startedAt = $p.CreationDate.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [Globalization.CultureInfo]::InvariantCulture) } | ConvertTo-Json -Compress",
    '}',
  ].join('\n');
  const result = Bun.spawnSync([powershell(), ...encodedCommand(script)], {
    windowsHide: true, stdout: 'pipe', stderr: 'ignore', timeout: 8_000,
  });
  if (!result.success) throw new LumenError('upgrade_pid_lookup', 500, 'Could not inspect the Windows process.');
  const text = result.stdout.toString().trim();
  if (!text) return null;
  return JSON.parse(text) as { executable: string | null; command: string | null; startedAt: string };
}

// Accept only the simple, unambiguous argument forms produced by our launcher.
// A relative path in a different process cannot establish checkout identity.
export function windowsStartScript(command: string) {
  const prefix = /^(?:"[^"]+"|[^\s"]+)\s+(?:--no-env-file\s+)?(?:run\s+)?(?:"([^"]+)"|([^\s"]+))\s+(?:start|"start")(?=\s|$)/;
  const match = prefix.exec(command);
  return match?.[1] ?? match?.[2];
}

export function windowsMatches(pid: number, entry: string) {
  const info = windowsProcess(pid);
  if (!info?.executable || !info.command) return false;
  const script = windowsStartScript(info.command);
  const canonical = (path: string) => realpathSync.native(path).toLowerCase();
  return !!script && /^[a-z]:[\\/]/i.test(script) &&
    canonical(info.executable) === canonical(process.execPath) && canonical(script) === canonical(entry);
}
