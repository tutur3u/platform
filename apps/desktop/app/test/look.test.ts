import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAppIcon, editionOf } from '../src/main/theme/app-icon.ts';
import { createLookCalls, type LookFiles } from '../src/main/theme/calls.ts';
import { LookFile } from '../src/main/theme/look-file.ts';
import { Refused } from '../src/main/pages/check.ts';
import type { LookState } from '../src/shared/theme/calls.ts';
import {
  contrast,
  derive,
  movedMain,
  PAIRS,
} from '../src/shared/theme/derive.ts';
import { ICON_IDS, type IconId } from '../src/shared/theme/icons.ts';
import {
  FILE_BYTES,
  firstLook,
  type OwnId,
  type Recipe,
  readLook,
  readRecipe,
  readThemeFile,
  themeFile,
} from '../src/shared/theme/look.ts';
import {
  COLOUR_NAMES,
  type Colours,
  drawnReady,
  READY_IDS,
} from '../src/shared/theme/ready.ts';
import { sideGrounds, tokensOf } from '../src/shared/theme/tokens.ts';

const FRUIT: Recipe = {
  name: 'Dragon fruit',
  main: '#d6246e',
  background: '#d9f2b8',
  corners: 'round',
  font: 'nunito',
};
const ID: OwnId = 'own-01234567-89ab-cdef-0123-456789abcdef';

