import assert from 'node:assert/strict';
import test from 'node:test';
import { versionOf } from '../src/shared/about.ts';
import {
  dayOf,
  isLong,
  longVersion,
  NEXT,
  shownVersion,
} from '../src/shared/version.ts';

test('a build on the way to the next version says so', () => {
  const long = longVersion('261231', 7);
  assert.equal(long, `${NEXT}.261231.0007`);
  assert.ok(isLong(long));
  assert.equal(versionOf(long), long);
  assert.equal(shownVersion({ version: '1.0.1', shown: long }), long);
  assert.equal(dayOf(new Date('2026-12-31T17:00:00Z')), '270101');
  for (const count of [-1, 1.5, 10_000, Number.NaN])
    assert.throws(() => longVersion('261231', count), /Not a build/);
});

test('the name of a Nightly holds its day and its number', () => {
  const shown = (version: string) => shownVersion({ version });
  assert.equal(shown('1.1.26123101'), `${NEXT}.261231.0001`);
  assert.equal(shown('1.1.26123112'), `${NEXT}.261231.0012`);
});

test('every other version stays as it is', () => {
  for (const version of ['', '1.1.0', '1.0.1', '57', '1.1.99', '1.1.26133101'])
    assert.equal(shownVersion({ version }), version);
  // Not a form that a build may say.
  for (const shown of ['1.1.1', '1.1.1.261231.1', 'soon'])
    assert.equal(shownVersion({ version: '1.0.1', shown }), '1.0.1');
});
