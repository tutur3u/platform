// Fixed at document load. A background tab never follows another tab's project switch.
export const projectId = typeof location === 'undefined' ? undefined
  : /^\/project\/([0-9a-f-]{36})$/.exec(location.pathname)?.[1];

export function preferenceKey(key: string) {
  if (!projectId || ['lumen.token', 'lumen.language', 'lumen.theme', 'lumen.sorbetPreset', 'lumen.design', 'lumen.classicPalette', 'lumen.themeProfiles', 'lumen.sidebar', 'lumen.textSize', 'lumen.reduceMotion'].includes(key)) return key;
  return `project.${projectId}.${key}`;
}

/** Browser storage can be unavailable; the app works without it. */
export function readPreference(key: string) {
  try {
    return localStorage.getItem(preferenceKey(key));
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string) {
  try {
    localStorage.setItem(preferenceKey(key), value);
  } catch {
    // Not remembered until the next visit.
  }
}
