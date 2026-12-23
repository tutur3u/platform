import { applyReadingPreferences, storedTextSize, type TextSize, TEXT_SIZES } from './reading';
import { readPreference, writePreference } from './preferences';

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

/** Classic follows the Tuturuuu brand guidelines; Sorbet is the softer Tuturuuu design. */
export const DESIGNS = ['classic', 'sorbet'] as const;
export type Design = (typeof DESIGNS)[number];

export const CLASSIC_PALETTES = ['tuturuuu', 'growth', 'energy', 'impact', 'mono'] as const;
export const SORBET_PALETTES = [
  'sorbet', 'matcha', 'blueberry', 'mango', 'lavender', 'lagoon', 'rose',
  'graphite', 'midnight', 'high-contrast',
] as const;
export type Palette = (typeof CLASSIC_PALETTES)[number] | (typeof SORBET_PALETTES)[number];
export const PALETTES: Record<Design, readonly Palette[]> = {
  classic: CLASSIC_PALETTES,
  sorbet: SORBET_PALETTES,
};

export interface Look {
  design: Design;
  palette: Palette;
  theme: Theme;
  textSize: TextSize;
}
/** A style with one of its colours. Light or dark and the text size are chosen on their own. */
export type Colors = Pick<Look, 'design' | 'palette'>;
/** A look to choose. Its mode and text size are only offered, never applied with it. */
export interface NamedLook extends Colors {
  id: string;
  /** Only saved looks carry a name; built-in names are translated. */
  name?: string;
  theme?: Theme;
  textSize?: TextSize;
}
/** How a saved look is stored. Every version of Lumen reads this form, so all of it is always there. */
export interface SavedLook extends Look { id: string; name: string }

export const BUILT_IN_LOOKS = [
  { id: 'tuturuuu', design: 'classic', palette: 'tuturuuu' },
  { id: 'night', design: 'classic', palette: 'mono' },
  { id: 'soft', design: 'sorbet', palette: 'sorbet' },
  { id: 'reading', design: 'sorbet', palette: 'mango', textSize: '120' },
  { id: 'contrast', design: 'sorbet', palette: 'high-contrast', textSize: '110' },
] as const satisfies readonly NamedLook[];

export const MAX_SAVED_LOOKS = 20;
export const MAX_LOOK_NAME = 40;
const KEYS = { design: 'lumen.design', classic: 'lumen.classicPalette', sorbet: 'lumen.sorbetPreset', saved: 'lumen.themeProfiles', chosen: 'lumen.look' };

let version = 0;
const listeners = new Set<() => void>();
const changed = () => { version += 1; for (const listener of listeners) listener(); };
/** Every place that shows the look hears of a change made in any other. */
export const watchLook = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const lookVersion = () => version;

const member = <T extends string>(values: readonly T[], value: unknown) => values.find((item) => item === value);

export const storedTheme = (): Theme => member(THEMES, readPreference('lumen.theme')) ?? 'system';
export const storedPalette = (design: Design): Palette =>
  member(PALETTES[design], readPreference(KEYS[design])) ?? PALETTES[design][0]!;
/** A palette chosen before Lumen had two designs belongs to Sorbet, so that choice is kept. */
export const storedDesign = (): Design =>
  member(DESIGNS, readPreference(KEYS.design)) ?? (readPreference(KEYS.sorbet) ? 'sorbet' : 'classic');

export function currentLook(): Look {
  const design = storedDesign();
  return { design, palette: storedPalette(design), theme: storedTheme(), textSize: storedTextSize() };
}

const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;

/** The design system switches to its dark tokens under a `dark` class on the root element. */
export function resolvedTheme(theme: Theme = storedTheme()): 'light' | 'dark' {
  return theme === 'system' ? (systemDark() ? 'dark' : 'light') : theme;
}

/** Light, dark or the system's choice. The look stays the same. */
export function applyTheme(theme: Theme) {
  const dark = resolvedTheme(theme) === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  writePreference('lumen.theme', theme);
  changed();
}

export function applyTextSize(size: TextSize) {
  writePreference('lumen.textSize', size);
  applyReadingPreferences();
  changed();
}

/** Follows the system setting while the theme is "system". */
export function watchSystemTheme() {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (storedTheme() === 'system') applyTheme('system');
  });
}

function paint({ design, palette }: Colors) {
  const { dataset } = document.documentElement;
  const mark = (key: 'ui' | 'classicPalette' | 'sorbetPreset', value?: string) => {
    if (dataset[key] === value) return;
    if (value === undefined) delete dataset[key];
    else dataset[key] = value;
  };
  // The first palette of each design is its unmarked default.
  const marked = palette === PALETTES[design][0] ? undefined : palette;
  mark('ui', design);
  mark('classicPalette', design === 'classic' ? marked : undefined);
  mark('sorbetPreset', design === 'sorbet' ? marked : undefined);
}

function applyColors(colors: Colors) {
  paint(colors);
  writePreference(KEYS.design, colors.design);
  writePreference(KEYS[colors.design], colors.palette);
}

