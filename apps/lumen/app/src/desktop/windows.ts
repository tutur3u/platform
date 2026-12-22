import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { icon, type Launch, windowsArguments } from './entries';
import { encodedCommand, powershell } from './windows-runtime';

export function windowsInstallTool(action: 'programs' | 'shortcut' | 'register' | 'remove' | 'status', spec: Launch, target = '', previous?: Launch) {
  const executable = powershell();
  const args = windowsArguments(spec);
  const data = JSON.stringify({
    action, target, executable, args, command: '"' + executable + '" ' + args,
    previous: previous && '"' + executable + '" ' + windowsArguments(previous),
    logo: icon(spec.repo), ico: join(spec.home, 'desktop.ico'),
  });
  const script = readFileSync(join(import.meta.dir, 'windows.ps1'), 'utf8');
  const result = Bun.spawnSync([executable, ...encodedCommand(script)], {
    windowsHide: true, timeout: 15_000, stdout: 'pipe', stderr: 'ignore',
    env: { ...process.env, LUMEN_DESKTOP_INPUT: Buffer.from(data).toString('base64') },
  });
  if (!result.success) throw new Error('Windows could not complete the Lumen desktop operation.');
  return result.stdout.toString().trim();
}
