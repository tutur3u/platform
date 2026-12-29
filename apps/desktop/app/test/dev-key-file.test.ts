import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  linkSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileKeychain } from '../src/main/dev/key-file.ts';
import { temporary } from './this-mac-help.ts';

test('the key file is private, plain and never replaced', async (t) => {
  const folder = temporary(t);
  const path = join(folder, 'dev-planner-key');
  const chain = fileKeychain(path);
  await assert.rejects(
    chain.decryptStringAsync(Buffer.alloc(40)),
    /^Error: Error while decrypting the ciphertext/
  );
  assert.equal(existsSync(path), false, 'reading made a key');
  const kept = await chain.encryptStringAsync('one “two” ba');
  const key = readFileSync(path);
  assert.equal((await chain.decryptStringAsync(kept)).result, 'one “two” ba');
  assert.notDeepEqual(await chain.encryptStringAsync('one “two” ba'), kept);
  assert.deepEqual(readFileSync(path), key);
  assert.deepEqual(readdirSync(folder), ['dev-planner-key']);
  for (const changed of [kept.subarray(0, -1), kept.subarray(0, 20)])
    await assert.rejects(chain.decryptStringAsync(changed), /ciphertext/);

  const both = async () => {
    await assert.rejects(chain.encryptStringAsync('x'));
    // Not the words for another Keychain, which would call the data lost.
    await assert.rejects(
      chain.decryptStringAsync(kept),
      (error: Error) => !/ciphertext/.test(error.message)
    );
  };
  for (const mode of [0o644, 0o640, 0o400, 0o700]) {
    chmodSync(path, mode);
    await both();
  }
  chmodSync(path, 0o600);
  linkSync(path, join(folder, 'second'));
  await both();
  rmSync(path);
  symlinkSync(join(folder, 'second'), path);
  await both();
  rmSync(path);
  for (const content of ['', 'short', Buffer.alloc(33)]) {
    writeFileSync(path, content, { mode: 0o600 });
    await both();
    assert.deepEqual(readFileSync(path), Buffer.from(content));
    rmSync(path);
  }
  // Another key: the planner says so and keeps what is there.
  writeFileSync(path, Buffer.alloc(32, 7), { mode: 0o600 });
  await assert.rejects(chain.decryptStringAsync(kept), /ciphertext/);
});
