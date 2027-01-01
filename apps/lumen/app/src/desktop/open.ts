import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkout, findInstance, instanceRuntime, type InstanceRunner } from '../cli-instance';
import { LumenError } from '../errors';
import { tokenPath } from '../paths';
import { writePrivateFile } from '../server/token';
import { encodedCommand, powershell } from './windows-runtime';

// Some desktop environments append a location even without a placeholder.
// The launcher always ends its own arguments at this marker.
export function startArguments(input: string[]) {
  const end = input.indexOf('--desktop');
  return { desktop: end >= 0, args: end < 0 ? input : input.slice(0, end) };
}

export function browserCommand(page: string, platform: NodeJS.Platform) {
  if (platform === 'darwin') return ['/usr/bin/open', page];
  if (platform === 'win32') {
    const data = Buffer.from(page).toString('base64');
    // Only .NET: no command, so PowerShell loads no module. The browser gets the file, never the session link.
    return [powershell(), ...encodedCommand([
      "$PSModuleAutoLoadingPreference = 'None'",
      "$ErrorActionPreference = 'Stop'",
      "$i = [System.Diagnostics.ProcessStartInfo]::new([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + data + "')))",
      '$i.UseShellExecute = $true',
      '[void][System.Diagnostics.Process]::Start($i)',
    ].join('\n'))];
  }
  return ['xdg-open', page];
}

export function sessionLink(port: number, token: string) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new LumenError('invalid_session', 500, 'Could not open the current Lumen session.');
  }
  return 'http://127.0.0.1:' + port + '/#token=' + token;
}

// Keep the session fragment in the private file, out of process listings.
export function openBrowser(home: string, url: string) {
  const page = join(home, 'open.html');
  writePrivateFile(page, '<!doctype html><meta http-equiv="refresh" content="0;url=' + url + '">\n');
  try {
    Bun.spawn(browserCommand(page, process.platform), { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] }).unref();
  } catch {
    // The terminal link remains available for interactive starts.
  }
}

// Called while holding the instance lock. A port or PID alone cannot authorize
// forwarding a session. Reuse the same identity checks as the upgrade command.
export function reopen(home: string, desktop: boolean, runtime: InstanceRunner = instanceRuntime, open = openBrowser) {
  const running = findInstance(home, checkout, runtime);
  if (!running) return false;
  if (!desktop) throw new LumenError('already_running', 409, 'Lumen is already running in this data folder.');
  open(home, sessionLink(running.port, readFileSync(tokenPath(home), 'utf8')));
  return true;
}
