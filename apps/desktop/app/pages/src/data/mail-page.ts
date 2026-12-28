import { BLOCKS } from './mail-styles';

/** Nothing inside of these is shown as it stands, so one that never ends takes the rest of the page along. */
const INSIDE = new Map(['script', 'style', 'title', 'textarea', 'iframe', 'object', 'svg', 'template', 'noembed', 'noframes', 'xmp'].map((kind) =>
  [kind, { close: new RegExp(`</${kind}(?=[\\s/>])`, 'gi'), again: new RegExp(`<${kind}[\\s>]`, 'i') }] as const));

/**
 * A page with what the parser reads in another way than a browser does, written so that both agree. A remark can end in `--!>`,
 * `<![CDATA[` is one that ends at the next `>`, and what stands behind the end of a page still belongs to it. Its `>` stays, as that can end something else.
 */
export const asBrowsers = (page: string) => page.replaceAll('--!>', '-->').replaceAll('<![CDATA[', '<!CDATA[').replace(/<\/(?:body|html)(?:[\s/][^<>]*)?>/gi, '</x-end>');

/** Whether a quoted value took a part of the page along, because an earlier quote was left open: it holds the end of one tag and the start of another, or goes on where none can. */
function swallows(value: string, behind = '>') {
  const end = value.indexOf('>');
  return end >= 0 && (/<[/!a-z]/i.test(value.slice(end)) || !/[\s/>]/.test(behind));
}

/** Where the remark, the tag or the element begins that never ends, or the length of the page. `odd`: something was left open and ends at the sign of a later one, so words are missing. */
export function openEnd(page: string): { at: number; odd: boolean } {
  const sign = /<!--(-?>)?|<[!?]|<(\/?)([a-z][^\s/>]*)/gi;
  const value = /[^>=]*(?:(>)|=\s*(["']?))/y;
  let odd = false;
  /** Behind the next `what`, or 0 when there is none. */
  const behind = (what: string, from: number) => { const at = page.indexOf(what, from); return at < 0 ? 0 : at + what.length; };
  const tag = (from: number) => {
    for (value.lastIndex = from; ;) {
      const found = value.exec(page);
      if (!found) return 0;
      odd ||= found[0].includes('<');
      if (found[1]) return value.lastIndex;
      if (!found[2]) continue;
      const start = value.lastIndex, end = behind(found[2], start);
      if (!end) return 0;
      odd ||= swallows(page.slice(start, end), page[end]);
      value.lastIndex = end;
    }
  };
  for (let found = sign.exec(page); found; found = sign.exec(page)) {
    const [all, short, closes, name = ''] = found;
    let next = short ? sign.lastIndex : all === '<!--' ? behind('-->', sign.lastIndex) : name ? tag(sign.lastIndex) : behind('>', sign.lastIndex);
    if (next && all === '<!--') odd ||= page.slice(sign.lastIndex, next - 3).includes('<!--');
    const kind = name.toLowerCase();
    const inside = closes ? undefined : INSIDE.get(kind);
    if (next && inside && !(kind === 'svg' && page[next - 2] === '/')) {
      const { close, again } = inside;
      close.lastIndex = next;
      const start = next;
      next = close.exec(page)?.index ?? 0;
      // The others can stand in each other.
      if (next && !/^(?:object|svg|template)$/.test(kind)) odd ||= again.test(page.slice(start, next));
    }
    if (!next) return { at: found.index, odd };
    sign.lastIndex = next;
  }
  return { at: page.length, odd };
}

/** The words of a part that a browser may not show either. Its signs go, and what they kept apart stands in lines of its own. */
export const bareWords = (part: string) => part.replace(/^<!--/, '').replace(/<(?:\/?([a-z][a-z0-9:-]{0,30})(?=[\s/>])[^<>]*>)?/gi, (all, name?: string) =>
  !name ? '&lt;' : BLOCKS.has(name.toUpperCase()) || /^br$/i.test(name) ? '<br>' : /^t[dh]$/i.test(name) ? ' ' : '')
  // The sign that was left open itself.
  .replace(/^&lt;/, '');
