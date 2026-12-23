import { afterEach, beforeEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { lookExtras } from '../src/ui/looks';
import { mergePreferences } from '../src/ui/saved-preferences';
import {
  applyLook, applyTextSize, applyTheme, BUILT_IN_LOOKS, changeColors, chooseLook, chosenLook, currentLook, deleteLook, DESIGNS, type Look,
  lookVersion, MAX_SAVED_LOOKS, PALETTES, parseLooks, previewColors, renameLook, savedLooks, saveLook, THEMES, watchLook,
} from '../src/ui/theme';

const translate = (key: string) => [en, vi].map((messages) => (messages as Record<string, string>)[key]);
const css = readFileSync(join(import.meta.dir, '../src/ui/classic.css'), 'utf8');
const sorbetCss = readFileSync(join(import.meta.dir, '../src/ui/sorbet/sorbet-presets.css'), 'utf8');
const original = { localStorage: globalThis.localStorage, document: globalThis.document, window: globalThis.window };
const look: Look = { design: 'classic', palette: 'growth', theme: 'dark', textSize: '110' };
let dataset: Record<string, string>;
let store: Map<string, string>;

beforeEach(() => {
  dataset = {};
  store = new Map();
  Object.assign(globalThis, {
    localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) },
    document: { documentElement: { dataset, style: {}, classList: { toggle() {} } } },
    window: { matchMedia: () => ({ matches: false }) },
  });
});
afterEach(() => { Object.assign(globalThis, original); });

test('new installs start in Classic; an earlier Sorbet palette keeps Sorbet', () => {
  expect(currentLook()).toEqual({ design: 'classic', palette: 'tuturuuu', theme: 'system', textSize: '100' });
  store.set('lumen.sorbetPreset', 'matcha');
  expect(currentLook()).toMatchObject({ design: 'sorbet', palette: 'matcha' });
});

test('switching design never leaves the other palette behind and each design remembers its own', () => {
  applyLook(look);
  expect(dataset).toEqual({ ui: 'classic', classicPalette: 'growth' });
  applyLook({ ...look, design: 'sorbet', palette: 'rose' });
  expect(dataset).toEqual({ ui: 'sorbet', sorbetPreset: 'rose' });
  applyLook({ ...look, palette: 'tuturuuu' });
  expect(dataset).toEqual({ ui: 'classic' });
  expect(currentLook()).toEqual({ ...look, palette: 'tuturuuu' });
  expect(store.get('lumen.sorbetPreset')).toBe('rose');
});

const kept = (id: string, name: string, more: Partial<Look>) => ({ id, name, ...look, ...more });
const evening = kept('saved-1', 'Evening', { palette: 'mono', textSize: '120' });
const day = kept('saved-2', 'Day', { palette: 'mono', theme: 'light', textSize: '100' });
const rosy = kept('saved-3', 'Rosy', { design: 'sorbet', palette: 'rose', theme: 'light', textSize: '130' });
const list = JSON.stringify([evening, day, rosy]);

