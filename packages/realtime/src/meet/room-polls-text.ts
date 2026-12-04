/** A poll phrase with Unicode-normalized, collapsed whitespace. */
export const normalizedPhrase = (text: string) =>
  text.normalize('NFC').trim().replace(/\s+/gu, ' ');

/** The key two poll labels or word-cloud words share when they match. */
export function wordKey(text: string) {
  return normalizedPhrase(text).normalize('NFKC').toLowerCase();
}
