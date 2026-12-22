/** Case- and accent-insensitive, so "cai dat" finds "cài đặt". */
export const foldSearch = (value: string) =>
  value.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * A query matches when it starts a word run in the texts ("sao lu" finds "sao lưu"), or when
 * each of its words is a whole word there in any order ("export backup"). Plain substrings are
 * too loose for Vietnamese: "chi phi" would otherwise match "chỉnh" and "phím".
 */
export const matchesSearch = (query: string, ...texts: string[]) => {
  const folded = foldSearch(query);
  if (!folded) return true;
  const haystack = ` ${foldSearch(texts.join(' '))}`;
  if (haystack.includes(` ${folded}`)) return true;
  const words = new Set(haystack.split(' '));
  return folded.split(' ').every((term) => words.has(term));
};
