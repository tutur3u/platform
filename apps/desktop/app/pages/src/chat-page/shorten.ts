import { type PageFilters, PAGE_TEXT } from './types';

/** The start of a text, never half a character. A search for the start finds everything the whole text finds. */
const start = (text: string) => text.slice(0, PAGE_TEXT).replace(/[\uD800-\uDBFF]$/, '').trimEnd();

/**
 * A search can be longer than a page may send. It must not stop the question, so it is shortened and says so with `cut`:
 * by the browser before the chip shows it, and by the server for whatever arrives.
 */
export function shorten<T extends PageFilters>(filters: T): T {
  const { q, f } = filters;
  const long = (text?: string): text is string => text !== undefined && text.length > PAGE_TEXT;
  const fields = Object.entries(f ?? {});
  if (!long(q) && !fields.some(([, { text }]) => long(text))) return filters;
  return {
    ...filters, cut: true, ...(long(q) ? { q: start(q) } : {}),
    ...(f ? { f: Object.fromEntries(fields.map(([key, value]) => [key, long(value.text) ? { ...value, text: start(value.text) } : value])) } : {}),
  };
}
