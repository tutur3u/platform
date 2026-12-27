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

// Windows PowerShell takes about half a second to answer, but several seconds the first time after Windows
// started. A slow computer can need more. Lumen cannot open without the answer, so the first one gets more time.
const FIRST_ANSWER = 30_000;
const NEXT_ANSWER = 8_000;

type Ask = (command: string[], timeout: number) => { success: boolean; stdout: { toString(): string } };
const ask: Ask = (command, timeout) => Bun.spawnSync(command, { windowsHide: true, stdout: 'pipe', stderr: 'ignore', timeout });

// A caller may supply a PID through the instance file. Pass only its validated
// decimal representation, and never log another process's command line.
export function processLookup(run: Ask) {
  let answered = false;
  return (pid: number) => {
    return lookUp(pid, (command) => {
      const result = run(command, answered ? NEXT_ANSWER : FIRST_ANSWER);
      answered ||= result.success;
      return result;
    });
  };
}

export const windowsProcess = processLookup(ask);

function lookUp(pid: number, run: (command: string[]) => ReturnType<Ask>) {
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
  const result = run([powershell(), ...encodedCommand(script)]);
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
