import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import test from 'node:test';
import type { BaseWindow, MessageBoxOptions } from 'electron';
import { ID, requirement } from '../src/main/private-update/policy.ts';
import { setLocked } from '../src/main/lock/state.ts';
import {
  decryptDevice,
  deviceRead,
  enrollIdentity,
} from '../src/main/private-update/device.ts';

test('ordinary Node processes cannot load the signed Mac device module', () => {
  assert.throws(() => deviceRead('github-read'), /identity unavailable/);
  assert.throws(() => decryptDevice('cipher', 'zip'), /identity unavailable/);
  assert.throws(enrollIdentity, /identity unavailable/);
});

test('enrollment needs fresh consent and shows only the public pair', async (t) => {
  const boxes: MessageBoxOptions[] = [];
  let choice = 0;
  let current = true;
  let calls = 0;
  let refuse = false;
  let interrupt = () => {};
  const fixture = {
    dialog: {
      async showMessageBox(_window: BaseWindow, options: MessageBoxOptions) {
        boxes.push(options);
        interrupt();
        return { response: choice };
      },
    },
    enrollIdentity() {
      calls++;
      if (refuse) throw new Error('private diagnostic');
      return { deployKey: 'public ssh', recipient: 'public age' };
    },
  };
  Object.assign(globalThis, { enrollmentFixture: fixture });
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (!context.parentURL?.endsWith('/private-update/settings.ts'))
        return next(specifier, context);
      const code =
        specifier === 'node:module'
          ? 'export const createRequire=()=>()=>globalThis.enrollmentFixture'
          : specifier === './device.ts'
            ? 'export const {enrollIdentity}=globalThis.enrollmentFixture'
            : null;
      if (!code) return next(specifier, context);
      return {
        url: 'data:text/javascript,' + encodeURIComponent(code),
        format: 'module',
        shortCircuit: true,
      };
    },
  });
  t.after(() => {
    setLocked(false);
    hooks.deregister();
    Reflect.deleteProperty(globalThis, 'enrollmentFixture');
  });
  const { enrollDevice, explainEnrollment } =
    await import('../src/main/private-update/settings.ts');
  const parent = { isDestroyed: () => false } as BaseWindow;
  const explain = () => explainEnrollment(parent, 'draft', false);
  const notice = explain();
  assert.equal(boxes.length, 1);
  {
    const duplicate = explain();
    setLocked(true);
    await Promise.all([notice, duplicate, explain()]);
  }
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0]?.signal?.aborted, true);
  assert.equal(calls, 0);
  setLocked(false);
  boxes.length = 0;
  const open = (vi = false) =>
    enrollDevice({} as BaseWindow, vi, () => current);
  await open();
  assert.equal(calls, 0);
  assert.equal(boxes[0]?.defaultId, 0);
  assert.equal(boxes[0]?.cancelId, 0);
  choice = 1;
  interrupt = () => {
    setLocked(true);
    setLocked(false);
  };
  await open();
  assert.equal(boxes[1]?.signal?.aborted, true);
  assert.equal(calls, 0);
  interrupt = () => {
    current = false;
  };
  await open();
  assert.equal(calls, 0);
  current = true;
  interrupt = () => {};
  await open(true);
  assert.equal(calls, 1);
  assert.deepEqual(boxes.at(-2)?.buttons, ['Hủy', 'Đăng ký']);
  assert.equal(boxes.at(-1)?.detail, 'public ssh\n\npublic age');
  refuse = true;
  await open();
  assert.equal(calls, 2);
  assert.match(boxes.at(-1)?.detail ?? '', /Couldn’t verify/);
  assert.doesNotMatch(JSON.stringify(boxes), /private diagnostic/);
});

