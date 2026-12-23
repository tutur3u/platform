const STOP = new Set([
  'and', 'are', 'but', 'for', 'from', 'has', 'have', 'into', 'its', 'not', 'of', 'the', 'this', 'that', 'with', 'was', 'were', 'you', 'your',
  'các', 'cho', 'của', 'được', 'không', 'này', 'những', 'trong', 'với', 'và', 'là', 'một',
]);

/** Distinct words of a title: letters or digits, lower case, at least three characters, no common words. */
export function titleWords(title: string): string[] {
  const words = title.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return [...new Set(words.filter((word) => word.length >= 3 && !STOP.has(word) && !/^\d{1,3}$/.test(word)))];
}
