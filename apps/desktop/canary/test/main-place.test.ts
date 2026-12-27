import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AppFacts } from '../src/shared/settings.ts';
import { seen, signIn } from './fake-electron.ts';
import { startWithPages } from './news-help.ts';

test('Settings hears which place the sidebar shows, with an account too', async (t) => {
  // Only Electron has this.
  Object.assign(process, { getSystemVersion: () => '26.0' });
  await signIn('anna');
  await startWithPages(t, (folder) =>
    writeFileSync(join(folder, 'started'), '')
  );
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
    await sleep(50);
  };
  assert.deepEqual(await facts(), [true, false]);
  await choose('Only on this Mac');
  assert.deepEqual(await facts(), [true, true]);
});
