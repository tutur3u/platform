import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PUBLIC_KEY, readPublicKey } from './seal.mjs';

// Whoever holds the private half of another key could open the signed files
// before their version is published. So a change of the key has to be made here too.
const SHA256 =
  '0ae2e646d39795827208d3ac8db5e61b8e8cef507c7f22c82f4d991927f6ae29';

test('the release files are sealed for the one key that was agreed on', async () => {
  const file = await readFile(PUBLIC_KEY);
  assert.equal(createHash('sha256').update(file).digest('hex'), SHA256);
  const key = await readPublicKey();
  assert.equal(key.type, 'public');
  assert.equal(key.asymmetricKeyDetails.modulusLength, 4096);
});
