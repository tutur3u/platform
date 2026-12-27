import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createLookCalls } from '../src/main/theme/calls.ts';
import { LookFile } from '../src/main/theme/look-file.ts';
import { fromLumen } from '../src/shared/theme/from-lumen.ts';
import {
  drawnFor,
  MOST_KEPT,
  MOST_OWN,
  type Recipe,
  readEdit,
  readLook,
  readRecipe,
} from '../src/shared/theme/look.ts';
import { drawnReady } from '../src/shared/theme/ready.ts';

/** The app's own look, which it had set there itself. */
const LOOK = {
  'lumen.design': 'sorbet',
  'lumen.sorbetPreset': 'sorbet',
  'lumen.look': 'soft',
  'lumen.theme': 'system',
};

const number = (at: number) =>
  `01234567-89ab-4def-8123-${String(at).padStart(12, '0')}`;
const saved = (at: number, name = `Look ${at}`, palette = 'mango') => ({
  id: `saved-${number(at)}`,
  ...{ name, palette, theme: 'dark', textSize: '120' },
  design: ['mono', 'growth'].includes(palette) ? 'classic' : 'sorbet',
});
const lumen = (looks: unknown[], more: Record<string, unknown> = {}) => ({
  'lumen.themeProfiles': JSON.stringify(looks),
  ...more,
});
const names = (own: readonly { name: string }[]) => own.map(({ name }) => name);
const FRUIT: Recipe = {
  ...{ name: 'Dragon fruit', main: '#d6246e', background: '#d9f2b8' },
  ...{ corners: 'round', font: 'nunito' },
};

