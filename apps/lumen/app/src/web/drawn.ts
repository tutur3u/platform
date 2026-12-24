import type { Link, Nodes, Parents } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

/** What Lumen draws Markdown with, so an address is read here exactly as it is read there. */
const parsed = (text: string) => fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });

/** Without one of these no text has an address that can be pressed. */
const MAYBE = /:\/\/|www\.|\]\(|\]:|[&\\<]/i;
/** Longer than any answer. Reading one with many brackets takes long. */
const MOST = 60_000;
const ROUNDS = 6;
/** A line of lists or quotes inside each other, deeper than anyone writes. The parser takes seconds for it or gives up, and nothing could draw it. */
const DEEP = /^(?:[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]|>)){101}/m;

/** The parser reads on from every "<" to the end of its part of the text, so many of them in a long one take minutes. */
const MOST_TAGS = 4_000_000;
const crowded = (text: string) => text.split(/\n[ \t]*\n/).reduce((work, part) => work + (part.split('<').length - 1) * part.length, 0) > MOST_TAGS;

/** Between "https:" and a site: strokes of either kind, and a tab or a new line as HTML writes it, which a browser drops. */
const GAP = String.raw`(?:[\\/]|&(?:#0*(?:9|10|13)|#x0*[9ad]|tab|newline);?)`;
const DOT = String.raw`(?:[.\u3002\uff0e\uff61]|%2e)`;
const SITE = String.raw`(?=[\p{L}\p{N}%._~:-]{0,250}@|[\p{L}\p{N}-]{1,63}${DOT}[\p{L}\p{N}%])`;
const LOOSE = new RegExp(String.raw`(https?):(?:${GAP}+|${SITE})|(?<=[=("'<])${GAP}{2,}${SITE}`, 'iu');
const WHOLE = /[a-z][a-z\d+.-]{0,30}:\/\//i;
/**
 * A text in which "https:/a.b", "https:a.b" and "https:\\a.b" are written in full, and so is "//a.b" where HTML or a link has
 * its address. A browser takes them all for one. What stands inside a longer address belongs to that one.
 */
export const inFull = (text: string) => text.replace(/[^\t\n\r ]+/g, (run) => {
  const found = LOOSE.exec(run);
  const whole = run.search(WHOLE);
  if (!found || (whole >= 0 && whole <= found.index)) return run;
  const rest = run.slice(found.index + found[0].length);
  return /^[.,;:!?)\]}*_'"`>|]*$/.test(rest) ? run : `${run.slice(0, found.index)}${found[1] ?? 'https'}://${rest}`;
});

interface Part { from: number; to: number; words: string }

const placeOf = (node: Nodes) => [node.position?.start.offset, node.position?.end.offset] as const;

/** An address without anything that Markdown or a browser could still make one of. */
const broken = (text: string) => inFull(text).replace(/:\/\/|www\.|[&\\<]/gi, ' ').replace(/\](?=[(:])/g, '] ');

/** A tag that only gives words a form. Any other can lead or load something, as can a comment that a browser ends sooner. */
const PLAIN_TAG = /<\/?(?!a\b)[a-z][a-z\d-]*[ \t]*\/?>/gi;
const wordsOnly = (html: string) => html.replace(/<\/?a\b[^<>]*>?/gi, '').replace(/<[^<>]*>?/g, ' ');

/** Every part that would lead somewhere else than to a known address, and the words that stay of it. */
function strangers(text: string, known: (address: string) => boolean, siteOf: (address: string) => string): Part[] {
  const found: Part[] = [];
  /** The address of a definition can stand far from its words, so none is kept. */
  const visit = (node: Nodes, around: Parents | undefined) => {
    const [from, to] = placeOf(node);
    // Each plain tag has exactly one "<". Any more of them belong to something else.
    const html = node.type === 'html' && node.value.split('<').length - 1 > (node.value.match(PLAIN_TAG)?.length ?? 0);
    if (html || node.type === 'definition' || node.type === 'image' || (node.type === 'link' && !known(node.url) && !mail(node))) {
      if (from === undefined || to === undefined) {
        // Found only after reading, so it has no place of its own.
        const [start, end] = around ? placeOf(around) : [];
        found.push({ from: start ?? 0, to: end ?? text.length, words: broken(text.slice(start ?? 0, end ?? text.length)) });
        return;
      }
      found.push({ from, to, words: node.type === 'definition' ? '' : node.type === 'image' ? node.alt ?? '' : node.type === 'link' ? wordsOf(node) : wordsOnly(text.slice(from, to)) });
      return;
    }
    if ('children' in node) for (const child of node.children) visit(child, node);
  };
  const wordsOf = (node: Link) => {
    const first = node.children[0]?.position?.start.offset;
    const last = node.children.at(-1)?.position?.end.offset;
    // An address that stands for itself becomes the name of its site.
    if (text[node.position!.start.offset!] !== '[') return siteOf(node.url);
    return first === undefined || last === undefined ? '' : text.slice(first, last);
  };
  visit(parsed(text), undefined);
  return found;
}

const mail = (node: Link) => node.children.length === 1 && node.children[0]!.type === 'text' && node.url === `mailto:${node.children[0]!.value}`;

/**
 * A text in which every address that Markdown finds is a known one. Another one leaves its words. They are read again, as
 * they can be the next address, until nothing is left.
 */
export function onlyKnown(text: string, known: (address: string) => boolean, siteOf: (address: string) => string) {
  if (!MAYBE.test(text)) return text;
  if (text.length > MOST || DEEP.test(text) || crowded(text)) return broken(text);
  try {
    return read(text, known, siteOf);
  } catch {
    // Still too much for the parser. The answer is kept, without any address.
    return broken(text);
  }
}

function read(text: string, known: (address: string) => boolean, siteOf: (address: string) => string) {
  let now = text;
  for (let round = 0; round < ROUNDS; round += 1) {
    const parts = strangers(now, known, siteOf);
    if (!parts.length) return now;
    let next = '';
    let at = 0;
    for (const { from, to, words } of parts) {
      // Two without a place of their own can stand in the same part.
      if (from < at) continue;
      next += now.slice(at, from) + words;
      at = to;
    }
    now = next + now.slice(at);
  }
  // Nobody hides one behind the other so often by accident.
  return broken(now);
}
