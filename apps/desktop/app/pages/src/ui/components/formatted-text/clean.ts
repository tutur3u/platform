/** A colour and nothing else. Anything more could name a picture on the internet. */
const COLOUR =
  /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([\d\s.,%/]+\)|okl(?:ch|ab)\([\d\s.,%/-]+\)|var\(--[\w-]+\)|[a-z]{3,30})$/i;
export const colour = (value: unknown) =>
  typeof value === 'string' && COLOUR.test(value.trim()) ? value.trim() : null;

/** Characters that a browser skips in an address, so they can hide a scheme. */
// oxlint-disable-next-line no-control-regex -- those are the ones looked for
const SKIPPED = /[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\u2028\u2029\ufeff]/g;
/** An address without a scheme is a website; the editor adds https by itself. */
export function mayLink(address: unknown): boolean {
  if (typeof address !== 'string') return false;
  const plain = address.replace(SKIPPED, '');
  return /^[a-z][a-z0-9+.-]*:/i.test(plain)
    ? /^(?:https?:\/\/|mailto:)/i.test(plain)
    : plain !== '' && !/^[/\\#?]/.test(plain);
}
/** With its scheme, as it is stored. */
export const isWhole = (address: unknown): address is string =>
  typeof address === 'string' &&
  address.length <= 2_048 &&
  /^(?:https?:\/\/[^\s]+|mailto:[^\s]+)$/i.test(address);
/** The app lets nothing but https out of its pages, and no name or password with it. */
export function opens(address: unknown): address is string {
  if (!isWhole(address) || !URL.canParse(address)) return false;
  const { protocol, username, password } = new URL(address);
  return protocol === 'https:' && !username && !password;
}

/** What goes with everything in it. */
const GONE = new Set([
  'SCRIPT',
  'STYLE',
  'LINK',
  'META',
  'BASE',
  'TITLE',
  'TEMPLATE',
  'NOSCRIPT',
  'IFRAME',
  'FRAME',
  'FRAMESET',
  'OBJECT',
  'EMBED',
  'APPLET',
  'PORTAL',
  'IMG',
  'PICTURE',
  'SOURCE',
  'VIDEO',
  'AUDIO',
  'TRACK',
  'CANVAS',
  'MAP',
  'SVG',
  'MATH',
  'INPUT',
  'BUTTON',
  'SELECT',
  'TEXTAREA',
  'DIALOG',
]);
const COUNTED = new Set(['colspan', 'rowspan', 'start']);
const NAMED: Record<string, RegExp> = {
  'data-type': /^(?:taskList|taskItem|details|detailsContent)$/,
  'data-checked': /^(?:true|false|indeterminate)?$/,
  'data-heading-level': /^[1-3]$/,
  'data-pm-slice': /^[\d\w\s"'[\]{}:,.-]{0,2000}$/,
};
const LISTED = new Set(['UL', 'OL']);

function keeps(element: Element, name: string, value: string): boolean {
  if (name === 'href') return element.tagName === 'A' && mayLink(value);
  if (name === 'open') return element.tagName === 'DETAILS';
  if (COUNTED.has(name))
    return (
      /^\d{1,3}$/.test(value) ||
      (name === 'start' &&
        LISTED.has(element.tagName) &&
        /^\d{1,9}$/.test(value))
    );
  // The language of a piece of code.
  if (name === 'class')
    return element.tagName === 'CODE' && /^language-[\w+#-]{1,40}$/.test(value);
  return NAMED[name]?.test(value) ?? false;
}

/**
 * Text from outside, with its headings, lists, tables and links, and without everything that loads, runs or
 * brings a look of its own. It is read in a document that is on no screen, where nothing loads either.
 */
export function cleanPasted(html: string): string {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  for (const element of body.querySelectorAll('*')) {
    if (GONE.has(element.tagName.toUpperCase())) {
      element.remove();
      continue;
    }
    // Bold and italic are often only a look there. They mean something, so they stay.
    const { fontWeight = '', fontStyle = '' } =
      (element as HTMLElement).style ?? {};
    // The names are a list of their own, so none is skipped while others are removed.
    for (const name of element.getAttributeNames())
      if (!keeps(element, name.toLowerCase(), element.getAttribute(name) ?? ''))
        element.removeAttribute(name);
    if (element.tagName !== 'SPAN') continue;
    for (const [has, tag] of [
      [/^(?:bold|bolder|[6-9]00)$/.test(fontWeight), 'strong'],
      [fontStyle === 'italic', 'em'],
    ] as const) {
      if (!has) continue;
      const around = body.ownerDocument.createElement(tag);
      around.append(...element.childNodes);
      element.append(around);
    }
  }
  return body.innerHTML;
}
