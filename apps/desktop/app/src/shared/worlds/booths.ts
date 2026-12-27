/**
 * The booths of the EduFest showcase as Tuturuuu Worlds publishes them. The
 * rules are those of `packages/worlds/src/booth-catalog.ts`: a list that breaks
 * one of them isn't shown at all, because half a hall would look complete.
 */
export type Both = { vi: string; en: string };
export type Exhibit = {
  version: 1;
  levelEn: string;
  provinceEn: string;
  subtitle: Both | null;
  subject: Both | null;
  poster: string | null;
  posterEn: string | null;
  audio: string | null;
};
export type Booth = {
  exhibit?: Exhibit;
  id: string;
  title: Both;
  description: Both;
  school: string;
  level: string;
  presenter: string;
  province: string;
  /** The address behind the printed code. It never changes. */
  sourceUrl: string;
};

/** What the page gets when it asks for them. */
export type BoothsAnswer =
  | { state: 'published'; booths: Booth[] }
  /** Nobody has published any yet, or they were withdrawn. */
  | { state: 'none' }
  /** Tuturuuu could not be reached. */
  | { state: 'offline' }
  /** It answered, but not with a list that may be shown. */
  | { state: 'failed' };

export const BOOTHS = 55;
const SHOWCASE = 'https://showcase.ieeai.net/edufest/';

type Read = Record<string, unknown>;
const has = (value: unknown, names: readonly string[]): value is Read =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).length === names.length &&
  names.every((name) => Object.hasOwn(value, name));

const PHONE =
  /(?<!\d)(?<!\d[.,])(?!\d{1,2}[.-]\d{1,2}[.-]\d{4}(?!\d))\(?(?:(?:\+|00)?84(?!\.\d{1,2}(?!\d))|0(?!\.\d))(?:(?:[\s().-]{0,2}|\s[-–]\s)\d){9,11}(?!\d)/;
/** Texts for everybody, so nothing that looks like an e-mail or a phone number. */
const isText = (value: unknown, longest = 512): value is string =>
  typeof value === 'string' &&
  value.length <= longest &&
  value.trim().length > 0 &&
  !/[^\s@]@[^\s@]+\.[a-z]{2,}/i.test(value) &&
  !PHONE.test(value);
const isBoth = (value: unknown, longest = 512): value is Both =>
  has(value, ['vi', 'en']) &&
  isText(value.vi, longest) &&
  isText(value.en, longest);

/** A file of this booth on the showcase, perhaps with its version. */
const isFile = (value: unknown, path: string): boolean => {
  if (value === null) return true;
  const start = SHOWCASE + path;
  return (
    typeof value === 'string' &&
    value.startsWith(start) &&
    /^(?:\?v=[0-9a-f]{6,64})?$/.test(value.slice(start.length))
  );
};
const isPrint = (value: unknown, id: string): boolean => {
  if (value === null) return true;
  const start = `${SHOWCASE}posters/en/${id}-`;
  return (
    typeof value === 'string' &&
    value.startsWith(start) &&
    /^[0-9a-f]{8}\.pdf$/.test(value.slice(start.length))
  );
};

const EXHIBIT = [
  ...['version', 'levelEn', 'provinceEn', 'subtitle', 'subject'],
  ...['poster', 'posterEn', 'audio'],
];
const BOOTH = [
  ...['id', 'title', 'description', 'school', 'level', 'presenter'],
  ...['province', 'sourceUrl'],
];
const isExhibit = (value: unknown, id: string): value is Exhibit =>
  has(value, EXHIBIT) &&
  value.version === 1 &&
  isText(value.levelEn) &&
  isText(value.provinceEn) &&
  (value.subtitle === null || isBoth(value.subtitle)) &&
  (value.subject === null || isBoth(value.subject)) &&
  isFile(value.poster, `posters/${id}.svg`) &&
  isFile(value.audio, `audio/${id}.m4a`) &&
  isPrint(value.posterEn, id);

function isBooth(value: unknown): value is Booth {
  const more =
    typeof value === 'object' &&
    value !== null &&
    Object.hasOwn(value, 'exhibit');
  if (!has(value, more ? ['exhibit', ...BOOTH] : BOOTH)) return false;
  const { id } = value;
  return (
    typeof id === 'string' &&
    /^b(?:0[1-9]|[1-4]\d|5[0-5])$/.test(id) &&
    (!more || isExhibit(value.exhibit, id)) &&
    value.sourceUrl === `${SHOWCASE}?booth=${id}` &&
    isBoth(value.title) &&
    isBoth(value.description, 4_096) &&
    [value.school, value.level, value.presenter, value.province].every((one) =>
      isText(one)
    )
  );
}

/** All 55, each once, or null. */
export function readBooths(value: unknown): Booth[] | null {
  if (!Array.isArray(value) || value.length !== BOOTHS) return null;
  const ids = new Set<string>();
  const booths: Booth[] = [];
  for (const one of value) {
    if (!isBooth(one) || ids.has(one.id)) return null;
    ids.add(one.id);
    booths.push(one);
  }
  return booths;
}
