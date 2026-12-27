import { constants, copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { checkout } from '../cli-instance';
import { LumenError } from '../errors';
import { ensurePrivateDir } from '../paths';
import { withFileLock } from '../secrets/file-lock';
import { keychainMode } from '../secrets/store-errors';
import type { Launch } from './entries';
import {
  conflict, digest, exists, readReceipt, type Receipt, type Replacement,
  replaceFiles, stagedReceipt, validSpec, verify,
} from './receipt';
import { linuxHandler, linuxLauncher, linuxRefresh, macBundle, macHandler, macRegister, type Run, runTool } from './unix';
import { windowsInstallTool } from './windows';

export type System = {
  platform: 'linux' | 'darwin' | 'win32';
  directory: string;
  run: Run;
  windows: typeof windowsInstallTool;
};

export type DesktopState = 'missing' | 'repair' | 'ready' | 'links' | 'approval' | 'conflict' | 'disabled' | 'unsupported';

function sameLaunch(a: Launch, b: Launch) {
  return a.bun === b.bun && a.port === b.port && a.keychainOff === b.keychainOff &&
    a.repo === b.repo && a.home === b.home;
}

function registeredLaunch(receipt?: Receipt) {
  return receipt?.registered ? receipt.spec : receipt?.previousRegistration;
}

function inspect({ directory, platform }: System, spec: Launch) {
  if (!validSpec(spec) || !isAbsolute(directory)) {
    throw new LumenError('desktop_config', 400, 'Check the Lumen paths and port.');
  }
  const name = { linux: 'com.tuturuuu.Lumen.desktop', darwin: 'Lumen.app', win32: 'Lumen.lnk' }[platform];
  const target = join(directory, name);
  const record = join(spec.home, 'desktop-' + platform + '.json');
  const ico = join(spec.home, 'desktop.ico');
  const saved = readReceipt(record, target, spec, platform === 'win32');
  const receipt = saved?.receipt;
  verify(target, receipt?.hash);
  if (platform === 'win32') verify(ico, receipt?.iconHash);
  const launcher = exists(target);
  const icon = platform === 'win32' && exists(ico);
  const current = receipt && sameLaunch(receipt.spec, spec) && launcher && (platform !== 'win32' || icon);
  return { target, record, ico, receipt, recordHash: saved?.recordHash, launcher, icon, current };
}

type Installation = ReturnType<typeof inspect>;

function handler(system: System, spec: Launch, target: string) {
  if (system.platform === 'darwin') return macHandler(system.run, target);
  if (system.platform === 'linux') return linuxHandler(system.run);
  try { return system.windows('status', spec); }
  catch { return 'unavailable'; }
}

export function desktopStatus(system: System, spec: Launch): DesktopState {
  try {
    const { current, receipt, target } = inspect(system, spec);
    if (!receipt) return 'missing';
    if (!current) return 'repair';
    const association = handler(system, receipt.previousRegistration ?? spec, target);
    if (receipt.registered && association === 'owned') return 'ready';
    if (receipt.previousRegistration && association === 'owned') return 'links';
    if (association === 'free' && (!receipt.registered || system.platform === 'win32')) return 'links';
    return 'approval';
  } catch (error) {
    if (error instanceof LumenError && error.code === 'desktop_conflict') return 'conflict';
    throw error;
  }
}

function install(system: System, spec: Launch, before: Installation) {
  const { directory, platform, run, windows } = system;
  const { target, record, ico, receipt: old, launcher, icon, recordHash } = before;
  mkdirSync(directory, { recursive: true });
  const temp = mkdtempSync(join(directory, '.lumen-'));
  const staged = join(temp, basename(target));
  let privateTemp: string | undefined;
  try {
    privateTemp = mkdtempSync(join(spec.home, '.desktop-'));
    const files: Replacement[] = [];
    const previous = platform === 'win32' ? registeredLaunch(old) : undefined;
    let registered = false;
    let iconHash: string | undefined;
    if (platform === 'win32') {
      windows('shortcut', spec, staged);
      registered = !!previous && sameLaunch(previous, spec);
      const stagedIcon = join(privateTemp, 'desktop.ico');
      copyFileSync(staged + '.ico', stagedIcon, constants.COPYFILE_EXCL);
      iconHash = digest(stagedIcon);
      if (!icon || iconHash !== old?.iconHash) files.push({ path: ico, previous: icon ? old?.iconHash : undefined, staged: stagedIcon });
    } else {
      const association = handler(system, spec, target);
      registered = association === 'free' || (association === 'owned' && old?.registered === true);
      if (platform === 'darwin') macBundle(staged, spec, registered, run);
      else linuxLauncher(staged, spec, registered);
    }
    // The shortcut and the registered command can diverge until Windows accepts the update.
    const receipt: Receipt = {
      target, hash: digest(staged), iconHash, spec, registered,
      previousRegistration: registered ? undefined : previous,
    };
    if (!launcher || receipt.hash !== old?.hash) files.push({ path: target, previous: launcher ? old?.hash : undefined, staged });
    const stagedRecord = stagedReceipt(privateTemp, receipt);
    const stagedHash = digest(stagedRecord);
    files.push({ path: record, previous: recordHash, staged: stagedRecord });
    // Compilation or a native prompt can take time. Recheck even the files we plan to keep.
    const latest = inspect(system, spec);
    if (recordHash !== latest.recordHash || launcher !== latest.launcher || icon !== latest.icon) throw conflict();
    replaceFiles(files);

    // The launcher and its recovery record are in place even if the OS
    // refuses the optional link association.
    if (platform === 'linux') return linuxRefresh(target, registered, run);
    if (platform === 'darwin') {
      return macRegister(target, false, run) && registered && macHandler(run, target) === 'owned';
    }
    try {
      if (windows('register', spec, undefined, previous) !== 'registered') return false;
    } catch { return false; }
    if (!registered) {
      const final = mkdtempSync(join(privateTemp, 'registered-'));
      const completed = { ...receipt, registered: true, previousRegistration: undefined };
      replaceFiles([{ path: record, previous: stagedHash, staged: stagedReceipt(final, completed) }]);
    }
    return handler(system, spec, target) === 'owned';
  } finally {
    rmSync(temp, { recursive: true, force: true });
    if (privateTemp) rmSync(privateTemp, { recursive: true, force: true });
  }
}

function remove(system: System, spec: Launch, before: Installation) {
  const { platform, run, windows } = system;
  const { receipt, target, ico, record } = before;
  if (!receipt) return 'No launcher is registered for this data folder.';
  const registered = registeredLaunch(receipt);
  if (platform === 'win32' && registered) windows('remove', registered);
  if (platform === 'darwin' && before.launcher) macRegister(target, true, run);
  const latest = inspect(system, spec);
  if (latest.recordHash !== before.recordHash) throw conflict();
  if (latest.launcher) rmSync(target, { recursive: platform === 'darwin' });
  if (platform === 'linux') linuxRefresh(target, false, run);
  if (latest.icon) rmSync(ico);
  if (digest(record) !== before.recordHash) throw conflict();
  rmSync(record);
  return 'Removed the Lumen launcher. Your data is unchanged.';
}

export function manageDesktop(system: System, spec: Launch, action: 'install' | 'repair' | 'remove') {
  if (!validSpec(spec)) throw new LumenError('desktop_config', 400, 'Check the Lumen paths and port.');
  ensurePrivateDir(spec.home);
  return withFileLock(join(spec.home, 'desktop.lock'), () => {
    const record = join(spec.home, 'desktop-' + system.platform + '.json');
    if (action === 'remove' && !exists(record)) return 'No launcher is registered for this data folder.';
    const before = inspect(system, spec);
    if (action === 'remove') return remove(system, spec, before);
    const skipLinks = action === 'install' && !before.receipt?.previousRegistration;
    if (before.current && (skipLinks || desktopStatus(system, spec) !== 'links')) {
      return 'Lumen is already installed.';
    }
    const active = install(system, spec, before);
    return active ? 'Installed Lumen and lumen://open.' :
      'Installed Lumen. The URL handler is unavailable or already in use. Search for Lumen in your app menu.';
  }, { waitMs: 0 });
}

export function launchSpec(home: string, port: number): Launch {
  return { repo: checkout, bun: process.execPath, home, port, keychainOff: keychainMode() === 'off' };
}

export function desktopSystem(spec: Launch): System {
  const platform = process.platform;
  let directory: string;
  if (platform === 'darwin') directory = join(homedir(), 'Applications');
  else if (platform === 'win32') directory = windowsInstallTool('programs', spec);
  else if (platform === 'linux') {
    const data = process.env.XDG_DATA_HOME;
    directory = join(data && isAbsolute(data) ? data : join(homedir(), '.local/share'), 'applications');
  } else throw new LumenError('unsupported_desktop', 400, 'No desktop launcher for this platform.');
  if (!isAbsolute(directory)) throw new Error('Could not find the applications folder.');
  return { platform, directory, run: runTool, windows: windowsInstallTool };
}

export function skipAutoInstall(env: NodeJS.ProcessEnv, platform: NodeJS.Platform) {
  return !!(env.CI || env.SSH_CONNECTION || env.LUMEN_NO_DESKTOP === '1' ||
    (platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY) ||
    (platform === 'darwin' && userInfo().homedir !== homedir()));
}

export function desktopCommand(home: string, [action, ...args]: string[]) {
  if (action !== 'install' && action !== 'remove') throw new LumenError('usage', 400, 'Use desktop install or desktop remove.');
  const { values } = parseArgs({ args, options: {
    port: { type: 'string', default: '4747' }, auto: { type: 'boolean' },
  } });
  if (action === 'install' && values.auto && skipAutoInstall(process.env, process.platform)) {
    return console.log('Skipping the desktop launcher in this environment.');
  }
  const spec = launchSpec(home, Number(values.port));
  console.log(manageDesktop(desktopSystem(spec), spec, action));
}
