// What macOS ties the saved keys of people to. An engine that is signed in
// another way loses access to them, so the next one has to agree with the engine
// of the public version in all of it. `codesign` reads both files itself.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ENGINE } from '../desktop-nightly/contents.mjs';
import { parsePlist } from '../desktop-nightly/app-info.mjs';

/** Read from the engine in the public 1.1.1. */
export const PUBLIC_ENGINE = Object.freeze({
  identifier: 'com.tuturuuu.desktop.lumen',
  team: '8H6TTBD6T8',
  requirement:
    'identifier "com.tuturuuu.desktop.lumen" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = "8H6TTBD6T8"',
  entitlements: { 'com.apple.security.cs.allow-jit': true },
});

function one(text, pattern) {
  const found = [...text.matchAll(pattern)].map(([, value]) => value);
  assert.equal(found.length, 1, 'The signature of the engine is unclear');
  return found[0];
}

/** `show` has what `codesign -d -vvv` writes, `rule` and `grants` the rest. */
export function identityFrom({ show, rule, grants }) {
  return {
    identifier: one(show, /^Identifier=(.+)$/gmu),
    team: one(show, /^TeamIdentifier=(.+)$/gmu),
    requirement: one(rule, /^(?:# )?designated => (.+)$/gmu),
    entitlements: grants,
  };
}

function reader(app) {
  return (...args) => {
    const { status, stdout, stderr } = spawnSync(
      '/usr/bin/codesign',
      ['-d', ...args, join(app, ENGINE)],
      { encoding: 'utf8' }
    );
    assert.equal(status, 0, 'The engine has no readable signature');
    return { stdout, stderr };
  };
}
export const codeHashOf = (app) => codeHashIn(reader(app)('-vvv').stderr);

export function identityOf(app) {
  const read = reader(app);
  const rule = read('-r-');
  return identityFrom({
    show: read('-vvv').stderr,
    rule: `${rule.stdout}\n${rule.stderr}`,
    grants: parsePlist(read('--entitlements', '-', '--xml').stdout),
  });
}

/** The code hash that macOS gives the signed engine. The app starts no other. */
export const codeHashIn = (show) => one(show, /^CDHash=([a-f0-9]{40})$/gmu);

/** What the signer writes into Info.plist, and only once the engine is signed. */
export function assertRecord(info, stage, signed) {
  const record = [info.TuturuuuEngineSHA256, info.TuturuuuEngineCDHash];
  const wanted =
    stage === 'signed'
      ? [signed.sha256, signed.codeHash]
      : [undefined, undefined];
  assert.deepEqual(record, wanted, 'The record of the engine is wrong');
}

/** `older` is null where only the recorded identity can be compared. */
export function assertSameIdentity(next, older = null) {
  const message = 'Saved keys would be lost: the engine is signed differently';
  assert.deepEqual(next, PUBLIC_ENGINE, message);
  if (older) assert.deepEqual(next, older, message);
  return next;
}