function reads(colours: Colours, where: string) {
  for (const name of COLOUR_NAMES)
    assert.match(colours[name], /^#[0-9a-f]{6}$/, `${where} ${name}`);
  for (const [word, grounds, least] of PAIRS)
    for (const ground of grounds) {
      const ratio = contrast(colours[word], colours[ground]);
      assert.ok(ratio >= least, `${where}: ${word} on ${ground} is ${ratio}`);
    }
}

test('every ready theme can be read, also on its coloured side', () => {
  assert.equal(READY_IDS.length, 20);
  let sides = 0;
  for (const id of READY_IDS)
    for (const dark of [false, true]) {
      const { colours, side } = drawnReady(id, dark);
      reads(colours, `${id} ${dark}`);
      if (!side) continue;
      sides += 1;
      for (const ground of sideGrounds(side))
        for (const word of [side.ink, side.muted])
          assert.ok(contrast(word, ground) >= 4.5, `${id} ${word} ${ground}`);
    }
  assert.equal(sides, 6);
});

test('whatever a person chooses, the result can be read', () => {
  const steps = ['00', '33', '66', '99', 'cc', 'ff'];
  const mains = steps.flatMap((r) =>
    steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`))
  );
  const backgrounds = [
    null,
    '#ffd9cf',
    '#d9f2b8',
    '#0000ff',
    '#ffff00',
    '#000000',
  ];
  for (const main of mains)
    for (const background of backgrounds)
      for (const dark of [false, true])
        reads(
          derive({ main, background }, dark),
          `${main} ${background} ${dark}`
        );
  // The check itself can fail.
  const pale = { ...derive(FRUIT, false), ink: '#eeeeee' };
  assert.throws(() => reads(pale, 'pale'));
});

test('a colour that had to move says which way', () => {
  assert.equal(movedMain({ main: '#ff9bbb', background: null }), 'darker');
  assert.equal(movedMain({ main: '#6236b0', background: null }), null);
  assert.equal(movedMain({ main: '#26212b', background: null }), null);
});

test('a page gets names of the design with plain values only', () => {
  const values = READY_IDS.flatMap((id) =>
    [false, true].flatMap((dark) =>
      Object.entries(tokensOf(drawnReady(id, dark)))
    )
  );
  for (const [name, value] of values) {
    assert.match(name, /^--[a-z\d-]+$/);
    assert.match(value, /^[\w#(),.' -]+$/);
    assert.doesNotMatch(value, /url|var|import/);
  }
});

test('a theme goes into a file and comes back the same', () => {
  assert.deepEqual(readThemeFile(themeFile(FRUIT)), FRUIT);
  assert.ok(Buffer.byteLength(themeFile(FRUIT)) < FILE_BYTES);
  const capitals = themeFile(FRUIT).replace('#d6246e', '#D6246E');
  assert.deepEqual(readThemeFile(capitals), FRUIT);
});

test('a file with anything else in it is no theme', () => {
  const file = JSON.parse(themeFile(FRUIT));
  const bad: unknown[] = [
    null,
    [],
    'theme',
    { ...file, kind: 'other' },
    { ...file, version: 2 },
    { ...file, css: 'body{}' },
    { ...file, main: 'red' },
    { ...file, main: 'url(https://example.com)' },
    { ...file, main: '#d6246e;}' },
    { ...file, main: null },
    { ...file, background: 'https://example.com/a.png' },
    { ...file, corners: '40px' },
    { ...file, corners: 'constructor' },
    { ...file, font: 'Comic Sans' },
    { ...file, font: ['nunito'] },
    { ...file, name: '' },
    { ...file, name: ' \u200b\u202e ' },
    { ...file, name: 7 },
  ];
  for (const value of bad)
    assert.equal(
      readThemeFile(JSON.stringify(value)),
      null,
      JSON.stringify(value)
    );
  assert.equal(readThemeFile('{"kind":'), null);
  const { font: _, ...missing } = file;
  assert.equal(readThemeFile(JSON.stringify(missing)), null);
  // The name is shown as text, on one line, and not too long.
  const named = readRecipe({ ...FRUIT, name: ` <b>\n${'ă'.repeat(60)}\u202e` });
  assert.equal(named?.name, `<b> ${'ă'.repeat(36)}`);
});

test('a strange file on this Mac falls back bit by bit', () => {
  assert.equal(readLook({ cursor: 'wait' }).cursor, 'pointer');
  assert.deepEqual(readLook(null), firstLook());
  assert.deepEqual(
    readLook({ mode: 'purple', theme: '__proto__' }),
    firstLook()
  );
  const own = [{ id: ID, ...FRUIT }, { id: ID, ...FRUIT }, { id: 'own-1' }, 7];
  assert.deepEqual(readLook({ mode: 'dark', theme: ID, own }), {
    mode: 'dark',
    theme: ID,
    textSize: null,
    own: [{ id: ID, ...FRUIT }],
    edit: null,
    cursor: 'pointer',
    calm: null,
    language: null,
  });
  // The chosen theme is gone.
  assert.equal(readLook({ theme: ID, own: [] }).theme, 'sorbet');
});

function start(t: test.TestContext, files: Partial<LookFiles> = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'look-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const path = join(folder, 'look.json');
  const shown: IconId[] = [];
  let changes = 0;
  const file = new LookFile(path);
  const call = createLookCalls({
    file,
    icon: {
      packed: 'night-sky',
      canHideBadge: true,
      show: (icon) => shown.push(icon),
      pictures: () => [],
    },
    files: { open: async () => null, save: async () => false, ...files },
    languageNow: () => 'en',
    changed: () => {
      changes += 1;
    },
  });
  const state = async () => (await call('state', {})) as LookState;
  return { path, call, state, changes: () => changes };
}

test('the look is remembered on this Mac', async (t) => {
  const { path, call, state, changes } = start(t);
  assert.deepEqual(await state(), {
    ...firstLook(),
    icon: 'night-sky',
    packedIcon: 'night-sky',
    badge: false,
    appRows: 2,
    broughtOver: false,
    languageNow: 'en',
  });
  await call('mode', { mode: 'dark' });
  await call('theme', { theme: 'night-sky' });
  await call('theme', { theme: 'night-sky' });
  await call('textSize', { textSize: '120' });
  await call('icon', { icon: 'tet' });
  await call('badge', { badge: true });
  await call('appRows', { appRows: 'all' });
  assert.equal(changes(), 6);
  const { languageNow: _, packedIcon: __, ...kept } = await state();
  assert.deepEqual(new LookFile(path).look, {
    ...kept,
    ...{ iconChosen: true, badgeChosen: true },
  });
  assert.equal(kept.badge, true);
  writeFileSync(path, '{"mode":"da');
  assert.equal(new LookFile(path).look.mode, 'system');
  // Writing into a file keeps the mode that it was made with.
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test('own themes are saved, changed, removed and brought back', async (t) => {
  const { path, call, state } = start(t);
  const id = await call('save', { id: null, recipe: FRUIT });
  await call('theme', { theme: id });
  await call('save', { id, recipe: { ...FRUIT, name: 'Pitaya' } });
  assert.deepEqual((await state()).own, [{ id, ...FRUIT, name: 'Pitaya' }]);
  await call('remove', { id });
  // The chosen one is gone, so the usual one is back.
  assert.deepEqual(
    [(await state()).own, (await state()).theme],
    [[], 'sorbet']
  );
  await assert.rejects(call('theme', { theme: id }), Refused);
  await call('save', { id, recipe: FRUIT });
  assert.equal((await state()).own[0]?.id, id);
  for (let at = 1; at < 20; at += 1)
    await call('save', { id: null, recipe: FRUIT });
  await assert.rejects(call('save', { id: null, recipe: FRUIT }), Refused);
  assert.equal(new LookFile(path).look.own.length, 20);
});

test('a chosen file is read, and a page never learns where it is', async (t) => {
  const answers: Awaited<ReturnType<LookFiles['open']>>[] = [
    null,
    'no-theme',
    '<svg onload=alert(1)>',
    themeFile(FRUIT),
  ];
  const { call, state } = start(t, {
    open: async () => answers.shift() ?? null,
  });
  assert.equal(await call('import', {}), null);
  assert.equal(await call('import', {}), false);
  assert.equal(await call('import', {}), false);
  assert.deepEqual(await call('import', {}), FRUIT);
  // Nothing is kept before the person saves it.
  assert.deepEqual((await state()).own, []);
});

test('one window of the system at a time', async (t) => {
  let close = (_text: null) => {};
  const written: string[] = [];
  const { call } = start(t, {
    open: () =>
      new Promise((resolve) => {
        close = resolve;
      }),
    save: async (name, text) => written.push(name, text) > 0,
  });
  const id = await call('save', { id: null, recipe: FRUIT });
  const first = call('import', {});
  await assert.rejects(call('import', {}), Refused);
  await assert.rejects(call('export', { id }), Refused);
  close(null);
  assert.equal(await first, null);
  assert.equal(await call('export', { id }), true);
  assert.deepEqual(written, ['Dragon fruit', themeFile(FRUIT)]);
});

test('anything a page should not send is refused, and changes nothing', async (t) => {
  const { call, state, changes } = start(t);
  const before = await state();
  const bad: [unknown, unknown][] = [
    ['quit', {}],
    ['__proto__', {}],
    [['mode'], { mode: 'dark' }],
    ['state', { more: 1 }],
    ['state', null],
    ['mode', { mode: 'purple' }],
    ['mode', {}],
    ['theme', { theme: 'constructor' }],
    ['theme', { theme: ID }],
    ['theme', { theme: 'own-../../x' }],
    ['textSize', { textSize: 120 }],
    ['icon', { icon: '../../../etc/passwd' }],
    ['icon', { icon: 'tet', path: '/tmp/a.png' }],
    ['icons', {}],
    ['badge', {}],
    ['appRows', {}],
    ['appRows', { appRows: 0 }],
    ['appRows', { appRows: 4 }],
    ['appRows', { appRows: '2' }],
    ['appRows', { appRows: 2, icon: 'tet' }],
    ['badge', { badge: 'no' }],
    ['badge', { badge: false, icon: 'tet' }],
    ['save', { id: 'own-1', recipe: FRUIT }],
    ['save', { id: null, recipe: { ...FRUIT, css: 'x' } }],
    ['save', { id: null, recipe: { ...FRUIT, main: '#fff' } }],
    ['save', { recipe: FRUIT }],
    ['remove', { id: 'sorbet' }],
    ['export', { id: ID }],
    ['export', { id: ID, path: '/tmp/x' }],
    ['import', { path: '/etc/passwd' }],
  ];
  for (const [name, value] of bad)
    await assert.rejects(
      call(name, value),
      Refused,
      JSON.stringify([name, value])
    );
  assert.equal(changes(), 0);
  assert.deepEqual(await state(), before);
});

test('a page cannot make the app write without end', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  const { call } = start(t);
  const many = async () => {
    let taken = 0;
    for (let at = 0; at < 100; at += 1)
      await call('mode', { mode: at % 2 ? 'dark' : 'light' }).then(
        () => (taken += 1),
        () => {}
      );
    return taken;
  };
  assert.equal(await many(), 40);
  t.mock.timers.tick(1_000);
  assert.equal(await many(), 40);
});

test('each version shows icons with its own sign, or none at all', () => {
  assert.equal(editionOf('Tuturuuu (Nightly)'), 'nightly');
  assert.equal(editionOf('Tuturuuu (Canary)'), 'canary');
  assert.equal(editionOf('Tuturuuu (Sandbox Preview)'), 'sandbox');
  assert.equal(editionOf('Tuturuuu (Dev)'), 'plain');
  assert.equal(editionOf('Tuturuuu (Dev Peer)'), 'plain');
  assert.equal(editionOf('Tuturuuu'), 'standard');
  const set: (string | null)[] = [];
  const dock = { setIcon: (path: string | null) => void set.push(path) };
  const make = (product: string, platform: NodeJS.Platform = 'darwin') =>
    createAppIcon({ product, platform, dock });
  for (const product of ['Nightly', 'Canary']) {
    const icon = make(`Tuturuuu (${product})`);
    assert.ok(icon);
    assert.equal(icon.canHideBadge, true);
    set.length = 0;
    icon.show('night-sky', true);
    assert.match(set.join(), /\/night-sky\.png$/);
    icon.show('night-sky', true);
    assert.equal(set.length, 1);
    for (const id of ICON_IDS) icon.show(id, true);
    // The first one, then every one in turn, and back again.
    icon.show('night-sky', true);
    assert.equal(set.length, ICON_IDS.length + 2);
    for (const path of set) {
      assert.ok(path);
      assert.ok(path.includes(`/app-icons/${product.toLowerCase()}/`), path);
      const png = readFileSync(path);
      assert.equal(png.toString('latin1', 1, 4), 'PNG');
      assert.deepEqual(
        [png.readUInt32BE(16), png.readUInt32BE(20)],
        [512, 512]
      );
    }
    const pictures = icon.pictures(true);
    assert.deepEqual(
      pictures.map(({ id }) => id),
      [...ICON_IDS]
    );
    for (const { picture } of pictures)
      assert.match(picture, /^data:image\/png;base64,[A-Za-z\d+/]+=*$/);
  }
  // Dev has the plain ones, so there is no sign that somebody could hide.
  assert.equal(make('Tuturuuu (Dev)')?.canHideBadge, false);
  // This version has no pictures here, and Windows has no Dock.
  assert.equal(make('Tuturuuu'), null);
  assert.equal(make('Tuturuuu (Nightly)', 'win32'), null);
});

test('without pictures nobody can choose an icon', async (t) => {
  const { path } = start(t);
  const call = createLookCalls({
    file: new LookFile(path),
    icon: null,
    files: { open: async () => null, save: async () => false },
    languageNow: () => 'en',
    changed() {},
  });
  const { icon, badge } = (await call('state', {})) as LookState;
  assert.deepEqual([icon, badge], [null, null]);
  await assert.rejects(call('icon', { icon: 'tet' }), Refused);
  await assert.rejects(call('badge', { badge: false }), Refused);
});
