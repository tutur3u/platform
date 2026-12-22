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
export interface ThemeProfile extends Look {
  id: string;
  /** Only saved profiles carry a name; built-in names are translated. */
  name?: string;
}

export const BUILT_IN_PROFILES = [
  { id: 'tuturuuu', design: 'classic', palette: 'tuturuuu', theme: 'system', textSize: '100' },
  { id: 'night', design: 'classic', palette: 'mono', theme: 'dark', textSize: '100' },
  { id: 'soft', design: 'sorbet', palette: 'sorbet', theme: 'system', textSize: '100' },
  { id: 'reading', design: 'sorbet', palette: 'mango', theme: 'light', textSize: '120' },
  { id: 'contrast', design: 'sorbet', palette: 'high-contrast', theme: 'system', textSize: '110' },
] as const satisfies readonly ThemeProfile[];

export const MAX_SAVED_PROFILES = 20;
export const MAX_PROFILE_NAME = 40;
const KEYS = { design: 'lumen.design', classic: 'lumen.classicPalette', sorbet: 'lumen.sorbetPreset', saved: 'lumen.themeProfiles' };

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

export function applyTheme(theme: Theme) {
  const dark = resolvedTheme(theme) === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  writePreference('lumen.theme', theme);
}

/** Follows the system setting while the theme is "system". */
export function watchSystemTheme() {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (storedTheme() === 'system') applyTheme('system');
  });
}

export function applyLook({ design, palette, theme, textSize }: Look) {
  const { dataset } = document.documentElement;
  dataset.ui = design;
  delete dataset.classicPalette;
  delete dataset.sorbetPreset;
  // The first palette of each design is its unmarked default.
  if (palette !== PALETTES[design][0]) dataset[design === 'classic' ? 'classicPalette' : 'sorbetPreset'] = palette;
  writePreference(KEYS.design, design);
  writePreference(KEYS[design], palette);
  applyTheme(theme);
  writePreference('lumen.textSize', textSize);
  applyReadingPreferences();
}

const isLook = (value: Record<string, unknown>) => {
  const design = member(DESIGNS, value.design);
  return Boolean(design && member(PALETTES[design], value.palette)
    && member(THEMES, value.theme) && member(TEXT_SIZES, value.textSize));
};

/** Saved profiles come from browser storage, so anything unreadable is skipped. */
export function parseProfiles(stored: string | null): ThemeProfile[] {
  let rows: unknown;
  try {
    rows = JSON.parse(stored ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  return rows.flatMap((row): ThemeProfile[] => {
    if (!row || typeof row !== 'object' || !isLook(row)) return [];
    const { id, name, design, palette, theme, textSize } = row as Required<ThemeProfile>;
    if (typeof id !== 'string' || !id.startsWith('saved-') || seen.has(id)) return [];
    if (typeof name !== 'string' || !name.trim()) return [];
    seen.add(id);
    return [{ id, name: name.trim().slice(0, MAX_PROFILE_NAME), design, palette, theme, textSize }];
  }).slice(0, MAX_SAVED_PROFILES);
}

export const savedProfiles = () => parseProfiles(readPreference(KEYS.saved));
const store = (profiles: ThemeProfile[]) => {
  writePreference(KEYS.saved, JSON.stringify(profiles));
  return profiles;
};

/** Saving under a name that is already used replaces that profile. */
export function saveProfile(name: string, look: Look): ThemeProfile[] {
  const trimmed = name.trim().slice(0, MAX_PROFILE_NAME);
  const profiles = savedProfiles();
  if (!trimmed) return profiles;
  const same = profiles.findIndex((item) => item.name?.toLowerCase() === trimmed.toLowerCase());
  const next = { ...look, id: same < 0 ? `saved-${crypto.randomUUID()}` : profiles[same]!.id, name: trimmed };
  if (same >= 0) return store(profiles.with(same, next));
  return profiles.length < MAX_SAVED_PROFILES ? store([...profiles, next]) : profiles;
}

export const deleteProfile = (id: string) => store(savedProfiles().filter((item) => item.id !== id));

/** The profile whose settings are all in effect, if any; saved profiles win over built-in ones. */
export const matchingProfile = (look: Look, saved: readonly ThemeProfile[]): ThemeProfile | undefined =>
  [...saved, ...BUILT_IN_PROFILES].find((item) =>
    item.design === look.design && item.palette === look.palette
    && item.theme === look.theme && item.textSize === look.textSize);
