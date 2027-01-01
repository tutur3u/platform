import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { Refused } from '../src/main/pages/check.ts';
import { createAppIcon, editionOf } from '../src/main/theme/app-icon.ts';
import { createLookCalls } from '../src/main/theme/calls.ts';
import { LookFile } from '../src/main/theme/look-file.ts';
import type { IconPictures, LookState } from '../src/shared/theme/calls.ts';
import { ICON_IDS } from '../src/shared/theme/icons.ts';

/** Made-up pictures. Each holds the name of its set. */
function icons(root: string, ...sets: string[]) {
  for (const set of sets) {
    mkdirSync(join(root, 'icons', set, 'small'), { recursive: true });
    for (const id of ICON_IDS) {
      writeFileSync(join(root, 'icons', set, `${id}.png`), set);
      writeFileSync(join(root, 'icons', set, 'small', `${id}.png`), set);
    }
  }
}

/** The app starts with what lies in this folder, as `start.ts` does it. */
function opened(root: string, channel = 'Canary') {
  const dock: string[] = [];
  const product = channel ? `Tuturuuu (${channel})` : 'Tuturuuu';
  const icon = createAppIcon({
    product,
    platform: 'darwin',
    dock: {
      setIcon: (path) => {
        if (path === null) return void dock.push('the packed one');
        const [set, name] = path.split('/').slice(-2);
        dock.push(`${set}/${name}`);
      },
    },
    folder: pathToFileURL(`${join(root, 'icons')}/`),
  });
  const file = new LookFile(join(root, 'look.json'), editionOf(product));
  const show = () => icon?.show(file.look.icon, file.look.badge);
  show();
  const call = createLookCalls({
    ...{ file, icon, changed: show },
    files: { open: async () => null, save: async () => false },
    languageNow: () => 'en',
  });
  const state = async () => (await call('state', {})) as LookState;
  return { dock, call, state };
}

function folder(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'look-restart-'));
  t.after(() => rmSync(root, { recursive: true }));
  return root;
}

test('theme, icon and badge are the same after a restart', async (t) => {
  const root = folder(t);
  icons(root, 'canary', 'plain');
  const first = opened(root);
  assert.deepEqual(first.dock, []);
  await first.call('badge', { badge: true });
  assert.equal(first.dock.at(-1), 'canary/neon.png');
  await first.call('cursor', { cursor: 'default' });
  await first.call('mode', { mode: 'dark' });
  await first.call('theme', { theme: 'matcha' });
  await first.call('badge', { badge: false });
  assert.equal(first.dock.at(-1), 'the packed one');

  const second = opened(root);
  assert.deepEqual(second.dock, []);
  assert.equal((await second.state()).cursor, 'default');
  assert.deepEqual(await second.state(), await first.state());
  await second.call('icon', { icon: 'tet' });
  assert.equal(second.dock.at(-1), 'plain/tet.png');

  const third = opened(root);
  assert.deepEqual(third.dock, ['plain/tet.png']);
  const { mode, theme, icon, badge } = await third.state();
  assert.deepEqual(
    [mode, theme, icon, badge],
    ['dark', 'matcha', 'tet', false]
  );
  await third.call('badge', { badge: true });
  assert.deepEqual(opened(root).dock, ['canary/tet.png']);
});

test('an older icon choice stays without adding a badge', async (t) => {
  const root = folder(t);
  icons(root, 'canary', 'plain');
  const older = { mode: 'dark', theme: 'matcha', textSize: '120', own: [] };
  writeFileSync(
    join(root, 'look.json'),
    JSON.stringify({ ...older, icon: 'tet' })
  );
  const { dock, state } = opened(root);
  assert.deepEqual(dock, ['plain/tet.png']);
  assert.deepEqual(await state(), {
    ...older,
    ...{ icon: 'tet', packedIcon: 'neon', badge: false, appRows: 2 },
    ...{ cursor: 'pointer', edit: null, calm: null, broughtOver: false },
    ...{ language: null, languageNow: 'en' },
  });
});

test('the choices of icons are with or without the badge', async (t) => {
  const root = folder(t);
  icons(root, 'nightly', 'canary', 'dev', 'standard', 'plain');
  const { call } = opened(root);
  for (const [badge, set] of [
    [true, 'canary'],
    [false, 'plain'],
  ] as const) {
    const pictures = (await call('icons', { badge })) as IconPictures;
    assert.equal(pictures.length, ICON_IDS.length);
    for (const { picture } of pictures) {
      const [, data = ''] = picture.split(',');
      assert.equal(Buffer.from(data, 'base64').toString(), set);
    }
  }
});

