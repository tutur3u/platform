/** The app icons to choose from, in the order in which they are shown. The usual ones come first. */
export const ICON_IDS = [
  'light',
  'night-sky',
  'neon',
  'blueprint',
  'sandbox',
  'dark',
  'ink',
  'peach',
  'matcha',
  'blueberry',
  'lavender',
  'sunrise',
  'tet',
  'obsidian',
  'liquid-glass',
  'aurora',
  'sakura',
  'cyberpunk',
  'solar',
  'forest',
  'oceanic',
  'swiss-mono',
  'retro-terminal',
  'rose-gold',
  'prism',
] as const;
export type IconId = (typeof ICON_IDS)[number];
/** The logo on white: the icon of an app without one of its own. */
export const USUAL_ICON: IconId = 'light';
/** Every app once came with this one. Now it is the icon of Nightly. */
export const FIRST_ICON: IconId = 'night-sky';
/**
 * The icon that each app packs, by the name of its set. The closed app always
 * shows it, and so does the open one until somebody chooses another.
 */
const PACKED: Partial<Record<string, IconId>> = {
  nightly: 'night-sky',
  canary: 'neon',
  // Dev has the pictures without a sign.
  plain: 'blueprint',
  sandbox: 'sandbox',
};
export const packedIcon = (edition: string): IconId =>
  PACKED[edition] ?? USUAL_ICON;
export const isIconId = (value: unknown): value is IconId =>
  ICON_IDS.some((id) => id === value);
