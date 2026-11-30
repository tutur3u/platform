import assert from 'node:assert/strict';
import { test } from 'bun:test';
import { consentConnectionDeadline } from './room-transcript-liveness';

test('an open connection needs a current server-observed consent lease', () => {
  const joinedAt = 1000;
  assert.equal(consentConnectionDeadline(joinedAt, null, 90_999), 91_000);
  assert.equal(consentConnectionDeadline(joinedAt, null, 91_000), undefined);
  assert.equal(
    consentConnectionDeadline(joinedAt, new Date(61_000), 91_000),
    151_000
  );
  assert.equal(
    consentConnectionDeadline(joinedAt, new Date(61_000), 151_000),
    undefined
  );
  assert.equal(consentConnectionDeadline(Number.NaN, null, 91_000), undefined);
});
