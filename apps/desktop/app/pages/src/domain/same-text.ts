/**
 * One form for text that reads the same: "Đà Nẵng" can be stored with its accents joined to the
 * letters or apart, and SQLite knows neither that nor capitals outside English.
 */
export const plainText = (text: string) => text.normalize('NFC').toLowerCase();

export const sameText = (a: string, b: string) => plainText(a) === plainText(b);

const OTHER = /[^\p{ASCII}]+/gu;
/** Whether SQLite's own comparison is not enough for this text. */
export const beyondEnglish = (text: string) => text.search(OTHER) >= 0;

/**
 * A LIKE pattern, with `\` as escape, for texts that read the same as this one. Letters outside
 * English match anything in it: when `beyondEnglish` says so, compare what it finds in code as well.
 */
export const likeText = (text: string) => plainText(text).replace(/[\\%_]/g, '\\$&').replace(OTHER, '%');
