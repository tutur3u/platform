import type { Field, RecordData } from '../domain/fields';

/**
 * Finds out whether a record names a person as its owner or author. Only whole names count, and only where a
 * record says who it belongs to: a field or a line such as "Owner: @name", a byline, or an address on a code host.
 * A name in the middle of a sentence says nothing about ownership, so it never counts.
 *
 * Text comes from files and web pages, so reading it takes time in proportion to its length, whatever it holds: every
 * line is visited once, and an expression that searches a text has nothing in it that can repeat without a limit.
 */
export type Evidence =
  /**
   * Named as the owner or author. `at` when it was written with an @, which no ordinary word is. `doubt` when other
   * words stand beside the name, which can say the opposite: "@kim (left)".
   */
  | { kind: 'owner'; name: string; at: boolean; doubt?: true }
  /** The record itself is at an address of this person on a code host. */
  | { kind: 'address'; name: string; host: string }
  /** "by name" on a line of its own, without an @. */
  | { kind: 'byline'; name: string }
  /** Its title looks like "name/repository". */
  | { kind: 'repository'; name: string }
  /** It only contains such an address. */
  | { kind: 'link'; name: string; host: string };

const OWNER_KEY = new Set(['owner', 'owners', 'owned by', 'repo owner', 'repository owner', 'project owner', 'author', 'authors', 'written by', 'created by', 'creator', 'maintainer', 'maintainers', 'maintained by',
  'tác giả', 'chủ', 'chủ sở hữu', 'người sở hữu', 'chủ dự án', 'người viết', 'người tạo', 'viết bởi', 'tạo bởi']);
const BY = ['by', 'written by', 'created by', 'bởi', 'viết bởi', 'tạo bởi'];
/** A longer line or value is prose. */
const LINE = 400;
const VALUE = 300;
/** More words than this in one part of a list, and it is a sentence instead of a name. */
const WORDS = 4;
const HOST = '(?:www\\.|gist\\.|raw\\.)?(github\\.com|githubusercontent\\.com|gitlab\\.com|bitbucket\\.org|codeberg\\.org|huggingface\\.co)';
/** Nothing that would make the name part of a longer one: "kim" is not in "kim-lee" or "kim.lee". */
const END = '(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])';
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/**
 * Puts letters and their accent marks into one form. Sorting the marks after a letter costs the square of their
 * number, so a run keeps its first eight: no name in any language needs more.
 */
export const composed = (text: string) => text.replace(/(\p{M}{8})\p{M}+/gu, '$1').normalize('NFC');
export const plain = (text: string) => composed(text).toLowerCase();

const KEY_MARKS = ' \t\r\u00a0>*_#"\'-`';
const QUOTES = ' \t\r\n\u00a0"\'*`[]{}';
/** Takes marks off both ends. */
function bare(text: string, marks: string) {
  let start = 0;
  let end = text.length;
  while (start < end && marks.includes(text[start]!)) start += 1;
  while (end > start && marks.includes(text[end - 1]!)) end -= 1;
  return text.slice(start, end);
}

/** An e-mail address, a web address, an address on a code host or a handle, and nothing else. */
const ADDRESS = new RegExp(`^(?:(?:mailto:)?[^\\s@/]+@[^\\s@/]+\\.[^\\s@/]+|https?://\\S+|${HOST}/\\S+|@[\\p{L}\\p{M}\\p{N}_.-]+)$`, 'iu');
/** Drops "<kim@example.com>" and "(maintainer)". `said` when one of them held words, and not just an address. */
function withoutAsides(text: string) {
  const last = { '<': text.lastIndexOf('>'), '(': text.lastIndexOf(')') };
  let kept = '';
  let said = false;
  for (let at = 0; at < text.length; at += 1) {
    const letter = text[at]!;
    if ((letter === '<' || letter === '(') && last[letter] > at) {
      const end = text.indexOf(letter === '<' ? '>' : ')', at);
      const aside = text.slice(at + 1, end).trim();
      if (aside && !ADDRESS.test(aside)) said = true;
      at = end;
      kept += ' ';
    } else kept += letter;
  }
  return { kept, said };
}