/** What an earlier version of Lumen left behind, what the page looked like, and the card that stands for it now. */
const upgrades: [string, Record<string, string>, Look, string, boolean][] = [
  ['nothing', {}, { design: 'classic', palette: 'tuturuuu', theme: 'system', textSize: '100' }, 'tuturuuu', false],
  ['only a theme', { 'lumen.theme': 'dark' }, { design: 'classic', palette: 'tuturuuu', theme: 'dark', textSize: '100' }, 'tuturuuu', false],
  ['a palette from before there were two designs', { 'lumen.theme': 'light', 'lumen.sorbetPreset': 'matcha', 'lumen.textSize': '110' }, { design: 'sorbet', palette: 'matcha', theme: 'light', textSize: '110' }, 'soft', true],
  ['the old Night focus', { 'lumen.design': 'classic', 'lumen.classicPalette': 'mono', 'lumen.theme': 'dark', 'lumen.textSize': '100', 'lumen.themeProfiles': list }, { design: 'classic', palette: 'mono', theme: 'dark', textSize: '100' }, 'night', false],
  ['the old Sorbet profile', { 'lumen.design': 'sorbet', 'lumen.sorbetPreset': 'sorbet', 'lumen.theme': 'system', 'lumen.textSize': '100' }, { design: 'sorbet', palette: 'sorbet', theme: 'system', textSize: '100' }, 'soft', false],
  ['the old Reading', { 'lumen.design': 'sorbet', 'lumen.sorbetPreset': 'mango', 'lumen.theme': 'light', 'lumen.textSize': '120' }, { design: 'sorbet', palette: 'mango', theme: 'light', textSize: '120' }, 'reading', false],
  ['the old High contrast', { 'lumen.design': 'sorbet', 'lumen.sorbetPreset': 'high-contrast', 'lumen.theme': 'system', 'lumen.textSize': '110' }, { design: 'sorbet', palette: 'high-contrast', theme: 'system', textSize: '110' }, 'contrast', false],
  ['a saved profile, among others with its colours', { 'lumen.design': 'classic', 'lumen.classicPalette': 'mono', 'lumen.theme': 'light', 'lumen.textSize': '100', 'lumen.themeProfiles': list }, { design: 'classic', palette: 'mono', theme: 'light', textSize: '100' }, 'saved-2', false],
  ['a saved profile in another mode', { 'lumen.design': 'sorbet', 'lumen.sorbetPreset': 'rose', 'lumen.theme': 'dark', 'lumen.textSize': '100', 'lumen.themeProfiles': list }, { design: 'sorbet', palette: 'rose', theme: 'dark', textSize: '100' }, 'saved-3', false],
  ['own settings that were never saved', { 'lumen.design': 'classic', 'lumen.classicPalette': 'energy', 'lumen.sorbetPreset': 'rose', 'lumen.theme': 'dark', 'lumen.textSize': '130' }, { design: 'classic', palette: 'energy', theme: 'dark', textSize: '130' }, 'tuturuuu', true],
  ['damaged values', { 'lumen.design': 'x', 'lumen.classicPalette': '{', 'lumen.sorbetPreset': 'rose', 'lumen.theme': '', 'lumen.textSize': '500', 'lumen.themeProfiles': '[{"id":' }, { design: 'sorbet', palette: 'rose', theme: 'system', textSize: '100' }, 'soft', true],
];
test.each(upgrades)('an update keeps everything as it was: %s', (_, stored, expected, id, edited) => {
  // As main.tsx starts: the look is put on the page before and after Lumen's own copy arrives.
  const start = (browser: Record<string, string>, own: Record<string, string>) => {
    store = new Map(Object.entries(browser));
    applyLook(currentLook());
    store = new Map(Object.entries(mergePreferences(own, Object.fromEntries(store), []).use));
    applyLook(currentLook());
    expect(currentLook()).toEqual(expected);
  };
  // Lumen's own copy is younger than the two designs, so one that has a palette also has a design.
  if (stored['lumen.design'] || !stored['lumen.sorbetPreset']) start({}, stored);
  start(stored, {});
  const { design, palette } = expected;
  expect(dataset).toEqual({ ui: design, ...(palette !== PALETTES[design][0] && { [design === 'classic' ? 'classicPalette' : 'sorbetPreset']: palette }) });
  expect(store.get('lumen.themeProfiles')).toBe(stored['lumen.themeProfiles']!);
  // Nothing is chosen for the person, so the card is only found, not stored.
  expect(store.has('lumen.look')).toBe(false);
  const chosen = chosenLook();
  expect([chosen.look.id, chosen.edited]).toEqual([id, edited]);
});

test('a look changes neither the mode nor the text size, and offers those it was made with', () => {
  store.set('lumen.themeProfiles', list);
  applyLook({ ...look, theme: 'system', textSize: '110' });
  for (const item of [...BUILT_IN_LOOKS, ...savedLooks()]) {
    chooseLook(item);
    expect(currentLook()).toEqual({ design: item.design, palette: item.palette, theme: 'system', textSize: '110' });
    expect(chosenLook()).toMatchObject({ look: { id: item.id }, edited: false });
  }
  expect(lookExtras(rosy, currentLook())).toEqual({ theme: 'light', textSize: '130' });
  expect(lookExtras(BUILT_IN_LOOKS[3], currentLook())).toEqual({ textSize: '120' });
  expect(lookExtras(BUILT_IN_LOOKS[4], currentLook())).toEqual({});
  applyTheme('light');
  applyTextSize('130');
  expect(lookExtras(rosy, currentLook())).toEqual({});
  expect(chosenLook().look.id).toBe('saved-3');
});

