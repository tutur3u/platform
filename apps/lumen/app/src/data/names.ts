/** Shorter names, such as "Lan", are part of too many other words to look for anywhere in a text. */
export const NAME_MIN = 5;

/** One spelling for the same letters: "ạ" can be saved as one character or as several. */
export const plainName = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').toLocaleLowerCase();
/** A model sees only the beginning of a long title, so that much of it counts as the name. */
const NAME_MAX = 100;
/** Scripts that put no space between words, where a whole word cannot be told apart. */
const UNSPACED = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]{2,}$/u;

/** Finds a text that has one of the names in it. A short name counts only when asked for, and as a whole word where words are apart. */
export function namedIn(names: string[], short: boolean) {
  const wanted = [...new Set(names.map((name) => plainName(name).trim().slice(0, NAME_MAX).trim()).filter(Boolean))];
  const within = (name: string) => name.length >= NAME_MIN || (short && UNSPACED.test(name));
  const long = wanted.filter(within);
  const words = short ? wanted.filter((name) => !within(name))
    .map((name) => new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}\\p{M}])`, 'u')) : [];
  return (text: string) => {
    const plain = plainName(text);
    return long.some((name) => plain.includes(name)) || words.some((word) => word.test(plain));
  };
}
