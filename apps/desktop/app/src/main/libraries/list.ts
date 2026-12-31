import { barAddress, barAppAt, isWebItem } from '../app-bar.ts';
import { placeOf } from '../app-place.ts';
import { pictureAddress } from '../profile/picture-address.ts';

/** A library of the account, which our website calls a workspace. */
export type Library = {
  id: string;
  name: string;
  personal: boolean;
  /** Where its picture is, if that is one of our own addresses. */
  pictureAt?: string;
};

const MOST = 50;
/** In characters as a person counts them, and in what they take together. */
const NAME = { characters: 80, units: 320 };

/** Two libraries have a word of their own in the addresses of our website. */
const PERSONAL = 'personal';
const INTERNAL = 'internal';
const INTERNAL_ID = '00000000-0000-0000-0000-000000000000';
const WORD = /^[\w-]{1,64}$/;

/** What an address of our website calls this library. */
export const wordOf = ({ id, personal }: Library) => {
  if (personal) return PERSONAL;
  return id === INTERNAL_ID ? INTERNAL : id;
};

export const isLibraryAt = (library: Library, word: string): boolean =>
  word === library.id || word === wordOf(library);

/**
 * What nobody can see, or what turns the text around it. A sign that only
 * chooses the form of the character before it may stay.
 */
const UNSEEN =
  /[\p{Cc}\p{Cf}\p{Cn}\p{Co}\p{Cs}\u2800]|(?!\p{Variation_Selector})\p{Default_Ignorable_Code_Point}/gu;
const characters = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** Other people write these names. Null if there is nothing left to read. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const seen = raw
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .replace(UNSEEN, '')
    .replace(/ +/g, ' ')
    .trim();
  let name = '';
  let count = 0;
  for (const { segment } of characters.segment(seen)) {
    count += 1;
    if (count > NAME.characters || name.length + segment.length > NAME.units)
      break;
    name += segment;
  }
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(name) ? name.trim() : null;
}

function readLibrary(row: unknown): Library | null {
  const { id, name, personal, deleted, access_type, avatar_url, pictureAt } =
    (row ?? {}) as Record<string, unknown>;
  // A guest sees one board there, and not the library.
  if (deleted || access_type === 'guest') return null;
  const clean = cleanName(name);
  if (!clean || typeof id !== 'string' || !WORD.test(id)) return null;
  if (id === PERSONAL || id === INTERNAL) return null;
  // The account calls it `avatar_url`, and the file of this app `pictureAt`.
  const picture = pictureAddress(avatar_url ?? pictureAt);
  const library = {
    ...{ id, name: clean, personal: personal === true },
    ...(picture && { pictureAt: picture }),
  };
  const word = wordOf(library);
  // "docs" or "logout" would lead to something else on the website.
  const place = placeOf(barAddress('platform', word));
  return place?.app === 'platform' && place.workspace === word ? library : null;
}

/**
 * The libraries in an answer of the account, or in the file of this app. Null
 * without any: everybody has one, so that is no answer.
 */
export function readLibraries(rows: unknown): Library[] | null {
  if (!Array.isArray(rows)) return null;
  const found = new Map<string, Library>();
  for (const row of rows) {
    const library = readLibrary(row);
    if (library && !found.has(wordOf(library)))
      found.set(wordOf(library), library);
  }
  const personal = found.get(PERSONAL);
  found.delete(PERSONAL);
  const all = [...(personal ? [personal] : []), ...found.values()];
  return all.length > 0 ? all.slice(0, MOST) : null;
}

/** The app of this page in the library, or Home if the app has none there. */
export function libraryAddress(library: Library, pageUrl: string): string {
  const word = wordOf(library);
  const app = barAppAt(pageUrl);
  const address = isWebItem(app) ? barAddress(app, word) : '';
  return placeOf(address)?.workspace === word
    ? address
    : barAddress('platform', word);
}