test('each app leaves the Dock alone until somebody chooses another icon', async (t) => {
  for (const [channel, set, packed] of [
    ['', 'standard', 'light'],
    ['Nightly', 'nightly', 'night-sky'],
    ['Canary', 'canary', 'neon'],
    ['Dev', 'plain', 'blueprint'],
    ['Dev Peer', 'plain', 'blueprint'],
    ['Sandbox Preview', 'plain', 'sandbox'],
  ] as const) {
    const root = folder(t);
    icons(root, set, 'plain');
    const { dock, call, state } = opened(root, channel);
    const first = await state();
    assert.deepEqual([first.icon, first.packedIcon], [packed, packed]);
    assert.notEqual(first.badge, true);
    assert.deepEqual(dock, [], channel);
    await call('icon', { icon: 'tet' });
    await call('icon', { icon: packed });
    assert.deepEqual(dock, ['plain/tet.png', 'the packed one'], channel);
    // It was chosen now, and is still no picture of its own.
    assert.deepEqual(opened(root, channel).dock, []);
  }
});

test('what an app only came with is no choice', async (t) => {
  const saved = async (channel: string, set: string, look: object) => {
    const root = folder(t);
    icons(root, set, 'plain');
    writeFileSync(join(root, 'look.json'), JSON.stringify(look));
    const { dock, state } = opened(root, channel);
    const { icon, badge } = await state();
    return [icon, badge, ...dock];
  };
  const came = { icon: 'night-sky', badge: true };
  assert.deepEqual(await saved('Nightly', 'nightly', came), [
    ...['night-sky', false],
  ]);
  assert.deepEqual(await saved('Dev', 'plain', came), ['blueprint', null]);
  // Stable once came with the icon of Nightly.
  const old = { icon: 'night-sky' };
  assert.deepEqual((await saved('', 'standard', old))[0], 'light');
  assert.deepEqual(
    (await saved('', 'standard', { ...old, iconChosen: true }))[0],
    'night-sky'
  );
  // Somebody chose these.
  assert.deepEqual(
    await saved('Nightly', 'nightly', { ...came, badgeChosen: true }),
    ['night-sky', true, 'nightly/night-sky.png']
  );
  assert.deepEqual(await saved('Dev', 'plain', { ...came, iconChosen: true }), [
    'night-sky',
    null,
    'plain/night-sky.png',
  ]);
  const sandbox = (look: object) => saved('Sandbox Preview', 'plain', look);
  assert.deepEqual(await sandbox({ icon: 'night-sky' }), ['sandbox', null]);
  assert.deepEqual(await sandbox({ ...came, iconChosen: true }), [
    ...['night-sky', null, 'plain/night-sky.png'],
  ]);
  assert.deepEqual(await saved('Canary', 'canary', came), ['neon', false]);
  assert.deepEqual(await saved('Canary', 'canary', { ...came, icon: 'tet' }), [
    ...['tet', false, 'plain/tet.png'],
  ]);
  // Either somebody chose this, or only hid the sign. The file cannot say.
  assert.deepEqual(await saved('Canary', 'canary', { ...came, badge: false }), [
    'night-sky',
    false,
    'plain/night-sky.png',
  ]);
  const chosen = { iconChosen: true, badgeChosen: true };
  assert.deepEqual(await saved('Canary', 'canary', { ...came, ...chosen }), [
    ...['night-sky', true, 'canary/night-sky.png'],
  ]);
});

test('an icon that stays does not change with the badge', async (t) => {
  const root = folder(t);
  icons(root, 'canary', 'plain');
  const kept = JSON.stringify({ icon: 'night-sky', badge: false });
  writeFileSync(join(root, 'look.json'), kept);
  await opened(root).call('badge', { badge: true });
  const { dock, state } = opened(root);
  const { icon, badge } = await state();
  assert.deepEqual([icon, badge], ['night-sky', true]);
  assert.deepEqual(dock, ['canary/night-sky.png']);
});

test('without icons that have no badge, there is no switch', async (t) => {
  const root = folder(t);
  icons(root, 'canary');
  const { dock, call, state } = opened(root);
  assert.equal((await state()).badge, null);
  await assert.rejects(call('badge', { badge: false }), Refused);
  assert.deepEqual(dock, []);
  // A no from a version that had them counts again once they are there.
  const kept = JSON.stringify({ icon: 'tet', badge: false });
  writeFileSync(join(root, 'look.json'), kept);
  assert.deepEqual(opened(root).dock, ['canary/tet.png']);
  assert.equal(readFileSync(join(root, 'look.json'), 'utf8'), kept);
  icons(root, 'plain');
  assert.deepEqual(opened(root).dock, ['plain/tet.png']);
});

