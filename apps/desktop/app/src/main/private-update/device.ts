import { execFileSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { isMainThread } from 'node:worker_threads';
import { ownerMaterial } from './material.ts';
import { ID, NAME, PRODUCT, requirement } from './policy.ts';

type Account = 'github-read' | 'age-device';
type Device = {
  enroll(): { deployKey: string; recipient: string };
  read(kind: Account): Buffer;
};

function unavailable(): never {
  throw new Error('Device identity unavailable');
}

let loaded: Device | undefined;

// Verify the sealed app and addon before executing native code. Each native
// operation also checks the running process and the installed signatures.
function device(): Device {
  if (
    process.platform !== 'darwin' ||
    process.arch !== 'arm64' ||
    process.type !== 'browser' ||
    !isMainThread ||
    process.argv.length !== 1 ||
    process.argv[0] !== process.execPath ||
    !isAbsolute(process.resourcesPath)
  )
    unavailable();
  const load = createRequire(import.meta.url);
  const { app } = load('electron') as typeof import('electron');
  const root = join(process.resourcesPath, '../..');
  if (
    !app.isPackaged ||
    !['/Applications', join(app.getPath('home'), 'Applications')].some(
      (base) => root === join(base, NAME)
    ) ||
    process.resourcesPath !== join(root, 'Contents/Resources') ||
    process.execPath !== join(root, 'Contents/MacOS', PRODUCT)
  )
    unavailable();
  if (loaded) return loaded;
  if (!ownerMaterial(process.resourcesPath)) unavailable();
  const path = join(process.resourcesPath, 'updates/device.node');
  const file = lstatSync(path);
  if (
    !file.isFile() ||
    file.nlink !== 1 ||
    file.mode & 0o022 ||
    realpathSync(path) !== path
  )
    unavailable();
  for (const [target, id] of [
    [root, ID],
    [path, ID + '.device'],
  ] as const) {
    execFileSync(
      '/usr/bin/codesign',
      ['--verify', '--strict', '-R', requirement(id), target],
      {
        cwd: '/',
        env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' },
        stdio: 'ignore',
        timeout: 20_000,
      }
    );
  }
  loaded = load(path) as Device;
  return loaded;
}

// The caller owns the returned bytes and must wipe them after writing to stdin.
export function deviceRead(kind: Account): Buffer {
  const bytes = device().read(kind);
  if (!Buffer.isBuffer(bytes)) unavailable();
  if (
    bytes.length === 0 ||
    bytes.length >= 4096 ||
    bytes.includes(10) ||
    bytes.includes(13) ||
    (kind === 'age-device' &&
      (bytes.length !== 74 ||
        !bytes.subarray(0, 16).equals(Buffer.from('AGE-SECRET-KEY-1'))))
  ) {
    bytes.fill(0);
    unavailable();
  }
  return bytes;
}

export function enrollIdentity() {
  const { deployKey, recipient } = device().enroll();
  if (
    typeof deployKey !== 'string' ||
    !/^ssh-ed25519 [A-Za-z0-9+/]{68}$/.test(deployKey) ||
    typeof recipient !== 'string' ||
    !/^age1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}$/.test(recipient)
  )
    unavailable();
  return { deployKey, recipient };
}