test('only the measured descriptor can load, and swaps prevent credential access', async (t) => {
  const url = new URL(
    '../src/main/private-update/device.ts?fixture',
    import.meta.url
  );
  const root = '/Applications/Tuturuuu (Canary).app/Contents';
  const executable = root + '/MacOS/Tuturuuu (Canary)';
  const bytes = Buffer.from('synthetic image');
  const pin = createHash('sha256').update(bytes).digest('hex');
  let fault = 'signature';
  let inode = 1n;
  const attempts: string[] = [];
  let closed = 0;
  let reads = 0;
  const stat = () => ({
    dev: 1n,
    ino: inode,
    ctimeNs: 0n,
    size: BigInt(bytes.length),
    mode: 0o755n,
    isFile: () => true,
    nlink: 1n,
  });
  const fixture = {
    createRequire: () => (name: string) => {
      assert.equal(name, 'electron');
      return { app: { isPackaged: true, getPath: () => '/home' } };
    },
    constants: { O_NOFOLLOW: 1, O_RDONLY: 0, O_NONBLOCK: 2 },
    realpathSync: (file: string) => file,
    openSync: () => 44,
    closeSync: () => closed++,
    fstatSync: stat,
    lstatSync: stat,
    readSync: (fd: number, target: Buffer) => {
      assert.equal(fd, 44);
      if (fault === 'before') inode++;
      return bytes.copy(target);
    },
    ownerMaterial: () => ({}),
    execFileSync: (program: string, args: string[]) => {
      if (fault === 'signature') throw new Error('wrong signer');
      if (program === '/usr/bin/plutil')
        return fault === 'pin' ? '0'.repeat(64) : pin;
      assert.equal(program, '/usr/bin/codesign');
      if (args.at(-1) === String(process.pid)) {
        const runningPin = fault === 'swapped bundle' ? 'a'.repeat(64) : pin;
        const expected =
          requirement(ID) +
          ' and info[TuturuuuDeviceSHA256] = "' +
          runningPin +
          '"';
        if (args[2] !== expected) throw new Error('running app rejected addon');
        assert.deepEqual(args, [
          '--verify',
          '-R',
          expected,
          String(process.pid),
        ]);
      }
    },
  };
  Object.assign(globalThis, { loaderFixture: fixture });
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL !== url.href) return next(specifier, context);
      const fields: Record<string, string> = {
        'node:module': 'createRequire',
        'node:fs':
          'constants,realpathSync,openSync,closeSync,fstatSync,lstatSync,readSync',
        'node:child_process': 'execFileSync',
        './material.ts': 'ownerMaterial',
      };
      if (!fields[specifier]) return next(specifier, context);
      const code =
        'export const {' + fields[specifier] + '}=globalThis.loaderFixture';
      return {
        url: 'data:text/javascript,' + encodeURIComponent(code),
        format: 'module',
        shortCircuit: true,
      };
    },
  });
  const replacements = {
    platform: 'darwin',
    arch: 'arm64',
    type: 'browser',
    execPath: executable,
    argv: [executable],
    resourcesPath: root + '/Resources',
    dlopen(addon: { exports: object }, name: string) {
      attempts.push(name);
      if (fault === 'unsupported') throw new Error('no descriptor loading');
      if (fault === 'during') inode++;
      addon.exports = {
        read: () => {
          reads++;
          return Buffer.from('fixture');
        },
      };
    },
  };
  const original = Object.getOwnPropertyDescriptors(process);
  t.after(() => {
    for (const key of Object.keys(replacements)) {
      const old = Object.getOwnPropertyDescriptor(original, key)?.value;
      if (old) Object.defineProperty(process, key, old);
      else Reflect.deleteProperty(process, key);
    }
    hooks.deregister();
    Reflect.deleteProperty(globalThis, 'loaderFixture');
  });
  const api: typeof import('../src/main/private-update/device.ts') =
    await import(url.href);
  for (const [key, value] of Object.entries(replacements))
    Object.defineProperty(process, key, { value, configurable: true });
  const read = () => api.deviceRead('github-read');
  assert.throws(read, /wrong signer/);
  fault = 'pin';
  assert.throws(read, /identity unavailable/);
  // The plist and file agree, but the live app was signed for a different addon.
  fault = 'swapped bundle';
  assert.throws(read, /running app rejected addon/);
  fault = 'before';
  assert.throws(read, /identity unavailable/);
  assert.equal(attempts.length, 0);
  fault = 'unsupported';
  assert.throws(read, /no descriptor loading/);
  fault = 'during';
  assert.throws(read, /identity unavailable/);
  assert.equal(reads, 0);
  fault = '';
  assert.deepEqual(read(), Buffer.from('fixture'));
  assert.equal(reads, 1);
  assert.equal(closed, 7);
  assert.deepEqual(attempts, Array(3).fill('/dev/fd/44'));
});
