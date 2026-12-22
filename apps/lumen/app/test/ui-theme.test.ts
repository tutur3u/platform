import { afterEach, beforeEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import {
  applyLook, BUILT_IN_PROFILES, currentLook, deleteProfile, DESIGNS, matchingProfile, MAX_SAVED_PROFILES,
  PALETTES, parseProfiles, savedProfiles, saveProfile, type Look,
} from '../src/ui/theme';

const translate = (key: string) => [en, vi].map((messages) => (messages as Record<string, string>)[key]);
const css = readFileSync(join(import.meta.dir, '../src/ui/classic.css'), 'utf8');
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

test('profiles are saved, matched, replaced by name and deleted', () => {
  expect(saveProfile('   ', look)).toEqual([]);
  const [first] = saveProfile(' Lab ', look);
  expect(first).toMatchObject({ name: 'Lab', ...look });
  expect(matchingProfile(look, savedProfiles())?.id).toBe(first!.id);
  const replaced = saveProfile('lab', { ...look, theme: 'light' });
  expect(replaced).toHaveLength(1);
  expect(replaced[0]).toMatchObject({ id: first!.id, theme: 'light' });
  expect(deleteProfile(first!.id)).toEqual([]);
  for (let i = 0; i < MAX_SAVED_PROFILES + 3; i++) saveProfile(`Look ${i}`, look);
  expect(savedProfiles()).toHaveLength(MAX_SAVED_PROFILES);
});

test('damaged stored profiles are skipped', () => {
  const good = { id: 'saved-1', name: 'Good', ...look };
  for (const bad of ['{', 'null', '{}', '"x"']) expect(parseProfiles(bad)).toEqual([]);
  expect(parseProfiles(JSON.stringify([
    null, good, good, { ...good, id: 'tuturuuu' }, { ...good, id: 'saved-2', palette: 'rose' },
    { ...good, id: 'saved-3', name: ' ' }, { ...good, id: 'saved-4', textSize: '500' },
  ]))).toEqual([good]);
});

test('every built-in look is valid, distinct, named and has its own preview colours', () => {
  expect(new Set(BUILT_IN_PROFILES.map(({ id, ...item }) => JSON.stringify(item))).size).toBe(BUILT_IN_PROFILES.length);
  for (const profile of BUILT_IN_PROFILES) {
    expect((PALETTES[profile.design] as readonly string[]).includes(profile.palette)).toBe(true);
    expect(translate(`profile.${profile.id}`)).toEqual([expect.any(String), expect.any(String)]);
  }
  for (const design of DESIGNS) {
    for (const [index, palette] of PALETTES[design].entries()) {
      expect(translate(`preset.${palette}`)).toEqual([expect.any(String), expect.any(String)]);
      if (index) expect(css).toContain(`[data-swatch-palette='${palette}']`);
      if (index && design === 'classic') expect(css).toContain(`[data-classic-palette='${palette}']`);
    }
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
