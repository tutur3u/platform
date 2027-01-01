/** Kinds of the file that iPhones save photos in. */
const HEIC = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'];

/** Whether the file really is one. Its name doesn't count. */
export function isHeic(bytes: Uint8Array): boolean {
  const letters = String.fromCharCode(...bytes.subarray(4, 12));
  return letters.startsWith('ftyp') && HEIC.includes(letters.slice(4));
}

/** What the app answers when the page gives it such a photo. */
export type Converted =
  | { bytes: Uint8Array }
  | { why: 'too-many-pixels' | 'unreadable' };