test('the app comes with every icon without a badge, in both sizes', () => {
  const all = new URL('../assets/app-icons/', import.meta.url);
  const read = (path: string) => readFileSync(new URL(path, all));
  for (const [folder, size] of [
    ['', 512],
    ['small/', 160],
  ] as const)
    for (const id of ICON_IDS) {
      const picture = read(`plain/${folder}${id}.png`);
      const sides = [picture.readUInt32BE(16), picture.readUInt32BE(20)];
      assert.deepEqual(sides, [size, size], `${folder}${id}`);
      for (const channel of ['canary', 'nightly'])
        assert.ok(
          !picture.equals(read(`${channel}/${folder}${id}.png`)),
          `${folder}${id} has the badge of ${channel}`
        );
    }
});

test('the rows of apps in the sidebar stay after a restart', async (t) => {
  const root = folder(t);
  icons(root, 'canary');
  const first = opened(root);
  assert.equal((await first.state()).appRows, 2);
  for (const appRows of [1, 3, 'all', 2] as const) {
    await first.call('appRows', { appRows });
    assert.equal((await opened(root).state()).appRows, appRows);
  }
  // A number that no version offers is as good as none.
  writeFileSync(join(root, 'look.json'), JSON.stringify({ appRows: 9 }));
  assert.equal((await opened(root).state()).appRows, 2);
});

/** An app with a packed icon that macOS draws when the test says so. */
function drawing(t: test.TestContext) {
  const root = folder(t);
  icons(root, 'plain');
  const dock: unknown[] = [];
  const waiting: PromiseWithResolvers<{ drawn: true } | null>[] = [];
  const icon = createAppIcon<{ drawn: true }>({
    product: 'Tuturuuu (Dev)',
    platform: 'darwin',
    dock: {
      setIcon: (picture) =>
        void dock.push(
          typeof picture === 'string' ? picture.split('/').at(-1) : picture
        ),
    },
    drawn: () => {
      const next = Promise.withResolvers<{ drawn: true } | null>();
      waiting.push(next);
      return next.promise;
    },
    folder: pathToFileURL(`${join(root, 'icons')}/`),
  });
  assert.ok(icon);
  const settled = () => new Promise((done) => setImmediate(done));
  return { icon, dock, waiting, settled };
}
const DRAWN = { drawn: true } as const;

test('the Dock gets the packed icon of this build at the start', async (t) => {
  const { icon, dock, waiting, settled } = drawing(t);
  icon.show(icon.packed, false);
  assert.deepEqual(dock, []);
  waiting[0]?.resolve(DRAWN);
  await settled();
  assert.deepEqual(dock, [DRAWN]);
  // A change of the theme shows the same icon again and asks for nothing.
  icon.show(icon.packed, false);
  await settled();
  assert.deepEqual([dock.length, waiting.length], [1, 1]);

  icon.show('tet', false);
  icon.show(icon.packed, false);
  assert.deepEqual(dock, [DRAWN, 'tet.png', null]);
  waiting[1]?.resolve(DRAWN);
  await settled();
  assert.deepEqual(dock, [DRAWN, 'tet.png', null, DRAWN]);
});

test('a chosen icon is not covered by a late packed one', async (t) => {
  const { icon, dock, waiting, settled } = drawing(t);
  icon.show(icon.packed, false);
  icon.show('tet', false);
  waiting[0]?.resolve(DRAWN);
  await settled();
  assert.deepEqual(dock, ['tet.png']);

  const next = drawing(t);
  next.icon.show('tet', false);
  await next.settled();
  assert.deepEqual([next.dock, next.waiting.length], [['tet.png'], 0]);
});

test('without a drawn icon the Dock keeps the packed one', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const { icon, dock, waiting, settled } = drawing(t);
  icon.show(icon.packed, false);
  waiting[0]?.reject(new Error('macOS did not draw it'));
  await settled();
  assert.deepEqual([dock, warn.mock.callCount()], [[], 1]);
  icon.show('tet', false);
  icon.show(icon.packed, false);
  waiting[1]?.resolve(null);
  await settled();
  assert.deepEqual(dock, ['tet.png', null]);
});
