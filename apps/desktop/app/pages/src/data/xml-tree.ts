import { LumenError } from '../errors';
import { RAW_MAX_TEXT } from './raw-types';

/** One tag. Programs choose their own prefixes, so names are kept without them. Of two attributes with one name, the first counts. */
export interface Tag { readonly name: string; readonly attributes: ReadonlyMap<string, string>; readonly inside: Node[]; /** On the first tag, when the text goes on behind what was read. */ cut?: boolean }
export type Node = Tag | string;

const LIMITS = {
  /** Deeper than any program goes, and far from where walking through it would end the process. */
  depth: 300,
  tags: 2_000_000,
  /** Several times what is kept of a file. Behind it nothing is read. */
  text: RAW_MAX_TEXT * 5,
} as const;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** The names every web page knows. A book may use them too. The first stands for 160. */
const LATIN = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ');
export const PAGE_ENTITIES: Record<string, string> = {
  ...ENTITIES, ...Object.fromEntries(LATIN.map((name, at) => [name, String.fromCharCode(160 + at)])),
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', bull: '•', hellip: '…', euro: '€', trade: '™', dagger: '†', prime: '′', rarr: '→', larr: '←', minus: '−', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '', zwj: '', OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š',
};

/** Only the names above and numbers. What a file defines itself is never filled in, so it cannot grow or name another file. */
const decode = (text: string, names: Record<string, string>) => !text.includes('&') ? text : text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{1,10}));/gi, (whole, ten?: string, sixteen?: string, name?: string) => {
  if (name) return Object.hasOwn(names, name) ? names[name]! : whole;
  const code = ten ? Number(ten) : Number.parseInt(sixteen!, 16);
  return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)) ? String.fromCodePoint(code) : '';
});

