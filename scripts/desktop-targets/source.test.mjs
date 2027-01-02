import assert from 'node:assert/strict';
import test from 'node:test';
import { RELEASE } from '../desktop-stable/contract.mjs';
import { assertVersion, releaseIn } from './source.mjs';

const line = (version, build) =>
  `export const RELEASE = { version: '${version}', build: '${build}' };\n`;

test('the version of the app commit has to be the version in hand', () => {
  const text = line(RELEASE.version, RELEASE.build);
  assert.equal(assertVersion(text), RELEASE.version);
  for (const other of [
    line('0.0.1', RELEASE.build),
    line(RELEASE.version, '1'),
  ])
    assert.throws(() => assertVersion(other), /different commits/u);
});

test('a commit that states no version is refused', () => {
  assert.throws(() => releaseIn('export const RELEASE = {};\n'), /states no/u);
});
