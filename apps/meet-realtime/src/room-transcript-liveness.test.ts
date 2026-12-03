import assert from 'node:assert/strict';
import { test } from 'bun:test';
import {
  consentConnectionDeadline,
  consentHeartbeatAhead,
} from './room-transcript-liveness';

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

test('a future observation does not extend a self or room lease', () => {
  assert.equal(
    consentConnectionDeadline(1_000, new Date(2_001), 2_000),
    91_000
  );
  assert.equal(
    consentConnectionDeadline(2_001, new Date(5_000), 2_000),
    undefined
  );
  assert.equal(
    consentConnectionDeadline(2_001, new Date(NaN), 2_000),
    undefined
  );
  assert.equal(consentConnectionDeadline(1_000, new Date(NaN), 2_000), 91_000);
});

test('a heartbeat ahead of the frozen clock is live without a new deadline', () => {
  assert.equal(consentHeartbeatAhead(new Date(2_001), 2_000), true);
  assert.equal(consentHeartbeatAhead(new Date(2_000), 2_000), false);
  assert.equal(consentHeartbeatAhead(new Date(NaN), 2_000), false);
  assert.equal(consentHeartbeatAhead(null, 2_000), false);
  assert.equal(
    consentConnectionDeadline(200_000, new Date(200_001), 200_000 - 1),
    undefined
  );
});
