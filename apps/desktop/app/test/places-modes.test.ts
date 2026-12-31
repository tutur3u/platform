import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inMode, PLACE_APPS } from '../src/main/places/apps/list.ts';
import { placesTable } from '../src/main/places/table.ts';
import { isApartApp } from '../src/shared/apps/apart.ts';
import { type Channel, CHANNEL } from '../src/shared/news/entries.ts';
import { type Mode, modeOf, modesIn } from '../src/shared/places/modes.ts';
import { aPlace, TEAM } from './places-help.ts';

const OTHERS = ['stable', 'nightly', 'sandbox', ''] as Channel[];
const PRIVATE = ['canary', 'dev'] as const;
const NAMES = PLACE_APPS.map(({ app }) => app);
const all = (mode: Mode) => Object.fromEntries(NAMES.map((app) => [app, mode]));

test('outside the private versions every app is off, whatever its mode is', () => {
  for (const mode of ['read', 'save'] as const) {
    for (const channel of OTHERS) {
      const modes = modesIn(channel, all(mode));
      for (const app of NAMES) assert.equal(modeOf(app, modes), 'off', channel);
      assert.deepEqual(inMode(PLACE_APPS, modes), [], channel);
    }
    for (const channel of PRIVATE) {
      const modes = modesIn(channel, all(mode));
      for (const app of NAMES) assert.equal(modeOf(app, modes), mode, channel);
      assert.equal(inMode(PLACE_APPS, modes).length, PLACE_APPS.length);
    }
  }
});

/** Which apps open a workspace, and how. An app that comes in changes a line. */
const ON: Record<string, Mode> = {
  contacts: 'read',
  notes: 'read',
  calendar: 'read',
  tasks: 'read',
};

test('these apps open a workspace in Canary and Dev, and none does elsewhere', () => {
  for (const channel of PRIVATE) {
    const modes = modesIn(channel);
    const on = Object.entries(modes).filter(([, mode]) => mode !== 'off');
    assert.deepEqual(Object.fromEntries(on), ON, channel);
    const open = inMode(PLACE_APPS, modes).map(({ app }) => app);
    assert.deepEqual(open.sort(), Object.keys(ON).sort(), channel);
  }
  assert.deepEqual(inMode(PLACE_APPS), inMode(PLACE_APPS, modesIn(CHANNEL)));
  for (const channel of OTHERS)
    assert.deepEqual(inMode(PLACE_APPS, modesIn(channel)), [], channel);
});

test('an app that is off answers no call, and nothing is sent for it', async () => {
  const [app] = PLACE_APPS;
  assert.ok(app);
  const { online, sent } = aPlace(app, {
    another() {},
    answer: () => ({ value: {} }),
  });
  const table = placesTable(
    online,
    inMode(PLACE_APPS, modesIn('stable')),
    () => {
      throw new Error('Nothing may open');
    }
  );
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
  for (const [app, mode] of Object.entries(modesIn('dev')))
    if (mode !== 'off') assert.ok(isApartApp(app), app);
});
