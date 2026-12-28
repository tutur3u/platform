import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { isMainThread } from 'node:worker_threads';
import { ownerMaterial } from './material.ts';
import { ID, NAME, PRODUCT, requirement } from './policy.ts';

type Account = 'github-read';
type Device = {
  enroll(): { deployKey: string; recipient: string };
  read(kind: Account): Buffer;
  decrypt(cipher: string, zip: string): Promise<void>;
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
  const descriptor = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const file = fstatSync(descriptor, { bigint: true });
    const unchanged = () => {
      const named = lstatSync(path, { bigint: true });
      if (
        !named.isFile() ||
        named.nlink !== 1n ||
        named.mode & 0o022n ||
        named.size <= 0n ||
        named.size > 32n * 1024n * 1024n ||
        named.dev !== file.dev ||
        named.ino !== file.ino ||
        named.size !== file.size ||
        named.ctimeNs !== file.ctimeNs ||
        realpathSync(path) !== path
      )
        unavailable();
    };
    unchanged();
    const options = {
      cwd: '/',
      env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' },
      timeout: 20_000,
    };
    for (const [target, id] of [
      [root, ID],
      [path, ID + '.device'],
    ] as const) {
      execFileSync(
        '/usr/bin/codesign',
        ['--verify', '--strict', '-R', requirement(id), target],
        { ...options, stdio: 'ignore' }
      );
    }
    const pin = execFileSync(
      '/usr/bin/plutil',
      [
        '-extract',
        'TuturuuuDeviceSHA256',
        'raw',
        '-o',
        '-',
        join(root, 'Contents/Info.plist'),
      ],
      { ...options, maxBuffer: 128, encoding: 'utf8' }
    ).trim();
    const bytes = Buffer.alloc(Number(file.size));
    if (readSync(descriptor, bytes, 0, bytes.length, 0) !== bytes.length)
      unavailable();
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== pin) unavailable();
    // A replacement bundle can have a valid signature and a matching plist.
    // Require the running Electron process to authorize these exact bytes.
    execFileSync(
      '/usr/bin/codesign',
      [
        '--verify',
        '-R',
        requirement(ID) + ' and info[TuturuuuDeviceSHA256] = "' + digest + '"',
        String(process.pid),
      ],
      { ...options, stdio: 'ignore' }
    );
    unchanged();
    // Keep the measured file open across dyld resolution. Never retry with
    // the mutable bundle path if descriptor loading is unsupported.
    const addon = { exports: {} as Device };
    process.dlopen(addon, '/dev/fd/' + descriptor);
    unchanged();
    loaded = addon.exports;
    return loaded;
  } finally {
    closeSync(descriptor);
  }
}

export function decryptDevice(cipher: string, zip: string): Promise<void> {
  return device().decrypt(cipher, zip);
}

// The caller owns the returned bytes and must wipe them after writing to stdin.
export function deviceRead(kind: Account): Buffer {
  const bytes = device().read(kind);
  if (!Buffer.isBuffer(bytes)) unavailable();
  if (
    bytes.length === 0 ||
    bytes.length >= 4096 ||
    bytes.includes(10) ||
    bytes.includes(13)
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
