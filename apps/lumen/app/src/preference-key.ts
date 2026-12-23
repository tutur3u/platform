/** A choice made on screen, for all projects or for one. The session token is never one of them. */
const KEY = /^(?:project\.[0-9a-f-]{36}\.)?lumen\.(?!token$|unsaved$)[\w.:-]{1,120}$/;
const MAX_VALUE = 64 * 1024;
/** Each change of a setting is a line in the audit, so one request brings no more than this. */
export const MAX_CHANGES = 200;

export const isPreference = (key: string, value: unknown): value is string =>
  KEY.test(key) && typeof value === 'string' && value.length <= MAX_VALUE;

/** Smart Populate ends its names with a fingerprint of the data folder. */
export const withoutFolder = (key: string) => key.replace(/\.[0-9a-f]{64}$/, '');

/** The name of a setting without the project and the data folder it belongs to. */
export const settingName = (key: string) => withoutFolder(key).replace(/^project\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\./, '');

/** The project a setting belongs to, or nothing when it is the same in every project. */
export const projectOf = (key: string) => /^project\.([0-9a-f-]{36})\./.exec(key)?.[1];

/** The same in every project. Everything else is chosen per project. */
export const SHARED = new Set(['lumen.token', 'lumen.language', 'lumen.theme', 'lumen.sorbetPreset', 'lumen.design', 'lumen.classicPalette', 'lumen.themeProfiles', 'lumen.look',
  'lumen.sidebar', 'lumen.textSize', 'lumen.reduceMotion', 'lumen.experiments', 'lumen.hiddenTabs', 'lumen.relativeTimes', 'lumen.embeddingOffer', 'lumen.betterModel', 'lumen.recordSize', 'lumen.voice.dictation', 'lumen.voice.readEnglish', 'lumen.voice.readVietnamese', 'lumen.voice.readSpeed', 'lumen.voice.micNoted', 'lumen.voice.microphone', 'lumen.builds.looked', 'lumen.builds.told', 'lumen.builds.waited']);
