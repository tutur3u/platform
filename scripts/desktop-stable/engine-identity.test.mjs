import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertSameIdentity,
  identityFrom,
  PUBLIC_ENGINE,
} from './engine-identity.mjs';

const said = {
  show: `Executable=/x/lumen\nIdentifier=${PUBLIC_ENGINE.identifier}\nFormat=Mach-O thin (arm64)\nTeamIdentifier=${PUBLIC_ENGINE.team}\n`,
  rule: `designated => ${PUBLIC_ENGINE.requirement}\n`,
  grants: { 'com.apple.security.cs.allow-jit': true },
};

test('the engine that people have is recognized', () => {
  assert.deepEqual(identityFrom(said), PUBLIC_ENGINE);
  const same = assertSameIdentity(identityFrom(said), identityFrom(said));
  assert.deepEqual(same, PUBLIC_ENGINE);
});

test('another name, team, rule or right stops the release', () => {
  for (const other of [
    { identifier: 'com.tuturuuu.desktop.engine' },
    { team: 'AAAAAAAAAA' },
    { requirement: PUBLIC_ENGINE.requirement.replace('.lumen', '.engine') },
    { entitlements: {} },
    { entitlements: { ...PUBLIC_ENGINE.entitlements, more: true } },
  ]) {
    const next = { ...PUBLIC_ENGINE, ...other };
    assert.throws(() => assertSameIdentity(next), /Saved keys would be lost/u);
    // The public file decides too, not only what was written down about it.
    assert.throws(
      () => assertSameIdentity({ ...PUBLIC_ENGINE }, next),
      /Saved keys would be lost/u
    );
  }
});

test('a missing or double line in the signature is no identity', () => {
  for (const other of [
    { show: '' },
    { show: said.show + said.show },
    { show: said.show.replace(/^TeamIdentifier.*$/mu, '') },
    { rule: '' },
  ])
    assert.throws(() => identityFrom({ ...said, ...other }), /unclear/u);
});
