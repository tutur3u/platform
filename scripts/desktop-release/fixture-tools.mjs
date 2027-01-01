import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { digest } from './stable-checkpoint.mjs';

export function fixtureTools(t) {
  const {
    CANARY_AGE_PATH: agePath,
    CANARY_AGE_SHA256: ageDigest,
    CANARY_KEYGEN_PATH: keygen,
    CANARY_KEYGEN_SHA256: keygenDigest,
    CANARY_REQUIRE_PROTECTED: required,
  } = process.env;
  if (
    [agePath, ageDigest, keygen, keygenDigest].every((x) => x === undefined) &&
    (required === undefined || required === '0')
  ) {
    t.skip('Optional pinned age tools absent');
    return;
  }
  for (const [path, hash] of [
    [agePath, ageDigest],
    [keygen, keygenDigest],
  ]) {
    assert(
      typeof path === 'string' && isAbsolute(path),
      'missing or relative tool path'
    );
    assert.match(hash, /^[a-f0-9]{64}$/u);
    assert.equal(digest(readFileSync(path)), hash, 'fixture tool mismatch');
  }
  return { agePath, ageDigest, keygen };
}
