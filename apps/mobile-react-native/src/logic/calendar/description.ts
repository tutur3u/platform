// Mirrors apps/mobile/lib/features/calendar/utils/calendar_description_content.dart, as plain text

import { letterEntities } from './letterEntities';

/** The longest description that the server stores. */
export const MAX_DESCRIPTION_LENGTH = 10_000;

/** Elements whose content is not text. */
const HIDDEN = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'template',
  'svg',
  'math',
]);

/** Elements that end a line. */
const BLOCKS = new Set([
  'p',
  'div',
  'section',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'tr',
  'pre',
  'blockquote',
]);

const entities: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};
/** The most characters between `&` and `;`. */
const MAX_ENTITY_LENGTH = 8;

const isLetter = (char: string | undefined) =>
  char !== undefined &&
  ((char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z'));
const isWordCharacter = (char: string | undefined) =>
  isLetter(char) ||
  char === '_' ||
  (char !== undefined && char >= '0' && char <= '9');
const isSpace = (char: string | undefined) =>
  char !== undefined && char.trim() === '';

function skipSpaces(text: string, from: number): number {
  let at = from;
  while (isSpace(text[at])) at += 1;
  return at;
}

const startsWith = (text: string, word: string, at: number) =>
  text.slice(at, at + word.length).toLowerCase() === word;

function decodeEntity(entity: string): string | null {
  if (!entity.startsWith('#')) {
    return letterEntities.get(entity) ?? entities[entity.toLowerCase()] ?? null;
  }
  const isHex = entity[1] === 'x' || entity[1] === 'X';
  const digits = entity.slice(isHex ? 2 : 1);
  if (!(isHex ? /^[0-9a-f]{1,6}$/iu : /^\d{1,7}$/u).test(digits)) return null;
  const code = Number.parseInt(digits, isHex ? 16 : 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : null;
}

function decode(text: string): string {
  const parts: string[] = [];
  let done = 0;
  for (let at = text.indexOf('&'); at !== -1; at = text.indexOf('&', at + 1)) {
    const near = text.slice(at + 1, at + 2 + MAX_ENTITY_LENGTH);
    const length = near.indexOf(';');
    const decoded = length > 0 ? decodeEntity(near.slice(0, length)) : null;
    if (decoded === null) continue;
    parts.push(text.slice(done, at), decoded);
    done = at + length + 2;
  }
  parts.push(text.slice(done));
  return parts.join('');
}

/** Drops spaces at line ends, and all but one of several empty lines. */
function tidy(text: string): string {
  const lines: string[] = [];
  const all = text.split('\n');
  all.forEach((line, index) => {
    let end = line.length;
    if (index < all.length - 1) {
      while (line[end - 1] === ' ' || line[end - 1] === '\t') end -= 1;
    }
    if (end > 0 || lines.at(-1) !== '') lines.push(line.slice(0, end));
  });
  return lines.join('\n').trim();
}

interface Href {
  readonly value: string;
  /** Where the tag's `>` is, which the address itself may contain too. */
  readonly end: number;
}

/**
 * The quoted address of a link's opening tag. Its attributes are between
 * `start` and `end`; the first one that is called `href` counts.
 */
function hrefOf(source: string, start: number, end: number): Href | null {
  let at = start;
  while (at < end) {
    if (isSpace(source[at]) || source[at] === '/') {
      at += 1;
      continue;
    }
    const nameStart = at;
    at += 1;
    while (at < end && !isSpace(source[at]) && !'/='.includes(source[at] ?? ''))
      at += 1;
    const isHref = source.slice(nameStart, at).toLowerCase() === 'href';
    at = skipSpaces(source, at);
    if (source[at] !== '=') continue;
    at = skipSpaces(source, at + 1);
    const quote = source[at];
    if (at < end && (quote === '"' || quote === "'")) {
      const close = source.indexOf(quote, at + 1);
      if (close === -1) return null;
      if (isHref) {
        const value = source.slice(at + 1, close);
        const last = close < end ? end : source.indexOf('>', close);
        if (last === -1 || value.includes('\n')) return null;
        return { value, end: last };
      }
      at = close + 1;
    } else {
      if (isHref) return null;
      while (at < end && !isSpace(source[at])) at += 1;
    }
  }
  return null;
}

/**
 * Goes through HTML once, from left to right. Every search either moves on to
 * what it found or finds nothing up to the end, and is then not repeated.
 */
class Reader {
  private readonly parts: string[] = [];
  /** Whether there was any tag. Without one the source is plain text. */
  private hasTag = false;
  private link: { readonly href: string; readonly label: string[] } | null =
    null;
  /** Elements and comments that are not closed any more after this point. */
  private readonly unclosed = new Set<string>();

  constructor(
    private readonly source: string,
    /** The source goes on, so its last element may be incomplete. */
    private readonly cut: boolean
  ) {}

  read(): string | null {
    const { source } = this;
    let done = 0;
    let at = source.indexOf('<');
    while (at !== -1) {
      const closing = source[at + 1] === '/';
      const name = at + (closing ? 2 : 1);
      const comment = source.startsWith('<!--', at)
        ? this.commentEnd(at + 2)
        : null;
      if (comment !== null) {
        this.hasTag = true;
        this.keep(source.slice(done, at));
        done = comment;
        at = source.indexOf('<', done);
        continue;
      }
      // The label of a link is shown without declarations.
      const isDeclaration = this.link !== null && source[name] === '!';
      if (!isLetter(source[name]) && !isDeclaration) {
        at = source.indexOf('<', at + 1);
        continue;
      }
      const end = source.indexOf('>', name);
      if (end === -1) break;
      this.keep(source.slice(done, at));
      done = this.tag(name, end, closing);
      at = source.indexOf('<', done);
    }
    if (!this.hasTag) return null;
    this.keep(source.slice(done, at !== -1 && this.cut ? at : undefined));
    this.endLink();
    return this.parts.join('');
  }

  /** Reads the tag whose name starts at `start`; returns where to go on. */
  private tag(start: number, end: number, closing: boolean): number {
    const { source } = this;
    let nameEnd = start;
    while (isWordCharacter(source[nameEnd])) nameEnd += 1;
    const name = source.slice(start, nameEnd).toLowerCase();
    const rest = source.slice(nameEnd, end).trim();
    while (isWordCharacter(source[nameEnd]) || source[nameEnd] === '-') {
      nameEnd += 1;
    }
    if (nameEnd === end || rest === '/' || isSpace(source[nameEnd])) {
      this.hasTag = true;
    }

    if (closing) {
      if (rest !== '') return end + 1;
      if (name === 'a') this.endLink();
      else if (BLOCKS.has(name)) this.write('\n');
      return end + 1;
    }
    if (HIDDEN.has(name)) {
      const close = this.closeOf(name, end + 1);
      if (close !== null) return close;
      return this.cut ? source.length : end + 1;
    }
    if (name === 'a' && !this.link) {
      const href = hrefOf(source, nameEnd, end);
      if (href && this.closeOf('a', href.end + 1) !== null) {
        this.link = { href: href.value, label: [] };
        return href.end + 1;
      }
    } else if (name === 'li') {
      this.write('- ');
    } else if (name === 'br' && (rest === '' || rest === '/')) {
      this.write('\n');
    }
    return end + 1;
  }

  private keep(text: string): void {
    (this.link?.label ?? this.parts).push(text);
  }

  /** What stands for a tag. The label of a link stays on one line. */
  private write(text: string): void {
    if (!this.link) this.parts.push(text);
  }

  private endLink(): void {
    if (!this.link) return;
    const { href } = this.link;
    const label = this.link.label.join('').trim();
    this.link = null;
    const isWeb = startsWith(href, 'http:', 0) || startsWith(href, 'https:', 0);
    this.parts.push(
      isWeb && label !== '' && label !== href
        ? `${label} (${href})`
        : label || href
    );
  }

  /** Where the text goes on after a comment, or null when it has no end. */
  private commentEnd(from: number): number | null {
    if (this.unclosed.has('!--')) return null;
    const end = this.source.indexOf('-->', from);
    if (end !== -1) return end + 3;
    if (this.cut) return this.source.length;
    this.unclosed.add('!--');
    return null;
  }

  /** Where the text goes on after the end of an element, or null without one. */
  private closeOf(name: string, from: number): number | null {
    const { source } = this;
    if (this.unclosed.has(name)) return null;
    let at = source.indexOf('</', from);
    while (at !== -1) {
      let next = at + 2;
      if (startsWith(source, name, next)) {
        next = skipSpaces(source, next + name.length);
        if (source[next] === '>') return next + 1;
      }
      at = source.indexOf('</', next);
    }
    this.unclosed.add(name);
    return null;
  }
}

/** Readable text of a description that a calendar provider sent as HTML. */
export function plainTextOf(source: string, cut = false): string {
  const text = new Reader(source, cut).read();
  return text === null ? source.trim() : tidy(decode(text));
}

/** `plainTextOf` for as much as the server stores; `…` marks the rest. */
export function calendarDescriptionText(source: string): string {
  if (source.length <= MAX_DESCRIPTION_LENGTH) return plainTextOf(source);
  const last = source.charCodeAt(MAX_DESCRIPTION_LENGTH - 1);
  // Half of a character is not shown.
  const isHalf = last >= 0xd800 && last <= 0xdbff;
  let start = source.slice(0, MAX_DESCRIPTION_LENGTH - (isHalf ? 1 : 0));
  // Nor does the beginning of a tag that has no name yet.
  if (start.endsWith('</')) start = start.slice(0, -2);
  else if (start.endsWith('<')) start = start.slice(0, -1);
  return `${plainTextOf(start, true)}…`;
}
