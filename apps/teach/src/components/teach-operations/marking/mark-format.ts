/** What a teacher typed: a mark, nothing, or a reason it cannot be saved. */
export type ParsedMark =
  | { value: number | null; error: null }
  | { value: null; error: 'above_max' | 'below_zero' | 'not_a_number' };

/** Reads a mark with a decimal comma or point. `max` null has no limits. */
export function parseMark(text: string, max: number | null): ParsedMark {
  const trimmed = text.trim();
  if (!trimmed) return { error: null, value: null };
  if (!/^-?\d{1,12}([.,]\d{1,6})?$/.test(trimmed)) {
    return { error: 'not_a_number', value: null };
  }
  const value = Number(trimmed.replace(',', '.'));
  if (max !== null && value > max) return { error: 'above_max', value: null };
  if (max !== null && value < 0) return { error: 'below_zero', value: null };
  return { error: null, value };
}

/** A mark as the reader's language writes it, without grouping. */
export function formatMark(value: number | null, locale: string) {
  if (value === null) return '';
  return locale.startsWith('vi')
    ? String(value).replace('.', ',')
    : String(value);
}

/** Text to compare in searches: case and accents do not matter. */
export function searchable(text: string) {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .trim();
}
