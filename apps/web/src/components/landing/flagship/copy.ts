import type en from '../../../../messages/en.json';

export type Copy = typeof en.flagship;
export type Locale = 'en' | 'vi';

export function escapeText(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// Translation values enter the static document as text or quoted attributes.
export function escapeCopy(messages: Copy) {
  return Object.fromEntries(
    Object.entries(messages).map(([key, value]) => [key, escapeText(value)])
  ) as Copy;
}

/** Leaves the notes and the indentation of a stylesheet out of the document. */
export function compact(styles: string) {
  return styles
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/;\}/g, '}');
}
