import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { hasReconciledAuthority } from './wave1-native-production-resolution.mjs';
import {
  fixture,
  matches,
} from './wave1-native-reconciled-refusal.fixture.mjs';

// Every reconciled refusal record names and cites its ACK ids; see
// wave1-native-reconciled-refusal.test.mjs for the record's other conditions.

test('reconciled refusal authority: both fixtures cite their ACK ids', () => {
  for (const serving of ['candidate', 'rollback'])
    assert.equal(hasReconciledAuthority(fixture(serving).resolution), true);
});

test('reconciled refusal authority: a kept candidate needs no restore ACK', () => {
  const p = fixture('candidate');
  p.resolution.authority = 'Security Desk code ACK DESK-ACK-1';
  assert.equal(hasReconciledAuthority(p.resolution), true);
  assert.equal(matches(p), true);
});

// A kept candidate had no hand restore, so a restore ACK there is bad data.
for (const restoreAckId of [
  'RESTORE-ACK-1',
  'DESK-ACK-1',
  '../x',
  '',
  null,
  undefined,
])
  test(`reconciled refusal authority: a kept candidate naming restore ACK ${JSON.stringify(restoreAckId)} refuses`, () => {
    const p = fixture('candidate');
    p.resolution.restoreAckId = restoreAckId;
    assert.equal(hasReconciledAuthority(p.resolution), false);
    assert.equal(matches(p), false);
  });

// A malformed id refuses even when the authority cites it word for word.
const citedDeskAck = (id) => (r) => {
  r.deskAckId = id;
  r.authority = `Security Desk code ACK ${id}; restore ACK RESTORE-ACK-1`;
};
const citedRestoreAck = (id) => (r) => {
  r.restoreAckId = id;
  r.authority = `Security Desk code ACK DESK-ACK-1; restore ACK ${id}`;
};

const authorityRefusals = [
  ['a missing Desk ACK id', (r) => delete r.deskAckId],
  ['an empty Desk ACK id', (r) => (r.deskAckId = '')],
  ['a Desk ACK id with a space', (r) => (r.deskAckId = 'DESK ACK')],
  ['a cited Desk ACK id starting with punctuation', citedDeskAck('-ACK-1')],
  ['a cited Desk ACK id with a slash', citedDeskAck('DESK/ACK-1')],
  ['a cited Desk ACK id over 128 characters', citedDeskAck('A'.repeat(129))],
  [
    'a cited Desk ACK id that is not a string',
    (r) => {
      r.deskAckId = 1;
      r.authority = 'Security Desk code ACK 1; restore ACK RESTORE-ACK-1';
    },
  ],
  ['a cited Desk ACK id ending in a dot', citedDeskAck('DESK-ACK-1.')],
  ['a missing authority', (r) => delete r.authority],
  ['an authority that is not a string', (r) => (r.authority = ['DESK-ACK-1'])],
  [
    'an authority that does not cite the Desk ACK',
    (r) => (r.authority = 'per-Worker restore ACK RESTORE-ACK-1'),
  ],
  [
    'an authority citing only a longer id',
    (r) =>
      (r.authority =
        'Security Desk code ACK DESK-ACK-10; restore ACK RESTORE-ACK-1'),
  ],
  [
    'an authority citing the id inside another token',
    (r) =>
      (r.authority =
        'Security Desk code ACK XDESK-ACK-1; restore ACK RESTORE-ACK-1'),
  ],
  ['a hand restore without a restore ACK id', (r) => delete r.restoreAckId],
  [
    'a hand restore with a malformed restore ACK id',
    (r) => (r.restoreAckId = 'RESTORE ACK'),
  ],
  [
    'a hand restore citing a restore ACK id starting with punctuation',
    citedRestoreAck('-RESTORE-1'),
  ],
  [
    'a hand restore reusing the Desk ACK id as its restore ACK',
    (r) => {
      r.restoreAckId = 'DESK-ACK-1';
      r.authority = 'Security Desk code ACK DESK-ACK-1';
    },
  ],
  [
    'a hand restore whose authority does not cite the restore ACK',
    (r) => (r.authority = 'Security Desk code ACK DESK-ACK-1'),
  ],
  [
    'a hand restore reusing the Desk ACK id in another case',
    (r) => {
      r.restoreAckId = 'desk-ack-1';
      r.authority = 'Security Desk code ACK DESK-ACK-1; restore ACK desk-ack-1';
    },
  ],
  ['a cited Desk ACK id starting with an underscore', citedDeskAck('_ACK-1')],
  [
    'an authority citing the Desk ACK id only in another case',
    (r) =>
      (r.authority =
        'Security Desk code ACK desk-ack-1; restore ACK RESTORE-ACK-1'),
  ],
  [
    'an authority citing the Desk ACK id only in brackets',
    (r) =>
      (r.authority =
        'Security Desk code ACK [DESK-ACK-1]; restore ACK RESTORE-ACK-1'),
  ],
  [
    'an authority citing the Desk ACK id only in backquotes',
    (r) =>
      (r.authority =
        'Security Desk code ACK `DESK-ACK-1`; restore ACK RESTORE-ACK-1'),
  ],
];

for (const [index, [name, mutate]] of authorityRefusals.entries()) {
  test(`reconciled refusal authority ${String(index + 1).padStart(2, '0')}: ${name} refuses`, () => {
    const p = fixture('rollback');
    mutate(p.resolution);
    assert.equal(hasReconciledAuthority(p.resolution), false);
    assert.equal(matches(p), false);
  });
}

for (const serving of ['Rollback', 'Candidate', null, undefined, 1])
  test(`reconciled refusal authority: serving ${JSON.stringify(serving) ?? 'undefined'} needs a restore ACK`, () => {
    const p = fixture('rollback');
    p.resolution.serving = serving;
    delete p.resolution.restoreAckId;
    p.resolution.authority = 'Security Desk code ACK DESK-ACK-1';
    assert.equal(hasReconciledAuthority(p.resolution), false);
  });

test('reconciled refusal authority: a missing serving value needs a restore ACK', () => {
  const p = fixture('rollback');
  delete p.resolution.serving;
  delete p.resolution.restoreAckId;
  p.resolution.authority = 'Security Desk code ACK DESK-ACK-1';
  assert.equal(hasReconciledAuthority(p.resolution), false);
});

test('reconciled refusal authority: a 1-character id is accepted', () => {
  const p = fixture('rollback');
  citedDeskAck('D')(p.resolution);
  assert.equal(matches(p), true);
});

test('reconciled refusal authority: a 128-character id is accepted', () => {
  const p = fixture('rollback');
  citedDeskAck('A'.repeat(128))(p.resolution);
  assert.equal(matches(p), true);
});

test('reconciled refusal authority: trailing punctuation still cites the id', () => {
  const p = fixture('rollback');
  p.resolution.authority =
    'Desk ACK (DESK-ACK-1), restore ACK RESTORE-ACK-1: cleared.';
  assert.equal(matches(p), true);
});

test('reconciled refusal authority: every reviewed record of this kind cites its ACKs', () => {
  const records = JSON.parse(
    readFileSync(
      new URL('./wave1-native-production-resolutions.json', import.meta.url),
      'utf8'
    )
  );
  for (const record of records.filter(
    (r) => r.outcome === 'refused-rollback-reconciled'
  ))
    assert.equal(
      hasReconciledAuthority(record),
      true,
      `${record.app} run ${record.runId} must name and cite its Desk ACK`
    );
});