function aFile(t: test.TestContext, content?: unknown) {
  const folder = mkdtempSync(join(tmpdir(), 'look-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const path = join(folder, 'look.json');
  if (content) writeFileSync(path, JSON.stringify(content));
  return { path, file: new LookFile(path) };
}

test('every saved look of Lumen comes over with its name and colours', () => {
  const rows = [saved(1, 'Evening', 'mono'), saved(2, 'Buổi sáng'), 7, null];
  const { own } = fromLumen(lumen(rows), 'Mine');
  assert.deepEqual(names(own), ['Evening', 'Buổi sáng']);
  assert.equal(own[1]?.id, `own-${number(2)}`);
  assert.equal(own[1]?.main, drawnReady('mango', false).colours.accent);
  assert.equal(own[0]?.font, 'inter');
  for (const { id: _, ...recipe } of own) assert.ok(readRecipe(recipe));
});

test('what is no look of Lumen is left out', () => {
  const bad = [
    { ...saved(1), palette: 'mono' },
    { ...saved(1), design: 'other' },
    { ...saved(1), name: ' ' },
    { ...saved(1), id: 'night' },
    { ...saved(1), palette: 'constructor' },
  ];
  assert.deepEqual(fromLumen(lumen(bad), 'Mine').own, []);
  for (const odd of [null, 'text', { 'lumen.themeProfiles': '{' }])
    assert.deepEqual(fromLumen(odd, 'Mine'), {
      ...{ own: [], textSize: null, calm: null },
    });
});

test('Lumen’s last look is kept only where it is really still stored', () => {
  const last = (more: Record<string, unknown>, looks: unknown[] = []) =>
    names(fromLumen(lumen(looks, more), 'My Lumen look').own);
  const night = { 'lumen.design': 'classic', 'lumen.classicPalette': 'mono' };
  assert.deepEqual(last(night), ['My Lumen look']);
  assert.deepEqual(last({ 'lumen.sorbetPreset': 'rose' }), ['My Lumen look']);
  // Nobody chose anything, or the app has set its own look there since.
  assert.deepEqual(last({}), []);
  assert.deepEqual(last({ ...night, ...LOOK }), []);
  // It has a name already.
  assert.deepEqual(last(night, [saved(1, 'Evening', 'mono')]), ['Evening']);
});

test('bringing over happens once and never replaces a choice made here', (t) => {
  const mine = { id: `own-${number(9)}`, ...FRUIT };
  const { path, file } = aFile(t, {
    ...{ mode: 'dark', theme: 'matcha', own: [mine], textSize: null },
  });
  const found = fromLumen(
    lumen([saved(1)], {
      'lumen.textSize': '120',
      'lumen.reduceMotion': 'true',
      'lumen.theme': 'light',
    }),
    'Mine'
  );
  assert.equal(file.bringOver(found), true);
  const { look } = new LookFile(path);
  assert.deepEqual(names(look.own), ['Dragon fruit', 'Look 1']);
  assert.equal(look.mode, 'dark');
  assert.equal(look.theme, 'matcha');
  assert.equal(look.textSize, '120');
  assert.equal(look.calm, true);
  assert.equal(look.broughtOver, true);
  // Also if an older version of the app forgot that it was done.
  file.change({ textSize: '100', calm: false });
  file.bringOver(found);
  assert.equal(file.look.own.length, 2);
  assert.equal(file.look.textSize, '100');
  assert.equal(file.look.calm, false);
});

test('a full list on both sides fits, and a deletion can be taken back', (t) => {
  const { path, file } = aFile(t);
  for (let at = 0; at < MOST_OWN; at += 1) assert.ok(file.save(null, FRUIT));
  assert.equal(file.save(null, FRUIT), null);
  const looks = Array.from({ length: 20 }, (_, at) => saved(at));
  const more = { 'lumen.design': 'classic', 'lumen.classicPalette': 'mono' };
  file.bringOver(fromLumen(lumen(looks, more), 'Mine'));
  assert.equal(new LookFile(path).look.own.length, MOST_KEPT);
  const [first] = file.look.own;
  assert.ok(first);
  const { id, ...recipe } = first;
  file.remove(id);
  assert.equal(file.save(id, recipe), id);
  assert.equal(file.save(null, FRUIT), null);
});

test('an edit is one to four choices and nothing else', () => {
  const good = [
    { corners: 'straight' },
    { background: null },
    { main: '#d6246e', background: '#d9f2b8', corners: 'round', font: 'serif' },
  ];
  for (const edit of good) assert.deepEqual(readEdit(edit), edit);
  const bad = [
    ...[null, {}, [], 'serif', { name: 'x' }, { css: 'body{}' }],
    ...[{ main: 'red' }, { main: null }, { font: 'Comic Sans' }],
    { corners: 'round', url: 'https://example.com' },
  ];
  for (const edit of bad) assert.equal(readEdit(edit), null);
  assert.equal(readLook({ theme: 'rose', edit: { font: 'x' } }).edit, null);
});

test('other corners or another font leave the colours as they are', () => {
  for (const dark of [false, true]) {
    const usual = drawnReady('sunset', dark);
    const look = { theme: 'sunset' as const, own: [] };
    assert.deepEqual(drawnFor({ ...look, edit: null }, dark), usual);
    assert.deepEqual(drawnFor({ ...look, edit: { font: 'serif' } }, dark), {
      ...usual,
      font: 'serif',
    });
    const { colours } = drawnFor({ ...look, edit: { main: '#2f55c4' } }, dark);
    assert.notEqual(colours.accent, usual.colours.accent);
  }
});

test('an edit goes with the next theme, and takes no place of its own', async (t) => {
  const { path, file } = aFile(t);
  let changes = 0;
  const call = createLookCalls({
    ...{ file, icon: null, changed: () => (changes += 1) },
    files: { open: async () => null, save: async () => false },
    languageNow: () => 'en',
  });
  await call('edit', { edit: { corners: 'straight' } });
  assert.deepEqual(new LookFile(path).look.edit, { corners: 'straight' });
  assert.deepEqual(file.look.own, []);
  await call('theme', { theme: 'rose' });
  assert.equal(file.look.edit, null);
  await call('edit', { edit: { font: 'serif' } });
  await call('edit', { edit: null });
  assert.equal(file.look.theme, 'rose');
  assert.equal(file.look.edit, null);
  await call('calm', { calm: true });
  assert.equal(changes, 5);
  for (const edit of [{}, { css: 'x' }, 7])
    await assert.rejects(call('edit', { edit }));
  // An older version of the app reads the file and shows the theme itself.
  const { theme, own } = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual([theme, own], ['rose', []]);
});
