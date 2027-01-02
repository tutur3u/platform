// The apps for other computers are made of what Stable is made of: one commit
// of main for the app, the version that commit states, and Stable's engine.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { RELEASE } from '../desktop-stable/contract.mjs';
import { RELEASE_INPUTS } from '../desktop-stable/make.mjs';
import { assertSource, SOURCE } from '../desktop-stable/release-source.mjs';

export const source = SOURCE;
export const { engine } = RELEASE_INPUTS;

const CONTRACT = 'scripts/desktop-stable/contract.mjs';
const STATED =
  /^export const RELEASE = \{ version: '(\d+\.\d+\.\d+)', build: '(\d+)' \};$/mu;

export function releaseIn(text) {
  const found = STATED.exec(text);
  assert.ok(found, 'The commit of the app states no version');
  return { version: found[1], build: found[2] };
}

/** Stops when the number in hand isn't the one stated by the app's commit. */
export function assertVersion(text, release = RELEASE) {
  assert.deepEqual(
    releaseIn(text),
    { ...release },
    'The app code and the version number come from different commits'
  );
  return release.version;
}

/** Checks the checkout of the app and returns its version. */
export function checkedVersion(checkout, commit) {
  assertSource(checkout, commit);
  const text = execFileSync(
    'git',
    ['-C', checkout, 'show', `${commit}:${CONTRACT}`],
    { encoding: 'utf8' }
  );
  return assertVersion(text);
}
