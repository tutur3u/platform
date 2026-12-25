import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, own, seen, session } from './fake-electron.ts';
import { until } from './lumen-help.ts';
import { startMain } from './main-help.ts';
import { aLumen, aNote, pictureOf } from './takeover-help.ts';
import { temporary } from './this-mac-help.ts';

/**
 * Starts the released app in a way that keeps the data of the person closed,
 * beside a separate Lumen, and then clicks there.
 */
export async function asksNothingOfLumen(
  t: TestContext,
  variables: Record<string, string> = {}
) {
  const folder = temporary(t);
  const lumen = aLumen(folder);
  const before = pictureOf(lumen);
  const { fromPartition } = session;
  session.fromPartition = (name) =>
    name === 'persist:lumen' ? own : fromPartition(name);
  mkdirSync(join(folder, 'lumen-program/lumen'), { recursive: true });
  writeFileSync(join(folder, 'lumen-program/lumen/lumen'), '');
  Object.assign(app, {
    getAppPath: () => join(folder, 'lumen-program/app.asar'),
  });
  // The second button would copy.
  seen.button = 1;
  await startMain(t, variables, 0, folder);
  await sleep(500);
  const isUntouched = () => {
    assert.equal(seen.boxes.length, 0);
    for (const name of ['lumen-later', 'Lumen', 'started'])
      assert.equal(existsSync(join(folder, name)), false, name);
    assert.deepEqual(pictureOf(lumen), before);
  };
  isUntouched();

  const result = aNote(folder, { made: new Date().toISOString() });
  app.emit('activate');
  const pages = () =>
    seen.contents.filter(({ url }) =>
      decodeURIComponent(url).includes('Only samples for now')
    );
  assert.ok(await until(() => pages().length > 0));
  // The click is still open, and says nothing new.
  app.emit('activate');
  await sleep(200);
  assert.equal(pages().length, 1);
  assert.equal(pages()[0]?.destroyed, false);
  isUntouched();
  assert.equal(existsSync(result), false);
}