/** Puts a whole look in effect, as at the start of the page. */
export function applyLook(look: Look) {
  applyColors(look);
  applyTheme(look.theme);
  applyTextSize(look.textSize);
}

/** Shows colours on the page without choosing them. Without any, the chosen ones come back. */
export const previewColors = (colors: Colors = currentLook()) => paint(colors);

/** Runs a change of colours and returns what takes it back, including what each style remembered. */
function undoable(change: () => void) {
  const before = [KEYS.design, KEYS.classic, KEYS.sorbet, KEYS.chosen].map((key) => [key, readPreference(key)] as const);
  change();
  changed();
  return () => {
    for (const [key, value] of before) writePreference(key, value ?? '');
    paint(currentLook());
    changed();
  };
}

/** Chooses a look. Light or dark and the text size stay as they are. Returns the way back. */
export const chooseLook = (look: NamedLook) => undoable(() => {
  applyColors(look);
  writePreference(KEYS.chosen, look.id);
});

/** Changes the colours of the chosen look, which stays the chosen one. */
export function changeColors(colors: Colors) {
  // Read first: without a stored choice, the chosen look follows from the colours.
  writePreference(KEYS.chosen, chosenLook().look.id);
  applyColors(colors);
  changed();
}

const isLook = (value: Record<string, unknown>) => {
  const design = member(DESIGNS, value.design);
  return Boolean(design && member(PALETTES[design], value.palette)
    && member(THEMES, value.theme) && member(TEXT_SIZES, value.textSize));
};

/** Saved looks come from storage, so anything unreadable is skipped. */
export function parseLooks(stored: string | null): SavedLook[] {
  let rows: unknown;
  try {
    rows = JSON.parse(stored ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  return rows.flatMap((row): SavedLook[] => {
    if (!row || typeof row !== 'object' || !isLook(row)) return [];
    const { id, name, design, palette, theme, textSize } = row as SavedLook;
    if (typeof id !== 'string' || !id.startsWith('saved-') || seen.has(id)) return [];
    if (typeof name !== 'string' || !name.trim()) return [];
    seen.add(id);
    return [{ id, name: name.trim().slice(0, MAX_LOOK_NAME), design, palette, theme, textSize }];
  }).slice(0, MAX_SAVED_LOOKS);
}

export const savedLooks = () => parseLooks(readPreference(KEYS.saved));
const store = (looks: SavedLook[]) => {
  writePreference(KEYS.saved, JSON.stringify(looks));
  changed();
};
const cleanName = (name: string) => name.trim().slice(0, MAX_LOOK_NAME);
export const lookNamed = (name: string, looks: readonly SavedLook[] = savedLooks()) =>
  looks.find((look) => look.name.toLowerCase() === cleanName(name).toLowerCase());

/** Keeps colours under a name and chooses them. A name already used gets the new colours. False when there is no room. */
export function saveLook(name: string, { design, palette }: Colors) {
  const looks = savedLooks();
  const same = lookNamed(name, looks);
  if (!cleanName(name) || (!same && looks.length >= MAX_SAVED_LOOKS)) return false;
  const next: SavedLook = same ? { ...same, design, palette }
    : { id: `saved-${crypto.randomUUID()}`, name: cleanName(name), design, palette, theme: 'system', textSize: '100' };
  store(same ? looks.map((look) => look === same ? next : look) : [...looks, next]);
  chooseLook(next);
  return true;
}

/** False when the name is empty or another look has it. */
export function renameLook(id: string, name: string) {
  const looks = savedLooks();
  if (!cleanName(name) || (lookNamed(name, looks)?.id ?? id) !== id) return false;
  store(looks.map((look) => look.id === id ? { ...look, name: cleanName(name) } : look));
  return true;
}

/** Deletes a saved look; what is on the page stays. Returns the way back. */
export function deleteLook(id: string) {
  const looks = savedLooks();
  const at = looks.findIndex((look) => look.id === id);
  if (at < 0) return () => {};
  store(looks.toSpliced(at, 1));
  return () => {
    const now = savedLooks();
    if (now.length < MAX_SAVED_LOOKS && !now.some((look) => look.id === id)) store(now.toSpliced(at, 0, looks[at]!));
  };
}

const sameColors = (a: Colors, b: Colors) => a.design === b.design && a.palette === b.palette;

/**
 * The look in effect, and whether its colours were changed since. A look chosen before Lumen kept
 * the choice is found by its settings; colours that belong to no look are a change to their style's first one.
 */
export function chosenLook(now: Look = currentLook(), saved: readonly SavedLook[] = savedLooks()): { look: NamedLook; edited: boolean } {
  const all: readonly NamedLook[] = [...BUILT_IN_LOOKS, ...saved];
  const id = readPreference(KEYS.chosen);
  const look = all.find((item) => item.id === id)
    ?? saved.find((item) => sameColors(item, now) && item.theme === now.theme && item.textSize === now.textSize)
    ?? all.find((item) => sameColors(item, now))
    ?? all.find((item) => item.design === now.design)!;
  return { look, edited: !sameColors(look, now) };
}
