// Fixed at document load. A background tab never follows another tab's project switch.
export const projectId = typeof location === 'undefined' ? undefined
  : /^\/project\/([0-9a-f-]{36})$/.exec(location.pathname)?.[1];

/** The same in every project. Everything else is chosen per project. */
const SHARED = new Set(['lumen.token', 'lumen.language', 'lumen.theme', 'lumen.sorbetPreset', 'lumen.design', 'lumen.classicPalette', 'lumen.themeProfiles', 'lumen.look',
  'lumen.sidebar', 'lumen.textSize', 'lumen.reduceMotion', 'lumen.experiments', 'lumen.hiddenTabs', 'lumen.relativeTimes', 'lumen.embeddingOffer', 'lumen.betterModel', 'lumen.recordSize']);

export function preferenceKey(key: string) {
  return !projectId || SHARED.has(key) ? key : `project.${projectId}.${key}`;
}

/** Browser storage can be unavailable; the app works without it. */
export function readPreference(key: string) {
  try {
    return localStorage.getItem(preferenceKey(key));
  } catch {
    return null;
  }
}

let changed: ((key: string, value: string) => void) | undefined;
/** Hears each new choice under its stored key, so it can be kept in Lumen's own data too. */
export const onPreferenceChange = (listener: typeof changed) => { changed = listener; };

export function writePreference(key: string, value: string) {
  const stored = preferenceKey(key);
  try {
    if (localStorage.getItem(stored) === value) return;
    localStorage.setItem(stored, value);
  } catch {
    // Not remembered in this browser; Lumen's own copy still is.
  }
  changed?.(stored, value);
}