test('undo brings back the look, a change to it and what the other style remembered, not the mode', () => {
  applyLook({ ...look, design: 'sorbet', palette: 'rose' });
  chooseLook(BUILT_IN_LOOKS[0]);
  changeColors({ design: 'classic', palette: 'growth' });
  expect(chosenLook()).toMatchObject({ look: { id: 'tuturuuu' }, edited: true });
  const undo = chooseLook(BUILT_IN_LOOKS[2]);
  expect(store.get('lumen.sorbetPreset')).toBe('sorbet');
  applyTheme('light');
  undo();
  expect(currentLook()).toEqual({ ...look, theme: 'light' });
  expect(dataset).toEqual({ ui: 'classic', classicPalette: 'growth' });
  expect(chosenLook()).toMatchObject({ look: { id: 'tuturuuu' }, edited: true });
  expect(store.get('lumen.sorbetPreset')).toBe('rose');
});

test('the first change after an update stays with the card that was shown', () => {
  applyLook({ ...look, design: 'sorbet', palette: 'mango' });
  changeColors({ design: 'classic', palette: 'mono' });
  expect(chosenLook()).toMatchObject({ look: { id: 'reading' }, edited: true });
});

test('a preview is only on the page', () => {
  applyLook(look);
  const before = new Map(store);
  previewColors({ design: 'sorbet', palette: 'rose' });
  expect(dataset).toEqual({ ui: 'sorbet', sorbetPreset: 'rose' });
  expect(store).toEqual(before);
  previewColors();
  expect(dataset).toEqual({ ui: 'classic', classicPalette: 'growth' });
});

test('looks are saved, chosen, replaced by name, renamed, deleted and brought back', () => {
  applyLook(look);
  expect(saveLook('   ', look)).toBe(false);
  expect(saveLook(' Lab ', look)).toBe(true);
  const [first] = savedLooks();
  expect(first).toMatchObject({ name: 'Lab', design: 'classic', palette: 'growth', theme: 'system', textSize: '100' });
  expect(chosenLook()).toMatchObject({ look: { id: first!.id }, edited: false });
  expect(saveLook('lab', { design: 'sorbet', palette: 'rose' })).toBe(true);
  expect(savedLooks()).toEqual([{ ...first!, design: 'sorbet', palette: 'rose' }]);
  expect(saveLook('Desk', look)).toBe(true);
  expect(renameLook(first!.id, 'DESK')).toBe(false);
  expect(renameLook(first!.id, ' ')).toBe(false);
  expect(renameLook(first!.id, 'LAB')).toBe(true);
  expect(savedLooks().map((item) => item.name)).toEqual(['LAB', 'Desk']);
  const before = savedLooks();
  const undo = deleteLook(first!.id);
  expect(savedLooks().map((item) => item.name)).toEqual(['Desk']);
  undo();
  undo();
  expect(savedLooks()).toEqual(before);
  for (let i = 0; i < MAX_SAVED_LOOKS + 3; i++) saveLook(`Look ${i}`, look);
  expect(savedLooks()).toHaveLength(MAX_SAVED_LOOKS);
  expect(saveLook('One more', look)).toBe(false);
});

test('a rename keeps the mode and text size an earlier version saved', () => {
  store.set('lumen.themeProfiles', list);
  renameLook('saved-1', 'Night');
  expect(savedLooks()).toEqual([{ ...evening, name: 'Night' }, day, rosy]);
});

test('deleting the chosen look leaves its colours on the page', () => {
  store.set('lumen.themeProfiles', list);
  applyLook(look);
  chooseLook(rosy);
  deleteLook(rosy.id);
  expect(currentLook()).toMatchObject({ design: 'sorbet', palette: 'rose' });
  expect(chosenLook()).toMatchObject({ look: { id: 'soft' }, edited: true });
});

