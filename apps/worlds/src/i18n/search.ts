/** Lowercases and strips diacritics so "hoi truong" matches "Hội trường". */
export function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

/** True when every whitespace-separated query term appears in the fields. */
export function matchesSearch(query: string, ...fields: string[]): boolean {
  const terms = normalizeSearch(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = normalizeSearch(fields.join(' '));
  return terms.every((term) => haystack.includes(term));
}