/** The text of a part in the characters it names itself. Without a name it is UTF-8. */
export function decodePart(bytes: Uint8Array) {
  const [first, second] = bytes;
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  const label = first === 0xff && second === 0xfe ? 'utf-16le' : first === 0xfe && second === 0xff ? 'utf-16be' : /^\s*<\?xml[^>]*?encoding\s*=\s*["']([\w.:-]+)["']/.exec(start)?.[1] ?? 'utf-8';
  // A part that can be read as the plain letters above is not in UTF-16, whatever it says.
  if (/^utf-?16/i.test(label) && first !== 0xff && first !== 0xfe) return new TextDecoder().decode(bytes);
  try { return new TextDecoder(label).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

/** Whether the row was used and can go. `around` begins with the first tag of the file. */
export type TakeRow = (row: Tag, around: readonly Tag[]) => boolean;

const TAG = /<(\/?)([^\s/>"'=<!?]+)((?:\s+[^\s=/>"'<]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>]+))?)*)\s*(\/?)>/y;
const ATTRIBUTE = /([^\s=/>"'<]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g;
/** Tags of a web page that never hold anything, also when nothing closes them. */
const ALONE = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
/** What ends when another tag of a page begins, so that nobody has to close it. */
const ENDS = new Map<string, ReadonlySet<string>>([
  ...['address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul'].map((name) => [name, new Set(['p'])] as const),
  ['li', new Set(['p', 'li'])], ['dt', new Set(['p', 'dt', 'dd'])], ['dd', new Set(['p', 'dt', 'dd'])],
  ['td', new Set(['p', 'td', 'th'])], ['th', new Set(['p', 'td', 'th'])], ['tr', new Set(['p', 'td', 'th', 'tr'])],
  ...['tbody', 'tfoot'].map((name) => [name, new Set(['p', 'td', 'th', 'tr', 'thead', 'tbody'])] as const),
]);
/** Most tags of a large table have neither, and each of its own would take memory. */
const NO_ATTRIBUTES = new Map<string, string>(), NOTHING: Node[] = [];
const local = (name: string) => name.slice(name.indexOf(':') + 1);

let last: { of?: Element; found: Map<string, string> } = { found: NO_ATTRIBUTES };
/** A large sheet has a million of these. So the attributes stay as they were written until somebody asks, and only the last answer is kept. */
class Element implements Tag {
  cut?: boolean;
  constructor(readonly name: string, private readonly written: string, readonly inside: Node[], private readonly page: boolean) {}
  get attributes(): ReadonlyMap<string, string> {
    if (!this.written) return NO_ATTRIBUTES;
    if (last.of === this) return last.found;
    const found = new Map<string, string>();
    for (const [, key, double, single, bare] of this.written.matchAll(ATTRIBUTE)) {
      if (key!.startsWith('xmlns')) continue;
      const own = this.page ? local(key!).toLowerCase() : local(key!);
      if (!found.has(own)) found.set(own, decode(double ?? single ?? bare ?? '', this.page ? PAGE_ENTITIES : ENTITIES));
    }
    last = { of: this, found };
    return found;
  }
}

/**
 * Reads XML into plain objects. Nothing in it runs or is fetched, and what it says about itself before the first tag is passed over.
 * `page`: a web page inside a book, where people leave tags open. Anything else that is not well formed is refused.
 * `without`: tags whose content nobody asks for. It does not count towards the limits, and only a dot tells that there were words.
 * `rows`: gets every row of a table when it ends, with the tags around it. One it says it has used is not kept, so a sheet can be as long as it likes.
 */
export function readXml(source: string, { page = false, rows, without }: { page?: boolean; rows?: TakeRow; without?: (tag: Tag) => boolean } = {}): Tag {
  const names = page ? PAGE_ENTITIES : ENTITIES;
  const broken = () => new LumenError('data_file_invalid');
  const top: Tag = new Element('', '', [], page);
  const open = [top];
  /** The first tag of a page stays open to its end, so nothing that follows it is lost. */
  const least = page ? 2 : 1;
  /** The same few names stand in every row. */
  const short = new Map<string, string>();
  let at = 0, tags = 0, text = 0;
  /** Where the outermost open row began, and what had been counted before it. */
  let row: { depth: number; tags: number; text: number } | undefined;
  /** The outermost open tag whose content is not kept, and how deep it stands. */
  let passed: { tag: Tag; depth: number } | undefined;
  const add = (words: string) => {
    if (!words) return;
    if (passed) { if (!passed.tag.inside.length && words.trim()) passed.tag.inside.push('.'); return; }
    // Between a million rows also the spaces of a neat file add up.
    if (rows && !row && open.at(-1)!.name.startsWith('table') && !words.trim()) return;
    text += words.length;
    open.at(-1)!.inside.push(words);
  };
  /** Where the next thing begins, behind something that ends with `mark`. */
  const after = (mark: string) => {
    const end = source.indexOf(mark, at);
    if (end < 0) throw broken();
    return end + mark.length;
  };
  while (at < source.length && text < LIMITS.text) {
    const next = source.indexOf('<', at);
    if (next !== at) {
      add(decode(source.slice(at, next < 0 ? undefined : next), names));
      if (next < 0) break;
      at = next;
    }
    if (source.startsWith('<!--', at)) at = after('-->');
    else if (source.startsWith('<![CDATA[', at)) { const end = after(']]>'); add(source.slice(at + 9, end - 3)); at = end; }
    else if (source.startsWith('<?', at)) at = after('?>');
    else if (source.startsWith('<!', at)) {
      // Its own definitions stand in brackets, and may hold a ">".
      const end = after('>');
      const inner = source.slice(at, end).indexOf('[');
      if (inner >= 0) { at += inner; at = after(']'); while (source[at] !== '>' && /\s/.test(source[at] ?? 'x')) at += 1; if (source[at] !== '>') at = after('>'); else at += 1; } else at = end;
    } else {
      TAG.lastIndex = at;
      const found = TAG.exec(source);
      if (!found) {
        if (!page) throw broken();
        add('<');
        at += 1;
        continue;
      }
      at = TAG.lastIndex;
      const [, closes, whole, rest, alone] = found;
      let name = short.get(whole!);
      if (name === undefined) short.set(whole!, name = page ? local(whole!).toLowerCase() : local(whole!));
      if (closes) {
        if (open.at(-1)!.name === name && open.length > least) {
          const ended = open.pop()!;
          if (passed) { if (open.length === passed.depth) passed = undefined; continue; }
          if (row?.depth !== open.length) continue;
          if (rows!(ended, open.slice(1))) { open.at(-1)!.inside.pop(); ({ tags, text } = row); }
          row = undefined;
        }
        else if (!page) throw broken();
        else { const from = open.findLastIndex((tag, index) => index >= least && tag.name === name); if (from > 0) open.length = from; }
        continue;
      }
      if (passed) { if (!alone) { if (open.length >= LIMITS.depth) throw broken(); open.push(new Element(name, '', NOTHING, page)); } continue; }
      if (page) for (const ends = ENDS.get(name); open.length > least && ends?.has(open.at(-1)!.name);) open.pop();
      if (rows && !row && !alone && name === 'table-row') row = { depth: open.length, tags, text };
      if (++tags > LIMITS.tags) throw new LumenError('data_file_heavy', 413);
      const leaf = Boolean(alone) || (page && ALONE.has(name));
      const tag: Tag = new Element(name, rest!, leaf ? NOTHING : [], page);
      open.at(-1)!.inside.push(tag);
      if (leaf) {
        if (rows && !row && name === 'table-row' && rows(tag, open.slice(1))) { open.at(-1)!.inside.pop(); tags -= 1; }
        continue;
      }
      // In a page somebody forgot to close something, again and again. What follows then stands beside it.
      if (open.length >= LIMITS.depth) { if (page) continue; throw broken(); }
      if (!passed && without?.(tag)) passed = { tag, depth: open.length };
      open.push(tag);
    }
  }
  const root = top.inside.find((item) => typeof item !== 'string');
  if (!root || (!page && text < LIMITS.text && open.length > 1)) throw broken();
  (root as Tag).cut = at < source.length && text >= LIMITS.text;
  return root as Tag;
}

export const tagsIn = (tag: Tag | undefined, name?: string) => (tag?.inside.filter((item) => typeof item !== 'string' && (!name || item.name === name)) ?? []) as Tag[];
/** Follows names down from a tag, each time to the first one. */
export const down = (tag: Tag | undefined, ...names: string[]) => names.reduce<Tag | undefined>((at, name) => tagsIn(at, name)[0], tag);
export const wordsIn = (tag: Tag | undefined): string => tag?.inside.map((item) => typeof item === 'string' ? item : wordsIn(item)).join('') ?? '';
/** Every tag with one of these names, wherever it stands. */
export function* everyTag(tag: Tag | undefined, ...names: string[]): Generator<Tag> {
  for (const item of tagsIn(tag)) {
    if (names.includes(item.name)) yield item;
    yield* everyTag(item, ...names);
  }
}
