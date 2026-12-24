import { BLOCKS } from './mail-styles';

/** Nothing inside of these is shown as it stands, so one that never ends takes the rest of the page along. */
const INSIDE = /^(?:script|style|title|textarea|iframe|noembed|noframes|xmp)$/;

/** These hold tags and remarks as the rest of a page does. */
const HOLDS_TAGS = /^(?:object|svg|template)$/;

/**
 * A page with what the parser reads in another way than a browser does, written so that both agree. `<![CDATA[` is a remark that ends at the
 * next `>`, and what stands behind the end of a page still belongs to it, whatever else is written in that end.
 */
export const asBrowsers = (page: string) => page.replaceAll('<![CDATA[', '<!CDATA[').replace(/<\/(?:body|html)(?=[\s/>])/gi, '</x-end');

/** Whether a quoted value took a part of the page along, because an earlier quote was left open: it holds the end of one tag and the start of another, or goes on where none can. */
function swallows(value: string, behind = '>') {
  const end = value.indexOf('>');
  return end >= 0 && (/<[/!a-z]/i.test(value.slice(end)) || !/[\s/>]/.test(behind));
}

export interface Scanned {
  /** Where the remark, the tag or the element begins that never ends, or the length of the page. */
  at: number;
  /** Something was left open and ends at the sign of a later one, so words are missing. */
  odd: boolean;
  /** The page up to `at`, for the parser. It ends a tag at the first `>`, also in a quoted value, and a remark not where a browser does. So the end of an element has only its name here, and a remark is empty. */
  text: string;
  /** What stands in each <style> that a browser would use: none in a remark, in a quoted value or in the words of another element. */
  styles: string[];
}

/** Goes through a page as a browser does. */
export function openEnd(page: string): Scanned {
  const sign = /<!--(-?>)?|<[!?]|<(\/?)([a-z][^\s/>]*)/gi;
  // A tag as a browser reads it: a sign `=` in front of a name belongs to the name, and quotes count only right behind the one after a name.
  const value = /[\s/]*(?:(>)|=?[^\s/>=]*(?:\s*=\s*(?:(["'])|[^\s>"'][^\s>]*)?)?)/y;
  // Searched from behind the start of a remark, so the lines of that start are no part of its end: `<!--!>` ends nothing.
  const over = /--!?>/g;
  let odd = false;
  /** An element that holds tags and has not ended yet. */
  let within: { kind: string; at: number } | undefined;
  const styles: string[] = [];
  const changes: { from: number; to: number; text: string }[] = [];
  const scanned = (at: number): Scanned => {
    let [text, from] = ['', 0];
    for (const change of changes) {
      if (change.to > at) break;
      text += page.slice(from, change.from) + change.text;
      from = change.to;
    }
    return { at, odd, text: text + page.slice(from, at), styles };
  };
  /** Behind the next `what`, or 0 when there is none. */
  const behind = (what: string, from: number) => { const at = page.indexOf(what, from); return at < 0 ? 0 : at + what.length; };
  const remark = (from: number) => {
    over.lastIndex = from;
    const end = over.exec(page);
    if (!end) return 0;
    odd ||= page.slice(from, end.index).includes('<!--');
    return over.lastIndex;
  };
  const tag = (from: number) => {
    for (value.lastIndex = from; ;) {
      const found = value.exec(page);
      if (!found?.[0]) return 0;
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
    const start = sign.lastIndex;
    let next = short ? start : all === '<!--' ? remark(start) : name ? tag(start) : behind('>', start);
    if (!next) return scanned(within?.at ?? found.index);
    const kind = name.toLowerCase();
    // The parser goes on behind `<!>` as if it had not ended.
    if (all.startsWith('<!--') || (!name && next === start + 1)) changes.push({ from: found.index, to: next, text: '<!-- -->' });
    else if (closes) {
      if (next - 1 > start) changes.push({ from: start, to: next - 1, text: '' });
      if (kind === within?.kind) within = undefined;
    } else if (HOLDS_TAGS.test(kind)) {
      if (!within && !(kind === 'svg' && page[next - 2] === '/')) within = { kind, at: found.index };
    } else if (INSIDE.test(kind) && !(within && page[next - 2] === '/')) {
      const close = new RegExp(`</${kind}(?=[\\s/>])`, 'gi');
      close.lastIndex = next;
      const from = next;
      next = close.exec(page)?.index ?? 0;
      if (!next) return scanned(within?.at ?? found.index);
      if (kind === 'style' && within?.kind !== 'template') styles.push(page.slice(from, next));
      odd ||= new RegExp(`<${kind}[\\s>]`, 'i').test(page.slice(from, next));
    }
    sign.lastIndex = next;
  }
  return scanned(within?.at ?? page.length);
}

/** The words of a part that a browser may not show either. Its signs go, and what they kept apart stands in lines of its own. */
export const bareWords = (part: string) => part.replace(/^<!--/, '').replace(/<(?:\/?([a-z][a-z0-9:-]{0,30})(?=[\s/>])[^<>]*>)?/gi, (all, name?: string) =>
  !name ? '&lt;' : BLOCKS.has(name.toUpperCase()) || /^br$/i.test(name) ? '<br>' : /^t[dh]$/i.test(name) ? ' ' : '')
  // The sign that was left open itself.
  .replace(/^&lt;/, '');
