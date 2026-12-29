/**
 * Normalizes text for case- and diacritic-insensitive search across English
 * and Vietnamese (stripping combining marks and folding `đ`/`Đ` to `d`).
 */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

export function matchesSearchQuery(
  fields: string | readonly (string | null | undefined)[],
  query: string
): boolean {
  const needle = normalizeSearchText(query);
  if (!needle) return true;
  if (typeof fields === 'string')
    return normalizeSearchText(fields).includes(needle);
  return fields.some(
    (field) => field != null && normalizeSearchText(field).includes(needle)
  );
}
