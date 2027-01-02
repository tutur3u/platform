// The parts of the test with made-up apps, whose files are in a made-up Library.
import assert from 'node:assert/strict';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { GREEN } from '../desktop-canary/signed-use/words.mjs';
import { apart, control } from './apart.mjs';
import { CHANGE_SEEN } from './judge.mjs';
import { CANARY, changesIn, linesOf, STABLE } from './places.mjs';
import { together } from './together.mjs';

/**
 * Both apps without a Mac. `harm(event, world)` hears each start, quit and
 * deletion, such as `canary start 2`. An app has no way to quit but ours.
 */
function aMac(t, harm = () => {}) {
  const library = mkdtempSync(join(tmpdir(), 'beside-'));
  t.after(() => rmSync(library, { recursive: true }));
  const stable = { owner: STABLE, data: 'Stable' };
  const canary = { owner: CANARY, data: 'Canary' };
  const write = (app) =>
    appendFileSync(join(library, app.data, 'form'), 'made up');
  const world = { open: new Set(), steps: [], write, stable, canary };
  const starts = { [STABLE]: 0, [CANARY]: 0 };
  const use = (app) => {
    starts[app.owner] += 1;
    world.open.add(app);
    write(app);
    harm(`${app.owner} start ${starts[app.owner]}`, world);
    return { app, isRunning: () => world.open.has(app) };
  };
  const quit = ({ app }) => {
    world.open.delete(app);
    harm(`${app.owner} quit ${starts[app.owner]}`, world);
  };
  const keptBy = (app) => linesOf(library, app.data);
  const mac = {
    assertKept: (app, before) =>
      assert.deepEqual(changesIn(before, keptBy(app)), [], 'not kept'),
    assertOwn: ({ app }) => harm(`${app.owner} shown`, world),
    compare: (_, before, after) => changesIn(before, after),
    deleteCanary: () => harm('canary deleted', world),
    firstUse: (app) => {
      mkdirSync(join(library, app.data));
      // A time as macOS writes it, which no date can hold.
      const form = join(library, app.data, 'form');
      writeFileSync(form, '');
      const started = use(app);
      utimesSync(form, 1798764800.1234567, 1798764800.1234567);
      return started;
    },
    hasPlaces: (app) => starts[app.owner] > 0,
    keptBy,
    nextUse: use,
    pause: () => {},
    quit,
    quitInFront: quit,
    step: async (name, action) => {
      world.steps.push(name);
      await action();
    },
  };
  return { world, all: { stable, canary, library, mac } };
}
/** Changes the files of `victim` at one event, when `victim` is closed. */
const changing = (victim, when) => (event, world) => {
  if (event === when && !world.open.has(world[victim]))
    world.write(world[victim]);
};

test('a change by either app shows after each start of the other one', async (t) => {
  assert.equal(await apart(aMac(t).all), GREEN);
  for (const [victim, when] of [
    ['stable', 'canary start 1'],
    ['stable', 'canary quit 1'],
    ['canary', 'stable start 2'],
    ['canary', 'stable quit 2'],
    ['stable', 'canary start 2'],
    ['stable', 'canary quit 2'],
  ])
    await assert.rejects(
      apart(aMac(t, changing(victim, when)).all),
      /not kept/u,
      when
    );
});

test('the control sees its one change, and no second one counts', async (t) => {
  assert.equal(await control(aMac(t).all), CHANGE_SEEN);
  await assert.rejects(
    control(aMac(t, changing('stable', 'canary start 1')).all),
    { message: 'The comparison found something else' }
  );
});

test('a change of Stable by Canary shows from the end of Stable on', async (t) => {
  const { world, all } = aMac(t);
  assert.equal(await together(all), GREEN);
  assert.equal(
    world.steps.at(-1),
    'Stable works after the files of Canary are deleted'
  );
  for (const when of ['canary shown', 'canary quit 2', 'canary deleted'])
    await assert.rejects(
      together(aMac(t, changing('stable', when)).all),
      /not kept/u,
      when
    );
});