/** What follows "Owner:", which can be nothing. Undefined for any other line. */
function owned(line: string) {
  const colon = line.slice(0, 60).search(/[:\uff1a]/);
  return colon > 0 && OWNER_KEY.has(plain(bare(line.slice(0, colon), KEY_MARKS))) ? line.slice(colon + 1) : undefined;
}

/** What follows "by" when that starts the line. */
function byline(line: string) {
  const text = bare(line, ' \t\r\u00a0*_>');
  const lower = text.slice(0, 20).toLowerCase();
  const word = BY.find((item) => lower.startsWith(`${item} `));
  return word && text.slice(word.length + 1).trim();
}

/** A name as someone types it: "@kim", "kim" or the address of their profile. Undefined when it cannot be one. */
export function cleanName(value: string) {
  const text = composed(value).trim().replace(/^(?:https?:\/\/)?(?:www\.)?[\w-]+(?:\.[\w-]+)+\/@?([^/?#\s]+)\/?$/u, '$1').replace(/^@/, '').replace(/\s+/g, ' ').trim();
  return text.length >= 2 && text.length <= 60 && /^[\p{L}\p{N}_](?:[\p{L}\p{M}\p{N}_ .'’-]*[\p{L}\p{M}\p{N}_.])?$/u.test(text) ? text : undefined;
}

/** A name with a space, a digit or a sign in it is never an ordinary word. */
export const isWord = (name: string) => /^[\p{L}\p{M}]+$/u.test(name);

const RANK = { owner: 0, byline: 1, repository: 2, link: 3 } as const;
const sure = (evidence?: Evidence) => evidence?.kind === 'address' || (evidence?.kind === 'owner' && evidence.at && !evidence.doubt);
const better = (a: Evidence | undefined, b: Evidence | undefined) => !a || !b ? a ?? b
  : sure(a) || (!sure(b) && a.kind !== 'address' && b.kind !== 'address' && RANK[a.kind] <= RANK[b.kind]) ? a : b;

export class Names {
  private readonly known: Map<string, string>;
  private readonly whole: RegExp;
  private readonly inside: RegExp;
  private readonly repository: RegExp;
  private readonly words: [name: string, word: RegExp][];

  constructor(names: readonly string[]) {
    this.known = new Map(names.map((name) => [plain(name), name]));
    const any = names.filter((name) => !name.includes(' ')).map(escape).sort((a, b) => b.length - a.length).join('|') || '(?!)';
    this.whole = new RegExp(`^(?:(?:https?://)?${HOST}/|(?:ssh://)?git@${HOST}[/:])(?:datasets/|spaces/)?(${any})(?:\\.git)?(?:[/?#]\\S*)?$`, 'iu');
    this.inside = new RegExp(`(?<![\\p{L}\\p{N}.-])${HOST}[/:](?:datasets/|spaces/)?(${any})${END}`, 'iu');
    this.repository = new RegExp(`^(${any})/[\\w.-]+$`, 'iu');
    this.words = names.filter(isWord)
      .map((name) => [name, new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_@/.-])${escape(name.toLowerCase())}(?![\\p{L}\\p{M}\\p{N}_/@-]|\\.[\\p{L}\\p{N}])`, 'u')]);
  }

  /** The whole value is an address of the person, and nothing else. */
  private address(value: string): Evidence | undefined {
    const match = this.whole.exec(value);
    const name = match && this.known.get(plain(match[3]!));
    return match && name ? { kind: 'address', name, host: `${(match[1] ?? match[2])!.toLowerCase()}/${match[3]}` } : undefined;
  }

  /** There is such an address somewhere in the text, which can be about anything. */
  private link(text: string): Evidence | undefined {
    const match = this.inside.exec(text);
    const name = match && this.known.get(plain(match[2]!));
    return match && name ? { kind: 'link', name, host: `${match[1]!.toLowerCase()}/${match[2]}` } : undefined;
  }

  /** One name, with or without an @ and the marks around it. */
  private one(value: string): Evidence | undefined {
    for (const text of [bare(value, QUOTES), bare(value, `${QUOTES}_-.`)]) {
      const name = this.known.get(plain(text.startsWith('@') ? text.slice(1) : text));
      if (name) return { kind: 'owner', name, at: text.startsWith('@') };
    }
    return this.address(bare(value, QUOTES));
  }

  /** One of the people a value such as "Kim <kim@example.com>, @lee" lists. */
  private person(value: string): Evidence | undefined {
    if (value.length > VALUE) return undefined;
    const { kept, said } = withoutAsides(value);
    const parts = kept.split(/[,;&|]|\s(?:and|và)\s/iu);
    // "moss, ferns and whatever grows by the wall" is a sentence, not a list of people.
    const prose = parts.some((part) => part.trim().split(/\s+/).length > WORDS);
    let found: Evidence | undefined;
    for (const [index, part] of parts.entries()) {
      const person = this.one(part);
      // Of a sentence only its start can be the answer: "@kim, who also waters the plants by the door".
      if (person && (!prose || (index === 0 && sure(person)))) found = better(found, person);
    }
    // "@kim (left)" and "@kim, no longer the owner since May" name someone and may say the opposite.
    if (found && (said || prose)) return found.kind === 'owner' ? { ...found, doubt: true } : this.link(value);
    return found ?? this.link(value);
  }

  private lines(text: string): Evidence | undefined {
    const lines = text.split('\n');
    let found: Evidence | undefined;
    /** Inside the list under a line such as "Authors:". */
    let listing = false;
    /** A new paragraph starts here, or the text right under a heading. */
    let opens = true;
    for (const [index, line] of lines.entries()) {
      const text = line.trim();
      let person: Evidence | undefined;
      const value = text.length > LINE ? undefined : owned(text);
      if (value !== undefined) {
        listing = !bare(value, QUOTES);
        if (!listing) person = this.person(value);
      } else if (listing && text.length <= LINE && /^[-*]\s/.test(text)) person = this.person(text.slice(2));
      else {
        listing = false;
        // "by name" counts only alone in its paragraph: a wrapped sentence can have a line that starts the same way.
        const by = opens && text.length <= LINE && !lines[index + 1]?.trim() ? byline(text) : undefined;
        const one = by ? this.one(by) : undefined;
        person = one?.kind === 'owner' && !one.at ? { kind: 'byline', name: one.name } : one;
      }
      if (sure(person)) return person;
      found = better(found, person);
      opens = !text || text.startsWith('#');
    }
    return found;
  }

  /** The best sign that a record belongs to the person. */
  find(fields: Field[], data: RecordData): Evidence | undefined {
    let found: Evidence | undefined;
    for (const [index, field] of fields.entries()) {
      const stored = data[field.key];
      if (typeof stored !== 'string' || field.type === 'relation') continue;
      const value = composed(stored).trim();
      if (!value) continue;
      const signs = [OWNER_KEY.has(plain(field.label).trim()) || OWNER_KEY.has(plain(field.key).replaceAll('_', ' ')) ? this.person(value) : undefined];
      if (index === 0 || field.type !== 'longtext') {
        const name = this.known.get(plain(this.repository.exec(value)?.[1] ?? ''));
        signs.push(this.address(value), name ? { kind: 'repository', name } : undefined);
      }
      if (field.type === 'longtext') signs.push(this.lines(value));
      for (const sign of signs) {
        if (sure(sign)) return sign;
        found = better(found, sign);
      }
      found ??= this.link(value);
    }
    return found;
  }

  /** Which names a text uses like any other word. */
  asWords(text: string) {
    const whole = composed(text);
    return this.words.filter(([, word]) => word.test(whole)).map(([name]) => name);
  }
}
