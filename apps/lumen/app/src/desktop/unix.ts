import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { appleScript, icon, type Launch, linuxEntry } from './entries';

export type Run = (args: string[]) => string | null;

export const runTool: Run = (args) => {
  try {
    const result = Bun.spawnSync(args, { timeout: 15_000, stdout: 'pipe', stderr: 'ignore' });
    return result.success ? result.stdout.toString().trim() : null;
  } catch {
    return null;
  }
};

const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

export function macHandler(run: Run, target: string) {
  const lookup = [
    "ObjC.import('AppKit')",
    "const url = $.NSURL.URLWithString('lumen://open')",
    "const handler = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL(url)",
    "(!handler || handler.isNil()) ? 'free' : ObjC.unwrap(handler.path)",
  ].join('\n');
  const result = run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', lookup]);
  return result === target ? 'owned' : result === 'free' ? 'free' : 'unavailable';
}

export function macBundle(target: string, spec: Launch, register: boolean, run: Run) {
  const requireTool = (args: string[]) => {
    if (run(args) === null) throw new Error('Could not create the Lumen app with ' + args[0] + '.');
  };
  requireTool(['/usr/bin/osacompile', '-o', target, '-e', appleScript(spec)]);
  const plist = join(target, 'Contents', 'Info.plist');
  const set = (key: string, value: unknown) => {
    const args = typeof value === 'boolean' ? [key, '-bool', value ? 'YES' : 'NO', plist] :
      typeof value === 'string' ? [key, '-string', value, plist] : [key, '-json', JSON.stringify(value), plist];
    if (run(['/usr/bin/plutil', '-insert', ...args]) === null) {
      requireTool(['/usr/bin/plutil', '-replace', ...args]);
    }
  };
  set('CFBundleIdentifier', 'com.tuturuuu.lumen');
  set('CFBundleName', 'Lumen');
  set('CFBundleDisplayName', 'Lumen');
  set('CFBundleIconFile', 'Lumen.icns');
  set('LSUIElement', true);
  if (register) {
    set('CFBundleURLTypes', [{
      CFBundleURLName: 'com.tuturuuu.lumen',
      CFBundleURLSchemes: ['lumen'],
      CFBundleTypeRole: 'Viewer',
    }]);
  }

  // An ic09 chunk contains the original 512px PNG.
  const png = readFileSync(icon(spec.repo));
  const header = Buffer.alloc(16);
  header.write('icns');
  header.writeUInt32BE(png.length + 16, 4);
  header.write('ic09', 8);
  header.writeUInt32BE(png.length + 8, 12);
  writeFileSync(join(target, 'Contents', 'Resources', 'Lumen.icns'), Buffer.concat([header, png]), { flag: 'wx' });
  requireTool(['/usr/bin/codesign', '--force', '--sign', '-', target]);
}

export function macRegister(target: string, remove: boolean, run: Run) {
  return run([lsregister, remove ? '-u' : '-f', target]) !== null;
}

const query = ['xdg-mime', 'query', 'default', 'x-scheme-handler/lumen'];

export function linuxHandler(run: Run) {
  const result = run(query);
  return result === 'com.tuturuuu.Lumen.desktop' ? 'owned' : result === '' ? 'free' : 'unavailable';
}

export function linuxLauncher(target: string, spec: Launch, register: boolean) {
  writeFileSync(target, linuxEntry(spec, register), { flag: 'wx', mode: 0o700 });
}

export function linuxRefresh(target: string, register: boolean, run: Run) {
  // Advertise through the MIME cache. Never rewrite the user's mimeapps.list.
  run(['update-desktop-database', dirname(target)]);
  return register && run(query) === 'com.tuturuuu.Lumen.desktop';
}
