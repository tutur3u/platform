import assert from 'node:assert/strict';
import test from 'node:test';
import {
  authorizeBreakGlass,
  breakGlassReceipt,
  breakGlassUse,
  confirmBreakGlass,
} from './deploy-coordinator-break-glass.mjs';

const NOW = Date.parse('2026-12-07T01:00:00Z');
const HOUR = 60 * 60_000;
const iso = (offsetMs) =>
  new Date(NOW + offsetMs).toISOString().replace('.000Z', 'Z');
const transport = { ok: false, status: 0, body: { error: 'TypeError' } };

const authorize = (setOffset, expiryOffset) =>
  authorizeBreakGlass({
    raw: `BG-20261207-01;database;${iso(setOffset)};${iso(expiryOffset)};desk`,
    project: 'database',
    response: transport,
    nowMs: NOW,
  });

test('a window of exactly two hours from its set time is accepted', () => {
  assert.equal(authorize(0, 2 * HOUR).ok, true);
  assert.equal(authorize(-HOUR, HOUR).ok, true);
});

test('two hours and one second from the set time is refused', () => {
  for (const set of [0, -HOUR])
    assert.equal(
      authorize(set, set + 2 * HOUR + 1000).reason,
      'BREAK_GLASS_EXPIRY_TOO_FAR'
    );
});

test('a set time ahead of the clock cannot stretch the window', () => {
  assert.equal(authorize(60_000, HOUR).ok, true);
  assert.equal(authorize(61_000, HOUR).reason, 'BREAK_GLASS_SET_IN_FUTURE');
});

test('a variable without a set time is malformed', () => {
  assert.equal(
    authorizeBreakGlass({
      raw: `BG-20261207-01;database;${iso(HOUR)};desk`,
      project: 'database',
      response: transport,
      nowMs: NOW,
    }).reason,
    'BREAK_GLASS_MALFORMED'
  );
});

test('the set time is recorded, rechecked and reported for audit', () => {
  const record = breakGlassUse(authorize(-HOUR, HOUR), {
    reason: 'outage',
    nowMs: NOW,
  });
  assert.equal(record.setAt, iso(-HOUR));
  assert.equal(
    breakGlassReceipt(record, { environment: 'production' }, {}).setAt,
    iso(-HOUR)
  );
  const confirm = (value) =>
    confirmBreakGlass(value, { project: 'database', nowMs: NOW });
  assert.equal(confirm(record).ok, true);
  assert.equal(
    confirm({ ...record, setAt: iso(-2 * HOUR) }).reason,
    'BREAK_GLASS_EXPIRY_TOO_FAR'
  );
  assert.equal(confirm({ ...record, setAt: undefined }).ok, false);
});
