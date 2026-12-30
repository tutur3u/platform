// Mirrors apps/mobile/lib/features/calendar/utils/calendar_description_content.dart, as plain text

const HAS_TAG = /<\/?[a-z][\w-]*(?:\s[^>]*|\/?)>/iu;
const HIDDEN =
  /<(script|style|iframe|object|template|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/giu;
const LINK = /<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a\s*>/giu;
const BLOCK_END =
  /<\/(?:p|div|section|h[1-6]|ul|ol|li|tr|pre|blockquote)\s*>/giu;

const entities: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decode(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/giu,
    (whole, decimal?: string, hex?: string, name?: string) => {
      if (name) return entities[name.toLowerCase()] ?? whole;
      const code = decimal
        ? Number.parseInt(decimal, 10)
        : Number.parseInt(hex ?? '', 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
  );
}

/** Readable text of a description that a calendar provider sent as HTML. */
export function calendarDescriptionText(source: string): string {
  if (!HAS_TAG.test(source)) return source.trim();
  const text = source
    .replace(HIDDEN, '')
    .replace(LINK, (_, _quote, href: string, label: string) => {
      const shown = label.replace(/<[^>]*>/gu, '').trim();
      return !/^https?:/iu.test(href) || shown === href || shown === ''
        ? shown || href
        : `${shown} (${href})`;
    })
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<li\b[^>]*>/giu, '- ')
    .replace(BLOCK_END, '\n')
    .replace(/<\/?[a-z][^>]*>/giu, '');
  return decode(text)
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}
