import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { SESSION_PARTITION } from '../src/main/config.ts';
import type { AppFacts } from '../src/shared/settings.ts';
import { type FakeContents, seen, signIn } from './fake-electron.ts';
import { startWithPages } from './news-help.ts';

// The planner of this start holds a task, and nobody has ever chosen a place.
test('with an account too, the app opens where the entries are, and Settings hears it', async (t) => {
  let folder = '';
  // Only Electron has this.
  Object.assign(process, { getSystemVersion: () => '26.0' });
  await signIn('anna');
  await startWithPages(t, (at) => {
    folder = at;
    writeFileSync(join(folder, 'started'), '');
  });
  await sleep(200);
  const bar = seen.contents.find(
    ({ preferences }) => preferences.partition === 'app-bar'
  );
  assert.ok(bar);
  /** What the page of Settings gets when it asks. */
  const facts = async () => {
    bar.ipc.emit('bar:open', {}, 'settings');
    await sleep(50);
    const page = seen.contents.findLast(
      ({ destroyed, url }) => !destroyed && url.includes('#/settings')
    );
    assert.ok(page);
    const answer = (await page.ipc.handlers.get('pages:own')?.(
      { senderFrame: page.mainFrame },
      'settings.facts',
      {}
    )) as { ok: boolean; value: AppFacts };
    assert.equal(answer.ok, true);
    return [answer.value.signedIn, answer.value.isHere];
  };
  const choose = async (library: string) => {
    bar.ipc.emit('bar:press', {}, 'library');
    assert.ok(seen.menu);
    seen.menu.choose(library);
    await sleep(10);
    // Home of this Mac says first that nothing in it is half typed.
    for (const page of seen.contents) {
      const number = page.last.get('pages:save')?.[0];
      const asking = { senderFrame: page.mainFrame };
      if (number) page.ipc.emit('pages:saved', asking, number, true);
    }
    await sleep(50);
  };
  const saved = () => readFileSync(join(folder, 'place.json'), 'utf8');
  assert.deepEqual(await facts(), [true, true]);
  assert.equal(saved(), '{"place":"mac"}');
  // Nothing of the website has been loaded for it.
  const isWeb = ({ preferences }: FakeContents) =>
    preferences.partition === SESSION_PARTITION;
  assert.equal(seen.contents.filter(isWeb).length, 0);
  await choose('Online');
  assert.deepEqual(await facts(), [true, false]);
  assert.equal(saved(), '{"place":"account"}');
  await choose('Only on this Mac');
  assert.deepEqual(await facts(), [true, true]);
});
