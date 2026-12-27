import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Menu, powerMonitor, seen } from './fake-electron.ts';
import { startWithPages } from './news-help.ts';

type Item = { label?: string; submenu?: Item[]; click?: () => void };

test('at the lock a page of the app is told to clear itself, and to ask again only after unlocking', async (t) => {
  let menu: Item[] = [];
  Object.assign(Menu, {
    buildFromTemplate(template: Item[]) {
      menu = template;
      return {};
    },
  });
  const items = (list = menu): Item[] =>
    list.flatMap((item) => [item, ...items(item.submenu ?? [])]);
  const click = (label: string) =>
    items()
      .find((item) => item.label === label)
      ?.click?.();
  await startWithPages(t, (folder) =>
    writeFileSync(
      join(folder, 'app-lock.json'),
      '{"on":true,"after":5,"offered":true}'
    )
  );
  seen.proofs.at(-1)?.(true);
  await sleep(200);
  click('Apps');
  await sleep(50);
  const page = seen.contents.find(
    ({ destroyed, url }) =>
      !destroyed &&
      url.startsWith('tuturuuu-pages://') &&
      !url.includes('#/settings')
  );
  assert.ok(page);
  page.told.length = 0;
  powerMonitor.emit('lock-screen');
  assert.equal(page.told.join(), 'pages:clear');
  // It isn't told to ask again before somebody has unlocked the app.
  powerMonitor.emit('unlock-screen');
  seen.proofs.at(-1)?.(false);
  await sleep(20);
  assert.equal(page.told.filter((one) => one !== 'pages:clear').length, 0);
  click('Unlock…');
  seen.proofs.at(-1)?.(true);
  await sleep(20);
  assert.ok(page.told.includes('pages:change'));
});
