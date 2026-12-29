/** The app icons to choose from, in the order in which they are shown. */
export const ICON_IDS = [
  'night-sky',
  'light',
  'dark',
  'ink',
  'peach',
  'matcha',
  'blueberry',
  'lavender',
  'sunrise',
  'neon',
  'blueprint',
  'tet',
] as const;
export type IconId = (typeof ICON_IDS)[number];
/** The icon as long as nobody chose one, in an app without one of its own. */
export const USUAL_ICON: IconId = 'night-sky';
/**
 * The icon that each app packs, by the name of its set. The closed app always
 * shows it, and so does the open one until somebody chooses another.
 */
const PACKED: Partial<Record<string, IconId>> = {
  nightly: 'night-sky',
  canary: 'neon',
  // Dev has the pictures without a sign.
  plain: 'blueprint',
  // Every picture of this one is the same.
  sandbox: 'night-sky',
};
export const packedIcon = (edition: string): IconId =>
  PACKED[edition] ?? USUAL_ICON;
export const isIconId = (value: unknown): value is IconId =>
  ICON_IDS.some((id) => id === value);
