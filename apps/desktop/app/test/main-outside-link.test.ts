import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Menu, seen, shell } from './fake-electron.ts';
import { startWithPages } from './news-help.ts';

type Item = { label?: string; submenu?: Item[]; click?: () => void };

test('a link of a page of the app', async (t) => {
  let menu: Item[] = [];
  Object.assign(Menu, {
    buildFromTemplate(template: Item[]) {
      menu = template;
      return {};
    },
  });
  const opened: string[] = [];
  t.mock.method(shell, 'openExternal', async (url: string) => {
    opened.push(url);
  });
  await startWithPages(t, (folder) =>
    writeFileSync(join(folder, 'started'), '')
  );
  const items = (list = menu): Item[] =>
    list.flatMap((item) => [item, ...items(item.submenu ?? [])]);
  items()
    .find(({ label }) => label === 'Apps')
    ?.click?.();
  await sleep(50);
  const page = seen.contents.find(
    ({ destroyed, url }) => !destroyed && url.startsWith('tuturuuu-pages://')
  );
  assert.ok(page);
  const open = page.newWindow as (to: { url: string }) => { action: string };
  /** What the person was asked, and what opened then. */
  const follow = async (url: string, { answer = 1, isPressed = true } = {}) => {
    seen.boxes.length = 0;
    opened.length = 0;
    seen.button = answer;
    if (isPressed) page.emit('before-mouse-event', {}, { type: 'mouseDown' });
    assert.deepEqual(open({ url }), { action: 'deny' });
    await sleep(20);
    return { asked: seen.boxes.map(({ detail }) => detail), opened };
  };
  // Such an address can stand in a file that an answer quotes.
  const long = `https://files.example.com/${'a/'.repeat(300)}?from=file#end`;

  await t.test(
    'it asks with the whole address, and then opens it',
    async () => {
      const asked = [long];
      assert.deepEqual(await follow(long, { answer: 0 }), {
        asked,
        opened: [long],
      });
    }
  );
  await t.test('"stay" opens nothing', async () => {
    assert.deepEqual(await follow(long), { asked: [long], opened: [] });
  });
  await t.test('http and other kinds never ask and never open', async () => {
    for (const url of [
      'http://files.example.com/',
      'file:///etc/hosts',
      'mailto:somebody@example.com',
      'https://me:secret@example.com/',
    ])
      assert.deepEqual(
        await follow(url, { answer: 0 }),
        { asked: [], opened: [] },
        url
      );
  });
  await t.test('without a press nothing asks and nothing opens', async () => {
    // A press counts for a second, and none of the links above used it up.
    await sleep(1_100);
    assert.deepEqual(await follow(long, { answer: 0, isPressed: false }), {
      asked: [],
      opened: [],
    });
  });
});
