import { readPreference } from './preferences';

export const TEXT_SIZES = ['100', '110', '120', '130'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export const storedTextSize = (): TextSize =>
  TEXT_SIZES.find((size) => size === readPreference('lumen.textSize')) ?? '100';

export const storedCalm = () => readPreference('lumen.reduceMotion') === 'true';

export function applyReadingPreferences() {
  const root = document.documentElement;
  const size = storedTextSize();
  root.style.fontSize = size === '100' ? '' : `${size}%`;
  root.classList.toggle('reduce-motion', storedCalm());
}
