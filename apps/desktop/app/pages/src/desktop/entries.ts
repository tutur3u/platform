import { join, win32 } from 'node:path';
import { encodedCommand } from './windows-runtime';

export type Launch = {
  repo: string;
  bun: string;
  home: string;
  port: number;
  keychainOff: boolean;
};

export const icon = (repo: string) => join(repo, 'src', 'ui', 'brand', 'light-rounded.png');

function unixArguments(spec: Launch) {
  return ['/usr/bin/env', 'LUMEN_HOME=' + spec.home, ...(spec.keychainOff ? ['LUMEN_KEYCHAIN=off'] : []),
    spec.bun, join(spec.repo, 'src/cli.ts'), 'start', '--port', String(spec.port), '--desktop'];
}

export function appleScript(spec: Launch) {
  const quote = (word: string) => "'" + word.replaceAll("'", "'\\''") + "'";
  const command = '(cd ' + quote(spec.repo) + ' && exec ' + unixArguments(spec).map(quote).join(' ') +
    ') </dev/null >/dev/null 2>&1 &';
  return [
    'on launchLumen()',
    '  do shell script ' + JSON.stringify(command),
    'end launchLumen',
    'on run',
    '  my launchLumen()',
    'end run',
    'on reopen',
    '  my launchLumen()',
    'end reopen',
    'on open location ignoredLocation',
    '  my launchLumen()',
    'end open location',
  ].join('\n');
}

export function linuxEntry(spec: Launch, register: boolean) {
  // Desktop Entry string escapes are decoded before Exec quoting and field
  // codes. No shell interprets the result and no URI field code is present.
  const value = (text: string) => text.replaceAll('\\', '\\\\').replaceAll('\t', '\\t').replace(/ +$/g, s => '\\s'.repeat(s.length));
  const arg = (text: string) => '"' + value(text.replace(/["$`\\]/g, '\\$&').replaceAll('%', '%%')) + '"';
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Lumen',
    'Comment=Open your local collections',
    'Categories=Office;Database;',
    'Terminal=false',
    'StartupNotify=false',
    'Icon=' + value(icon(spec.repo)),
    'Path=' + value(spec.repo),
    'Exec=' + unixArguments(spec).map(arg).join(' '),
    ...(register ? ['MimeType=x-scheme-handler/lumen;'] : []),
    '',
  ].join('\n');
}

export function windowsArguments(spec: Launch) {
  // Paths are data, even when they contain quotes understood by PowerShell
  // or percent sequences understood by ShellExecute. No URL placeholder.
  const data = Buffer.from(JSON.stringify({
    bun: spec.bun, cwd: spec.repo, home: spec.home, off: spec.keychainOff,
    args: '"' + win32.join(spec.repo, 'src/cli.ts') + '" start --port ' + spec.port + ' --desktop',
  })).toString('base64');
  return encodedCommand([
    "$d = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + data + "')) | ConvertFrom-Json",
    '$p = New-Object System.Diagnostics.ProcessStartInfo',
    '$p.FileName = $d.bun',
    '$p.WorkingDirectory = $d.cwd',
    '$p.Arguments = $d.args',
    '$p.UseShellExecute = $false',
    '$p.CreateNoWindow = $true',
    "$p.EnvironmentVariables['LUMEN_HOME'] = $d.home",
    "if ($d.off) { $p.EnvironmentVariables['LUMEN_KEYCHAIN'] = 'off' }",
    '[void][Diagnostics.Process]::Start($p)',
  ].join('\n')).join(' ');
}
