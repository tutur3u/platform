import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inMode, PLACE_APPS } from '../src/main/places/apps/list.ts';
import { placesTable } from '../src/main/places/table.ts';
import { isApartApp } from '../src/shared/apps/apart.ts';
import type { Channel } from '../src/shared/news/entries.ts';
import {
  type Mode,
  modeOf,
  modesIn,
  PLACE_MODES,
} from '../src/shared/places/modes.ts';
import { aPlace, TEAM } from './places-help.ts';

const OTHERS = ['stable', 'nightly', 'canary', 'sandbox', ''] as Channel[];
const NAMES = PLACE_APPS.map(({ app }) => app);
const all = (mode: Mode) => Object.fromEntries(NAMES.map((app) => [app, mode]));

test('outside Dev every app is off, whatever its mode is', () => {
  for (const mode of ['read', 'save'] as const) {
    for (const channel of OTHERS) {
      const modes = modesIn(channel, all(mode));
      for (const app of NAMES) assert.equal(modeOf(app, modes), 'off', channel);
      assert.deepEqual(inMode(PLACE_APPS, modes), [], channel);
    }
    const inDev = modesIn('dev', all(mode));
    for (const app of NAMES) assert.equal(modeOf(app, inDev), mode);
    assert.equal(inMode(PLACE_APPS, inDev).length, PLACE_APPS.length);
  }
});

test('no app opens a workspace yet, in no version', () => {
  assert.deepEqual(inMode(PLACE_APPS), []);
  for (const channel of ['dev', ...OTHERS] as Channel[])
    assert.deepEqual(inMode(PLACE_APPS, modesIn(channel)), [], channel);
});

test('an app that is off answers no call, and nothing is sent for it', async () => {
  const [app] = PLACE_APPS;
  assert.ok(app);
  const { online, sent } = aPlace(app, {
    another() {},
    answer: () => ({ value: {} }),
  });
  const table = placesTable(online, inMode(PLACE_APPS), () => {
    throw new Error('Nothing may open');
  });
  assert.deepEqual(table.names, []);
  assert.deepEqual(table.afterClick, []);
  const page = { isCurrent: () => true } as never;
  for (const name of NAMES)
    for (const [ask, value] of [
      ['here', {}],
      ['places', {}],
      ['website', {}],
      ['list', { place: TEAM, name: 'all', given: {} }],
    ] as const)
      assert.deepEqual(
        await table.run(`at.${name}.${ask}`, value, () => true, page),
        { ok: false, why: 'not-allowed' }
      );
  assert.deepEqual(sent, []);
});

test('only an app with a document of its own opens a workspace', () => {
  for (const [app, mode] of Object.entries(PLACE_MODES))
    if (mode !== 'off') assert.ok(isApartApp(app), app);
});
