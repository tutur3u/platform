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
/** The icon as long as nobody chose one, and that of the closed app. */
export const USUAL_ICON: IconId = 'night-sky';
export const isIconId = (value: unknown): value is IconId =>
  ICON_IDS.some((id) => id === value);
