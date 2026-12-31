import { realpathSync } from 'node:fs';
import { win32 } from 'node:path';
import { LumenError } from '../errors';
import { windowsFolder } from '../system-programs';

export function powershell() {
  return win32.join(windowsFolder(), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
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
  const script = String.raw`$PSModuleAutoLoadingPreference = 'None'
$env:PSModulePath = [IO.Path]::Combine([Environment]::SystemDirectory, 'WindowsPowerShell', 'v1.0', 'Modules')
$ErrorActionPreference = 'Stop'
$search = [System.Management.ManagementObjectSearcher]::new("SELECT ExecutablePath,CommandLine,CreationDate FROM Win32_Process WHERE ProcessId = ${pid}")
try {
  $rows = $search.Get()
  try {
    foreach ($row in $rows) {
      $created = [System.Management.ManagementDateTimeConverter]::ToDateTime($row.CreationDate)
      $utc = $created.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [Globalization.CultureInfo]::InvariantCulture)
      foreach ($value in @($row.ExecutablePath, $row.CommandLine, $utc)) {
        if ($null -eq $value) { [Console]::WriteLine('AA==') }
        else { [Console]::WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("1" + $value))) }
      }
    }
  } finally { $rows.Dispose() }
} finally { $search.Dispose() }`;
  const result = run([powershell(), ...encodedCommand(script)]);
  if (!result.success) throw lookupError();
  const answer = result.stdout.toString();
  if (answer === '') return null;
  const fields = answer.replace(/\r?\n$/, '').split(/\r?\n/);
  if (fields.length !== 3) throw lookupError();
  const [executable, command, startedAt] = fields.map(decodeField);
  if (!startedAt || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(startedAt) ||
      !Number.isFinite(Date.parse(startedAt)) || new Date(startedAt).toISOString() !== startedAt) throw lookupError();
  return { executable: executable ?? null, command: command ?? null, startedAt };
}

function lookupError() {
  return new LumenError('upgrade_pid_lookup', 500, 'Could not inspect the Windows process.');
}

// The zero byte means absent. A leading ASCII 1 marks a string, including an empty string.
function decodeField(line: string) {
  if (line === 'AA==') return null;
  const bytes = Buffer.from(line, 'base64');
  if (bytes[0] !== 49 || bytes.toString('base64') !== line) throw lookupError();
  const value = bytes.subarray(1).toString('utf8');
  if (!Buffer.from(value, 'utf8').equals(bytes.subarray(1))) throw lookupError();
  return value;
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