test('damaged stored looks are skipped', () => {
  const good = { id: 'saved-1', name: 'Good', ...look };
  for (const bad of ['{', 'null', '{}', '"x"']) expect(parseLooks(bad)).toEqual([]);
  expect(parseLooks(JSON.stringify([
    null, good, good, { ...good, id: 'tuturuuu' }, { ...good, id: 'saved-2', palette: 'rose' },
    { ...good, id: 'saved-3', name: ' ' }, { ...good, id: 'saved-4', textSize: '500' },
  ]))).toEqual([good]);
});

test('every place that shows the look hears of a change', () => {
  let heard = 0;
  const stop = watchLook(() => { heard += 1; });
  const before = lookVersion();
  chooseLook(BUILT_IN_LOOKS[2])();
  applyTheme('dark');
  applyTextSize('120');
  expect(heard).toBe(4);
  expect(lookVersion()).toBe(before + 4);
  stop();
  applyTheme('light');
  expect(heard).toBe(4);
});

test('every look and palette is named, and its picture has the colours of the page', () => {
  expect(new Set(BUILT_IN_LOOKS.map((item) => `${item.design} ${item.palette}`)).size).toBe(BUILT_IN_LOOKS.length);
  for (const item of BUILT_IN_LOOKS) {
    expect((PALETTES[item.design] as readonly string[]).includes(item.palette)).toBe(true);
    expect(translate(`look.${item.id}`)).toEqual([expect.any(String), expect.any(String)]);
  }
  for (const design of DESIGNS) {
    for (const [index, palette] of PALETTES[design].entries()) {
      expect(translate(`preset.${palette}`)).toEqual([expect.any(String), expect.any(String)]);
      // The same rule sets both, so a picture cannot drift from the look it shows.
      if (index && design === 'classic') expect(css).toContain(`[data-classic-palette='${palette}'],\n[data-classic-preview='${palette}'] {`);
      if (index && design === 'sorbet') expect(sorbetCss).toContain(`[data-sorbet-preset="${palette}"],\n[data-sorbet-preview="${palette}"] {`);
    }
  }
  for (const messages of [en, vi] as Record<string, string>[]) {
    const names = [...BUILT_IN_LOOKS.map((item) => `look.${item.id}`), ...DESIGNS.flatMap((design) => [`design.${design}`, ...PALETTES[design].map((item) => `preset.${item}`)]), ...THEMES.map((item) => `theme.${item}`)];
    expect(new Set(names.map((key) => messages[key])).size).toBe(names.length);
    expect(Object.entries(messages).filter(([key, text]) => !/words$|keywords/.test(key) && /design system|hệ thống thiết kế|theme profile|hồ sơ giao diện/i.test(text))).toEqual([]);
  }
});

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

test('Classic text meets 4.5:1 and field strokes and focus rings meet 3:1 in both modes', () => {
  const tokens = (dark: boolean) => {
    const found: Record<string, string> = {};
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!selector!.includes("[data-ui='classic']") || selector!.includes('palette') || (selector!.includes('.dark') && !dark)) continue;
      for (const [, name, value] of body!.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)) found[name!] = value!;
    }
    return found;
  };
  for (const dark of [false, true]) {
    const t = tokens(dark);
    const pairs: [string, string, number][] = [
      ['foreground', 'background', 4.5], ['foreground', 'accent', 4.5], ['primary-foreground', 'primary', 4.5],
      ['destructive-foreground', 'destructive', 4.5], ['input', 'background', 3], ['ring', 'background', 3],
      ...['background', 'card', 'muted', 'popover', 'sidebar-background'].map((g): [string, string, number] => ['muted-foreground', g, 4.5]),
      ...['blue', 'green', 'orange', 'red', 'yellow'].map((c): [string, string, number] => [c, 'background', 4.5]),
    ];
    for (const [ink, ground, minimum] of pairs) {
      const ratio = contrast(t[ink]!, t[ground]!);
      expect({ dark, ink, ground, ok: ratio >= minimum, ratio }).toMatchObject({ ok: true });
    }
  }
});
