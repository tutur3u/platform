import { content, fold } from '../domain/words';
import { WEB_LIMITS } from './types';

/** Text as single words and as one row of letters, to find a name also when it is written without its spaces. */
export class Words {
  private readonly single = new Set<string>();
  private row = '';
  /** What was added and not read for its spelling yet. Most texts are never asked for it. */
  private unread: string[] = [];
  private readonly spelled = new Set<string>();
  private readonly first = new Map<string, string>();

  constructor(text = '') { this.add(text); }

  add(text: string) {
    this.unread.push(text);
    const words = fold(text);
    for (const word of words) this.single.add(word);
    this.row += `${words.join('')} `;
  }

  has(word: string) { return this.single.has(word); }
  /** Also inside a longer row of letters. Short ones are inside almost anything. */
  holds(word: string) { return this.has(word) || (word.length >= (SPACELESS.test(word) ? 2 : 6) && this.row.includes(word)); }

  private read() {
    for (const text of this.unread.splice(0)) for (const part of partsOf(text)) {
      this.spelled.add(part);
      for (const token of part.match(TOKEN) ?? []) {
        this.spelled.add(token);
        const key = fold(token).join(' ');
        if (!this.first.has(key)) this.first.set(key, token);
      }
    }
  }
  /** Whether it is written here exactly so, with its accents and signs. */
  writes(part: string) { this.read(); return this.spelled.has(part); }
  /** How the same word is written here the first time. */
  spelling(token: string) { this.read(); return this.first.get(fold(token).join(' ')); }
}

/** Letters and numbers with their accents. */
const TOKEN = /[\p{L}\p{M}\p{N}]+/gu;
/** A word as people write one, such as don't, 3.50, c++ or $900. */
const ORDINARY = /^[$€£₫]?[\p{L}\p{M}\p{N}]+(?:[.,'’&/-][\p{L}\p{M}\p{N}]+)*(?:\+\+|[+#%$€£₫])?$/u;
const BEFORE = '.,\'’&+#%/-';
const BEHIND = '.,\'’&/-';

/** The words of a text in lower case, without what stands before and behind them in a sentence. */
function partsOf(text: string) {
  return plain(text).split(' ').flatMap((part) => {
    let [from, to] = [0, part.length];
    while (from < to && BEFORE.includes(part[from]!)) from += 1;
    while (to > from && BEHIND.includes(part[to - 1]!)) to -= 1;
    const word = part.slice(from, to);
    return fold(word).length ? [word] : [];
  });
}

/** Scripts that write no spaces between words, where a row of letters is a whole phrase. */
const SPACELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

export interface Known {
  /** What the person typed in this chat. */
  own: Words;
  /** Everything else the model has in front of it: records, memories, profile, older chats, files, its earlier answers. */
  private: Words;
  /** A question the person did not type, such as a pasted one. */
  asked: Words;
  /** Words that left in a search of this answer already. Sending them again tells nobody anything new. */
  sent: Words;
  /** Those of them that only a yes let go. They are never kept. */
  byYes: Words;
  /** Words the person saw and allowed. None once something came from the web for this answer. */
  allowed: Words;
  year: number;
}

export type Checked =
  /** `private`: it holds words that did not come from the person. */
  | { ok: true; query: string; private: boolean; allowed: string[] }
  /** Words that the person did not bring. `records` are those that stand in what Lumen sent the model, and `held` is how these and the small words between them would be sent. */
  | { ok: false; records: string[]; other: string[]; held: string[] };

const plain = (text: string) => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}.,'’&+#%/$€£₫-]+/gu, ' ').trim();
/** Nothing else of what a model writes is looked at. */
export const plainQuery = (text: string) => plain(text).slice(0, WEB_LIMITS.query);

/**
 * Whether these search words may leave. Each word has to come from the person, and from a question that was not typed only
 * when it stands in no record. Lumen cannot tell a record's word in another form, such as a plural, a translation or a
 * number in letters, from an ordinary one, so every other word waits for the person's yes, also one of a page. A small word such as "the" is only left out, as a name
 * can be made of those too.
 *
 * Each word leaves once, and spelled as where it comes from. So a model can put nothing into accents, signs or repeats.
 * What waits is what the person sees, letter by letter, and so it leaves like that.
 */
export function checkQuery(text: string, known: Known): Checked {
  const records = new Set<string>();
  const other = new Set<string>();
  const kept: string[] = [];
  const waiting: string[] = [];
  const allowed: string[] = [];
  const done = new Set<string>();
  let held = false;
  for (const part of partsOf(plainQuery(text))) {
    const words = fold(part);
    if (words.every((word) => done.has(word))) continue;
    const from = new Set<Words>();
    let leave = false;
    let wait = false;
    for (const word of words) {
      if (known.own.has(word)) { from.add(known.own); continue; }
      if (word === String(known.year)) continue;
      const inside = known.private.holds(word);
      if (known.sent.has(word)) { held ||= inside || known.byYes.has(word); from.add(known.sent); continue; }
      if (!inside && known.asked.has(word)) { from.add(known.asked); continue; }
      if (known.allowed.has(word)) { held = true; allowed.push(word); from.add(known.allowed); }
      else if (word.length > 1 && !/\p{N}/u.test(word) && !content(word)) leave = true;
      else {
        (inside ? records : other).add(word);
        wait = true;
      }
    }
    if (leave || wait) waiting.push(...ORDINARY.test(part) ? [part] : part.match(TOKEN)!);
    if (!leave) kept.push(...[...from].some((source) => source.writes(part)) ? [part]
      : part.match(TOKEN)!.flatMap((token) => spell(token, [...from], done)));
    for (const word of words) done.add(word);
  }
  if (!kept.length || records.size || other.size) return { ok: false, records: [...records], other: [...other], held: waiting };
  return { ok: true, query: kept.join(' '), private: held, allowed };
}

/** One word as a source of it writes it, or without accents when none has it as a whole. */
function spell(token: string, sources: readonly Words[], done: ReadonlySet<string>) {
  const words = fold(token);
  if (words.every((word) => done.has(word))) return [];
  if (sources.some((source) => source.writes(token))) return [token];
  for (const source of sources) {
    const spelling = source.spelling(token);
    if (spelling) return [spelling];
  }
  return words;
}
