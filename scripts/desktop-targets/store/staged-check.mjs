// Copied into the staged app and run there with `bun test`, on the compiled
// files: no account store opens before the system store is admitted, and a
// refusal ends the start before anything of the person is read.
import { mock, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The guard asks which system it is on; this check is of the Linux rules.
Object.defineProperty(process, 'platform', { value: 'linux' });
const main = join(process.cwd(), 'dist/main');
const data = mkdtempSync(join(tmpdir(), 'staged-store-'));
let backend = 'basic_text';
let warnings = 0;
let opened = 0;
mock.module('electron', () => ({
  app: { getPath: () => data, getLocale: () => 'en', isPackaged: false },
  dialog: {
    showMessageBox: async () => {
      warnings += 1;
    },
  },
  net: {},
  session: {
    fromPartition: () => {
      opened += 1;
      return { cookies: { on() {} } };
    },
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => backend,
    encryptStringAsync: async (text) => Buffer.from('v11' + text),
    decryptStringAsync: async (bytes) => ({
      result: bytes.toString().slice(3),
    }),
  },
}));
mock.module(join(main, 'language.js'), () => ({ appLanguage: () => 'en' }));
const { admitStore } = await import(join(main, 'system-store-here.js'));
const { account } = await import(join(main, 'active-account.js'));

test('no account store opens before the system store is admitted', async () => {
  try {
    assert.throws(() => account.partition);
    assert.throws(() => account.store());
    assert.equal(await admitStore(), false);
    assert.equal(warnings, 1);
    assert.throws(() => account.store());
    assert.equal(opened, 0);
    backend = 'gnome_libsecret';
    assert.equal(await admitStore(), true);
    account.store();
    assert.equal(opened, 1);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test('a refusal quits before anything of the person is read', () => {
  const text = readFileSync(join(main, 'main.js'), 'utf8');
  const admit = text.search(
    /if \(!\(await admitStore\(\)\)\) \{\s*app\.quit\(\);\s*return;/u
  );
  assert.ok(admit >= 0, 'The start does not quit on a refusal');
  assert.ok(admit < text.indexOf('await mayStart('));
});
