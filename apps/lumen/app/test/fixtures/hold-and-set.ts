// Child process for the two-writer tests: saves one key into the key file and,
// between reading the file and writing it, tells the parent and pauses. It
// stands in for a second Lumen process (the CLI or the running app).
import { writeFileSync } from 'node:fs';
import { SecretStore } from '../../src/secrets/store';

const [home, name, value, readyPath, holdMs] = process.argv.slice(2) as [string, string, string, string, string];

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const unusedKeychain = {
  get: async () => null,
  set: async () => {
    throw new Error('the keychain must not be used');
  },
  delete: async () => false,
};

const store = new SecretStore(home, unusedKeychain, undefined, {
  afterSnapshot: () => {
    writeFileSync(readyPath, 'ready');
    sleep(Number(holdMs));
  },
});
await store.set(name, value);
