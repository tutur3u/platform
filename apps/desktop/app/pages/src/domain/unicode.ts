/** No letter carries this many marks. Vietnamese has at most two. */
const MANY_MARKS = /(\p{M}{8})\p{M}+/gu;

/**
 * `normalize` for text a person or a file brings. It sorts the accent marks after a letter, which takes time by the
 * square of their number, so a few letters with thousands of marks would stop Lumen. Runs of marks are cut first.
 */
export const normalized = (text: string, form: 'NFC' | 'NFD' | 'NFKC' | 'NFKD' = 'NFC') => text.replace(MANY_MARKS, '$1').normalize(form);
