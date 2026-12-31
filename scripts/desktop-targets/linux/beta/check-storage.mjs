import { mock, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const main = join(process.cwd(), 'dist/main');
let backend;
let warnings = 0;
let encrypted = 0;
mock.module('electron', () => ({
  dialog: {
    showMessageBox: async () => {
      warnings++;
    },
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => backend,
    encryptStringAsync: async (text) => {
      encrypted++;
      return Buffer.from(text);
    },
    decryptStringAsync: async (bytes) => ({ result: bytes.toString() }),
  },
}));
mock.module(join(main, 'language.js'), () => ({ appLanguage: () => 'en' }));
const { secureStorage, linuxKeychain } = await import(
  join(main, 'linux-password-store.js')
);
const { sessionPartition } = await import(join(main, 'linux-session.js'));

test('Mocked basic_text and unknown backends cannot open the sign-in partition', async () => {
  backend = 'gnome_libsecret';
  assert.throws(sessionPartition);
  for (backend of ['basic_text', 'unknown']) {
    assert.equal(await secureStorage(), false);
    assert.throws(sessionPartition);
    await assert.rejects(linuxKeychain.encryptStringAsync('probe'));
  }
  assert.equal(warnings, 2);
  console.log('Mocked backend refusals passed: basic_text, unknown');
  assert.equal(encrypted, 0);
  backend = 'gnome_libsecret';
  assert.equal(await secureStorage(), true);
  assert.equal(sessionPartition(), 'persist:tuturuuu-desktop');
  for (backend of ['basic_text', 'unknown', 'kwallet6'])
    assert.throws(sessionPartition);
});

test('Both desktop consumers use the checked keychain in the staged app', () => {
  const source = readFileSync(join(process.cwd(), 'src/main/main.ts'), 'utf8');
  assert.ok(source.startsWith("import './runtime-env.ts';"));
  assert.ok(
    source.includes("habitsTable(app.getPath('userData'), linuxKeychain, kept,")
  );
  assert.match(source, /new ThisMac\(\{[^}]*keychain: linuxKeychain,/u);
  assert.equal(source.includes('safeStorage'), false);
});
