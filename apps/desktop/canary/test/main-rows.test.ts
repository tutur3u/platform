import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AppId } from '../src/shared/apps/list.ts';
import { savedPins } from '../src/shared/apps/pins.ts';
import { seen, signIn } from './fake-electron.ts';
import { startWithPages } from './news-help.ts';

test('the sidebar starts with the saved rows of apps, and follows Settings', async (t) => {
  const many: AppId[] = [
    ...(['tasks', 'calendar', 'mail', 'drive'] as const),
    ...(['meet', 'docs', 'contacts', 'finance', 'forms'] as const),
  ];
  let look = '';
  await signIn('anna');
  await startWithPages(t, (folder) => {
    look = join(folder, 'look.json');
    writeFileSync(join(folder, 'started'), '');
    writeFileSync(look, JSON.stringify({ appRows: 3 }));
    writeFileSync(join(folder, 'bar.json'), savedPins({ out: [], in: many }));
  });
  await sleep(200);
  const bar = seen.contents.find(
    ({ preferences }) => preferences.partition === 'app-bar'
  );
  assert.ok(bar);
  const shown = () =>
    [
      ...decodeURIComponent(bar.url).matchAll(/data-app="(\w+)" class="in"/g),
    ].map(([, app]) => app);
  // Home and "Apps" take two of the nine places.
  assert.deepEqual(shown(), many.slice(0, 7));

  // Somebody chooses one row on the page of Settings.
  bar.ipc.emit('bar:open', {}, 'settings');
  await sleep(50);
  const page = seen.contents.findLast(
    ({ destroyed, url }) => !destroyed && url.includes('#/settings')
  );
  assert.ok(page);
  const answer = await page.ipc.handlers.get('pages:own')?.(
    { senderFrame: page.mainFrame },
    'look.appRows',
    { appRows: 1 }
  );
  assert.equal((answer as { ok: boolean }).ok, true);
  await sleep(50);
  assert.deepEqual(shown(), many.slice(0, 1));
  assert.equal(JSON.parse(readFileSync(look, 'utf8')).appRows, 1);
});
