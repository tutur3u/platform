import { FIRST_ICONS } from './first-icons.mjs';
import { MORE_ICONS, SANDBOX_ICON } from './more-icons.mjs';

/** The usual icons of Stable, Nightly, Canary, Dev and Sandbox, shown first. */
export const CHANNEL_IDS = [
  'light',
  'night-sky',
  'neon',
  'blueprint',
  'sandbox',
];

const every = [...FIRST_ICONS, ...MORE_ICONS, SANDBOX_ICON];
/** All icons, in the order in which people see them. */
export const ICONS = [
  ...CHANNEL_IDS.map((id) => every.find((icon) => icon.id === id)),
  ...every.filter((icon) => !CHANNEL_IDS.includes(icon.id)),
];
