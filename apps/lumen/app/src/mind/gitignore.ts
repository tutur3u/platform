/**
 * What a .gitignore says, for the folder it lies in and everything below. Patterns come from others, so they never become a
 * regular expression, and every comparison is counted.
 */
type Sign = { letter: string } | { from: [string, string][]; not: boolean } | 'one' | 'many';
const FOLDERS = Symbol('any folders');
/** What a name has to be: this, anything with this end, or what the signs say. Nearly all that people write is one of the first two. */
type Name = { is: string } | { ends: string } | { signs: Sign[] };
/** `name` is for a pattern that counts everywhere below, `parts` for one that counts from its own folder. */
interface Rule { name?: Name; parts?: (Name | typeof FOLDERS)[]; folder: boolean; keeps: boolean }
export type Rules = readonly Rule[];

/** Of one file, except `files` and `all`: how many are read, and the letters of all of them. Nobody writes more than this by hand. */
export const IGNORE_LIMITS = { files: 1_000, all: 1024 * 1024, bytes: 64 * 1024, rules: 500, pattern: 250 } as const;

/** Counts comparisons, and stops them by throwing SLOW. */
export const SLOW = Symbol('too slow');
export class Steps {
  /** All of one look, and of one rule with one path. */
  static readonly most = { all: 30_000_000, one: 1_000_000 };
  taken = 0;
  private from = 0;
  one() { this.from = this.taken; }
  add(count = 1) {
    this.taken += count;
    if (this.taken > Steps.most.all || this.taken - this.from > Steps.most.one) throw SLOW;
  }
}

function nameOf(pattern: string): Name {
  const found = signs(pattern);
  const plain = (some: Sign[]) => some.every((sign) => typeof sign === 'object' && 'letter' in sign) ? some.map((sign) => (sign as { letter: string }).letter).join('') : undefined;
  const is = plain(found), ends = found[0] === 'many' ? plain(found.slice(1)) : undefined;
  return is !== undefined ? { is } : ends !== undefined ? { ends } : { signs: found };
}

function signs(pattern: string): Sign[] {
  const found: Sign[] = [];
  for (let at = 0; at < pattern.length; at += 1) {
    const letter = pattern[at]!;
    if (letter === '\\' && at + 1 < pattern.length) found.push({ letter: pattern[++at]! });
    else if (letter === '?') found.push('one');
    else if (letter === '*') { if (found.at(-1) !== 'many') found.push('many'); }
    else if (letter === '[') {
      const not = pattern[at + 1] === '!' || pattern[at + 1] === '^';
      const start = at + (not ? 2 : 1);
      // A bracket right at the start stands for itself.
      const end = pattern.indexOf(']', start + 1);
      if (end < 0) { found.push({ letter }); continue; }
      const inside = pattern.slice(start, end), from: [string, string][] = [];
      for (let i = 0; i < inside.length; i += 1) {
        if (inside[i + 1] === '-' && i + 2 < inside.length) { from.push([inside[i]!, inside[i + 2]!]); i += 2; } else from.push([inside[i]!, inside[i]!]);
      }
      found.push({ from, not });
      at = end;
    } else found.push({ letter });
  }
  return found;
}

/** The rules of one file, or null when it is longer than the limits. Half of the rules could mean the opposite of all of them. */
export function readIgnore(text: string): Rules | null {
  if (text.length > IGNORE_LIMITS.bytes) return null;
  const rules: Rule[] = [];
  for (const line of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    if (line.length > IGNORE_LIMITS.pattern) return null;
    // Spaces at the end do not count, unless one is written with a stroke before it.
    let pattern = line.replace(/(?<!\\) +$/, '');
    if (!pattern) continue;
    const keeps = pattern.startsWith('!');
    if (keeps) pattern = pattern.slice(1);
    const folder = pattern.endsWith('/');
    if (folder) pattern = pattern.slice(0, -1);
    // With a stroke in it a pattern counts from its own folder. Without one it counts everywhere below.
    const anywhere = !pattern.includes('/');
    const names = pattern.replace(/^\//, '').split('/');
    if (names.some((name) => !name)) continue;
    if (rules.length >= IGNORE_LIMITS.rules) return null;
    if (anywhere) { rules.push({ name: nameOf(pattern), folder, keeps }); continue; }
    if (names.at(-1) === '**') names.push('*');
    rules.push({ parts: names.map((name) => name === '**' ? FOLDERS : nameOf(name)), folder, keeps });
  }
  return rules;
}

/** Compares two rows where one sign may stand for any number of things. It goes back to the last such sign only. */
function fits<P, T>(pattern: readonly P[], things: ArrayLike<T>, steps: Steps, any: (part: P) => boolean, same: (part: P, thing: T) => boolean) {
  let at = 0, back = -1, from = 0;
  for (let i = 0; i < things.length;) {
    steps.add();
    if (at < pattern.length && any(pattern[at]!)) { back = at; at += 1; from = i; }
    else if (at < pattern.length && same(pattern[at]!, things[i]!)) { at += 1; i += 1; }
    else if (back >= 0) { at = back + 1; from += 1; i = from; }
    else return false;
  }
  while (at < pattern.length && any(pattern[at]!)) at += 1;
  return at === pattern.length;
}
const letterFits = (sign: Sign, letter: string) => sign === 'one' || (typeof sign === 'object' && ('letter' in sign ? sign.letter === letter : sign.from.some(([first, last]) => letter >= first && letter <= last) !== sign.not));
const nameFits = (pattern: Name, name: string, steps: Steps) => 'is' in pattern ? pattern.is === name : 'ends' in pattern ? name.endsWith(pattern.ends)
  : fits(pattern.signs, name, steps, (sign) => sign === 'many', letterFits);

/**
 * What one rule says about a file or folder, whose names are counted from the folder of the rule: true leaves it out, false
 * keeps it, undefined says nothing. The folders above it have to be asked first.
 */
export function says(rule: Rule, names: readonly string[], folder: boolean, steps: Steps): boolean | undefined {
  if (rule.folder && !folder) return undefined;
  steps.one();
  steps.add();
  const fit = rule.name ? nameFits(rule.name, names.at(-1)!, steps)
    : fits(rule.parts!, names, steps, (part) => part === FOLDERS, (part, name) => part !== FOLDERS && nameFits(part, name, steps));
  return fit ? !rule.keeps : undefined;
}
