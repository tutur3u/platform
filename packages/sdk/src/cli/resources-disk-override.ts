import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { normalizeResourceConfig } from './resources-config';
import { resourcePolicyAccount } from './resources-policy-account';

export const diskRecovery =
  'Use ttr storage suggest or ttr storage prune to recover space, or route the work to another host.';

export class DiskOverrideDenied extends Error {
  constructor() {
    super(
      `Disk admission override blocked by operator policy. ${diskRecovery}`
    );
  }
}

async function ownedDirectory(path: string, uid: number) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== uid || (info.mode & 0o022) !== 0)
    throw new Error('untrusted policy directory');
}

async function ownedFile(
  path: string,
  uid: number,
  flags: number,
  privateFile = false
) {
  const file = await open(
    path,
    flags | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600
  );
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.uid !== uid ||
      info.nlink !== 1 ||
      (privateFile ? (info.mode & 0o7777) !== 0o600 : (info.mode & 0o022) !== 0)
    )
      throw new Error('untrusted policy file');
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
}

async function operatorAllowsOverride(home: string, uid: number) {
  try {
    const t3 = join(home, '.t3');
    await ownedDirectory(t3, uid);
    const flag = await ownedFile(
      join(t3, 'USER-ALLOW-IGNORE-DISK'),
      uid,
      constants.O_RDONLY,
      true
    );
    await flag.close();
    return true;
  } catch {
    // The canonical config is an independent operator opt-in.
  }
  try {
    const parent = join(home, '.tuturuuu');
    const resources = join(parent, 'resources');
    await ownedDirectory(parent, uid);
    await ownedDirectory(resources, uid);
    const file = await ownedFile(
      join(resources, 'config.json'),
      uid,
      constants.O_RDONLY
    );
    try {
      return (
        normalizeResourceConfig(
          JSON.parse(await file.readFile('utf8')),
          () => {}
        ).allowIgnoreDisk === true
      );
    } finally {
      await file.close();
    }
  } catch {
    return false;
  }
}

/** Escapes pipe delimiters and line breaks so audit log lines keep fixed columns. */
export function sanitizeBlockedOverrideField(value: string): string {
  return value.replace(/[\r\n|]/gu, (char) =>
    char === '|' ? '\\u007c' : JSON.stringify(char).slice(1, -1)
  );
}

async function recordBlockedOverride(
  home: string,
  uid: number,
  args: string[]
) {
  const t3 = join(home, '.t3');
  const logs = join(t3, 'logs');
  await mkdir(t3, { mode: 0o700, recursive: true });
  await ownedDirectory(t3, uid);
  await mkdir(logs, { mode: 0o700, recursive: true });
  await ownedDirectory(logs, uid);
  const log = await ownedFile(
    join(logs, 'ignore-disk-blocks.log'),
    uid,
    constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT,
    true
  );
  try {
    const cwd = sanitizeBlockedOverrideField(process.cwd());
    const argv = JSON.stringify(args).replaceAll('|', '\\u007c');
    await log.appendFile(
      `${new Date().toISOString()} | ${hostname()} | ${process.pid} | ${process.ppid} | ${cwd} | ${argv}\n`
    );
  } finally {
    await log.close();
  }
}

export async function diskOverrideAllowed(
  env: NodeJS.ProcessEnv,
  flag = false,
  args = process.argv.slice(2)
) {
  if (!flag && env.TTR_RESOURCES_IGNORE_DISK !== '1') return false;
  if (await authorizeDiskException(args)) return true;
  throw new DiskOverrideDenied();
}

export async function authorizeDiskException(args: string[]) {
  try {
    const user = await resourcePolicyAccount();
    const home = await realpath(user.homedir);
    await ownedDirectory(home, user.uid);
    if (await operatorAllowsOverride(home, user.uid)) return true;
    await recordBlockedOverride(home, user.uid, args);
  } catch {
    process.stderr.write(
      '[ttr resources] Warning: could not append to ~/.t3/logs/ignore-disk-blocks.log.\n'
    );
  }
  return false;
}
