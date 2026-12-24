/** One part of how a file wants a number written. `code` stands for digits, days and times, and `say` for itself. */
export type Piece = { code: string } | { say: string };
export interface Section { pieces: Piece[]; /** What stands in brackets: a color, a condition, or hours that go past 24. */ tags: string[]; raw: string }
/** The section for one number. `below`: it is used only for less than zero, so it may say so in its own way, unlike the `usual` one. */
export type Chosen = Section & { below: boolean; usual?: Section };

/** Excel takes no longer ones. */
const MOST = 255;
const known = new Map<string, Section[] | undefined>();

/** The sections of a format in one pass. Undefined when it is not one Excel would take. */
function sections(format: string): Section[] | undefined {
  if (format.length > MOST) return;
  const all: Section[] = [];
  let [pieces, tags, from]: [Piece[], string[], number] = [[], [], 0];
  const add = (kind: 'code' | 'say', text: string) => {
    const last = pieces.at(-1);
    if (last && kind in last) (last as Record<string, string>)[kind] += text;
    else if (text) pieces.push({ [kind]: text } as Piece);
  };
  for (let at = 0; at < format.length; at += 1) {
    const letter = format[at]!;
    if (letter === '"' || letter === '[') {
      const end = format.indexOf(letter === '"' ? '"' : ']', at + 1);
      if (end < 0) return;
      const text = format.slice(at + 1, end);
      if (letter === '"') add('say', text);
      // A currency is written as "[$€-407]".
      else if (text.startsWith('$')) add('say', text.slice(1).split('-')[0]!);
      else tags.push(text);
      at = end;
    } else if (letter === '\\' || letter === '_' || letter === '*') {
      if (at + 1 >= format.length) return;
      // "_x" is a space as wide as an "x", and "*x" fills the cell with it.
      if (letter === '\\') add('say', format[at + 1]!);
      at += 1;
    } else if (letter === ';') {
      all.push({ pieces, tags, raw: format.slice(from, at) });
      [pieces, tags, from] = [[], [], at + 1];
    } else add('code', letter);
  }
  all.push({ pieces, tags, raw: format.slice(from) });
  return all.length > 4 ? undefined : all;
}

const CONDITION = /^(<=|>=|<>|<|>|=)\s*(-?\d+(?:\.\d+)?(?:E[+-]?\d+)?)$/i;
const holds = (n: number, sign: string, than: number) => sign === '<' ? n < than : sign === '>' ? n > than : sign === '=' ? n === than : sign === '<=' ? n <= than : sign === '>=' ? n >= than : n !== than;

function sectionsOf(format: string) {
  if (!known.has(format)) { if (known.size > 2_000) known.clear(); known.set(format, sections(format)); }
  return known.get(format);
}

/** Which section of a format is meant for this number. Undefined when none is, or when that is not certain. */
export function sectionFor(format: string, n: number): Chosen | undefined {
  const found = sectionsOf(format);
  if (!found) return;
  // The fourth one is for words.
  const all = found.slice(0, 3);
  const conditions = all.map(({ tags }) => tags.map((tag) => CONDITION.exec(tag)).find(Boolean));
  const chosen = (at: number, below: boolean) => ({ ...all[at]!, below, usual: at ? all[0] : undefined });
  if (!conditions.some(Boolean)) {
    // An empty one hides the number.
    if (n < 0 && all.length > 1) return all[1]!.raw ? chosen(1, true) : chosen(0, false);
    return n === 0 && all.length > 2 && all[2]!.raw ? chosen(2, false) : chosen(0, false);
  }
  for (const [at, condition] of conditions.entries()) {
    if (condition) {
      const [sign, than] = [condition[1]!, Number(condition[2])];
      if (holds(n, sign, than)) return chosen(at, sign === '<' && than <= 0 || sign === '<=' && than < 0 || sign === '=' && than < 0);
    } else if (at === all.length - 1) return chosen(at, false);
    else if (at === 0 ? n > 0 : n < 0) return chosen(at, at > 0);
  }
}

/** What stands for digits, days and times, in one piece. */
export const codeOf = ({ pieces }: Section) => pieces.map((piece) => 'code' in piece ? piece.code : ' ').join('');

/** The parts of a day or time that a section shows. `lasting`: a length of time, whose hours go past 24. */
export interface Clock { lasting: boolean; day: string; time: boolean; seconds: boolean; digits: number }
export function clockOf(section: Section): Clock | undefined {
  const written = codeOf(section);
  const bare = written.replace(/AM\/PM|A\/P/gi, '');
  const lasting = section.tags.some((tag) => /^(?:h+|m+|s+)$/i.test(tag));
  if (!lasting && !/[ymdhs]/i.test(bare)) return;
  const seconds = /s/i.test(bare) || section.tags.some((tag) => /^s+$/i.test(tag));
  return {
    lasting, seconds, time: /[hs]/i.test(bare), digits: seconds ? Math.min(3, /(?:s|^)\.(0+)/i.exec(bare)?.[1]?.length ?? 0) : 0,
    // Beside hours and seconds an "m" is a minute.
    day: bare.replace(/h+[^a-z]*m+|m+[^a-z]*s+/gi, ''),
  };
}

const DAY = 86_400_000;
/**
 * The day and time Excel shows for a number of days, in milliseconds, or the length of time. Undefined when the number is
 * not written as one, and null when Excel has no day for it either. A file knows no time zone.
 */
export function momentOf(days: number, format: string, from1904: boolean): { ms: number; clock: Clock } | null | undefined {
  const section = sectionFor(format, days);
  const clock = section && clockOf(section);
  if (!clock) return;
  // Days are stored as fractions, so a full second can be a hair less.
  const unit = 10 ** (3 - clock.digits);
  const time = Math.round(Math.abs(days) * DAY / unit) * unit;
  if (clock.lasting) return { ms: time, clock };
  if (days < 0) return null;
  if (!/[ymd]/i.test(clock.day)) return { ms: time % DAY, clock };
  // The first of March 1900 is day 61: Excel counts a 29 February that never was.
  const whole = Math.floor(clock.time ? time / DAY : days) + (from1904 || days >= 60 ? 0 : 1);
  const ms = Date.UTC(from1904 ? 1904 : 1899, from1904 ? 0 : 11, from1904 ? 1 : 30) + whole * DAY;
  if (!from1904 && days < 1 || Number.isNaN(new Date(ms).getTime())) return null;
  return { ms: ms + (clock.time ? time % DAY : 0), clock };
}
