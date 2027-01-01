// The comparison: the same four cases by the shortest way, with plain names and ordinary PowerShell commands.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { encodedCommand, powershell } from '../src/desktop/windows-runtime';

const [kind, target] = process.argv.slice(2);
const wait = (command: string[]) =>
  Bun.spawn(command, {
    stdio: ['ignore', 'ignore', 'ignore'],
    windowsHide: true,
  }).exited;
const find = (name: string) =>
  [process.cwd(), ...(process.env.PATH ?? '').split(';')]
    .map((folder) => join(folder, `${name}.exe`))
    .find(existsSync) ?? null;
const commands: Record<string, () => string[] | null> = {
  browser: () => [
    powershell(),
    ...encodedCommand(
      `Invoke-Item -LiteralPath '${target?.replaceAll("'", "''")}'`
    ),
  ],
  saved: () => ['explorer.exe', `/select,${target}`],
  picker: () => [
    'powershell.exe',
    '-NoProfile',
    '-STA',
    '-Command',
    'Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; [void]$d.ShowDialog()',
  ],
  program: () => {
    const found = find('ffmpeg');
    return found ? [found] : null;
  },
};
const command = commands[kind ?? '']?.();
if (!command) throw new Error(`nothing to start for ${kind}`);
console.log(
  JSON.stringify({
    kind,
    found: kind === 'program' ? command[0] : undefined,
    exit: await wait(command),
  })
);
