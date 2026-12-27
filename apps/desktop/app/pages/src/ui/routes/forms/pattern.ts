/**
 * Checks an answer against somebody's pattern without the browser's own check,
 * which can stand still for years on a pattern such as (a+)+$. This follows
 * all ways through the pattern at once, so its time grows only with the length
 * of the text. What it doesn't know it refuses, and never guesses.
 */
type Fits = (code: number) => boolean;
type Edge = 'start' | 'end' | 'word' | 'inside';
type Part =
  | { is: 'sign'; fits: Fits }
  | { is: 'edge'; edge: Edge }
  | { is: 'all'; parts: Part[] }
  | { is: 'any'; parts: Part[] }
  | { is: 'repeat'; part: Part; least: number; most: number };
type Step =
  | { is: 'sign'; fits: Fits }
  | { is: 'edge'; edge: Edge }
  | { is: 'go'; to: number[] }
  | { is: 'end' };

const LONGEST_PATTERN = 500;
const LONGEST_TEXT = 2_000;
/** Repeats are written out, so {1,9999} and repeats within repeats end here. */
const MOST_STEPS = 2_000;
const MOST_WORK = 10_000;

class Unclear extends Error {}

const isDigit: Fits = (code) => code >= 48 && code <= 57;
const isWord: Fits = (code) =>
  isDigit(code) ||
  (code >= 65 && code <= 90) ||
  code === 95 ||
  (code >= 97 && code <= 122);
const isSpace: Fits = (code) => /\s/.test(String.fromCharCode(code));
const isLineEnd: Fits = (code) =>
  code === 10 || code === 13 || code === 0x2028 || code === 0x2029;
const not =
  (fits: Fits): Fits =>
  (code) =>
    !fits(code);
const SETS: Record<string, Fits> = {
  d: isDigit,
  D: not(isDigit),
  w: isWord,
  W: not(isWord),
  s: isSpace,
  S: not(isSpace),
};
const SIGNS: Record<string, number> = { t: 9, n: 10, v: 11, f: 12, r: 13 };

/** Reads what JavaScript reads without any flag. Signs are UTF-16 units, as there. */
function parse(pattern: string): Part {
  let at = 0;
  const take = (reads: RegExp) => {
    reads.lastIndex = at;
    const found = reads.exec(pattern);
    if (found) at = reads.lastIndex;
    return found;
  };
  /** What stands behind a backslash, but for \b and \B. */
  function escaped(): number | Fits {
    const sign = pattern[at++];
    if (sign === undefined) throw new Unclear();
    if (Object.hasOwn(SETS, sign)) return SETS[sign]!;
    if (Object.hasOwn(SIGNS, sign)) return SIGNS[sign]!;
    if (sign === '0' && !take(/(?=\d)/y)) return 0;
    const hex =
      sign === 'x'
        ? take(/[\da-f]{2}/iy)
        : sign === 'u'
          ? take(/[\da-f]{4}/iy)
          : null;
    if (hex) return Number.parseInt(hex[0], 16);
    if (/[\da-z]/i.test(sign)) throw new Unclear();
    return sign.charCodeAt(0);
  }
  function set(): Fits {
    const isNot = Boolean(take(/\^/y));
    const one = (): number | Fits => {
      if (at >= pattern.length) throw new Unclear();
      if (take(/\\b/y)) return 8;
      return take(/\\/y) ? escaped() : pattern.charCodeAt(at++);
    };
    const all: Fits[] = [];
    while (!take(/\]/y)) {
      const from = one();
      const isRange = Boolean(take(/-(?!\])/y));
      if (typeof from === 'function') {
        // JavaScript takes the "-" in [\d-\d] or [\d-x] for itself.
        if (isRange) throw new Unclear();
        all.push(from);
        continue;
      }
      const to = isRange ? one() : from;
      if (typeof to !== 'number' || from > to) throw new Unclear();
      all.push((code) => code >= from && code <= to);
    }
    // A long set is looked through once for each sign.
    const known = new Map<number, boolean>();
    return (code) => {
      let fits = known.get(code);
      if (fits === undefined) {
        fits = all.some((one) => one(code)) !== isNot;
        known.set(code, fits);
      }
      return fits;
    };
  }
  function piece(): Part {
    if (take(/\^/y)) return { is: 'edge', edge: 'start' };
    if (take(/\$/y)) return { is: 'edge', edge: 'end' };
    if (take(/\\b/y)) return { is: 'edge', edge: 'word' };
    if (take(/\\B/y)) return { is: 'edge', edge: 'inside' };
    let part: Part;
    if (take(/\((?:\?:|(?!\?))/y)) {
      part = any();
      if (!take(/\)/y)) throw new Unclear();
    } else if (take(/\[/y)) part = { is: 'sign', fits: set() };
    else if (take(/\./y)) part = { is: 'sign', fits: not(isLineEnd) };
    else if (take(/\\/y)) {
      const found = escaped();
      const fits =
        typeof found === 'number' ? (code: number) => code === found : found;
      part = { is: 'sign', fits };
    } else {
      // Among them are groups that look ahead or behind, or have a name.
      if (take(/[()[\]{}*+?|]/y)) throw new Unclear();
      const sign = pattern.charCodeAt(at++);
      part = { is: 'sign', fits: (code) => code === sign };
    }
    const repeat = take(/(?:([*+?])|\{(\d+)(,?)(\d*)\})\??/y);
    if (!repeat) return part;
    const [, sign, from, comma, to] = repeat;
    const least = sign ? (sign === '+' ? 1 : 0) : Number(from);
    const most = sign
      ? sign === '?'
        ? 1
        : Infinity
      : comma
        ? to
          ? Number(to)
          : Infinity
        : least;
    if (least > most) throw new Unclear();
    return { is: 'repeat', part, least, most };
  }
  function all(): Part {
    const parts: Part[] = [];
    while (at < pattern.length && !take(/(?=[|)])/y)) parts.push(piece());
    return { is: 'all', parts };
  }
  function any(): Part {
    const parts = [all()];
    while (take(/\|/y)) parts.push(all());
    return { is: 'any', parts };
  }
  const whole = any();
  if (at < pattern.length) throw new Unclear();
  return whole;
}

function stepsOf(whole: Part): Step[] {
  const steps: Step[] = [];
  let work = 0;
  const add = (step: Step) => {
    if (steps.push(step) > MOST_STEPS) throw new Unclear();
  };
  /** A fork whose ways are filled in later. */
  const fork = () => {
    const to: number[] = [];
    add({ is: 'go', to });
    return to;
  };
  function write(part: Part): void {
    if (++work > MOST_WORK) throw new Unclear();
    if (part.is === 'sign' || part.is === 'edge') add(part);
    else if (part.is === 'all') part.parts.forEach(write);
    else if (part.is === 'any') {
      const start = fork();
      const ends = part.parts.map((one) => {
        start.push(steps.length);
        write(one);
        return fork();
      });
      for (const end of ends) end.push(steps.length);
    } else {
      for (let count = 0; count < part.least; count++) write(part.part);
      if (part.most === Infinity) {
        const start = steps.length;
        const way = fork();
        way.push(steps.length);
        write(part.part);
        fork().push(start);
        way.push(steps.length);
        return;
      }
      const ways: number[][] = [];
      for (let count = part.least; count < part.most; count++) {
        const way = fork();
        way.push(steps.length);
        ways.push(way);
        write(part.part);
      }
      for (const way of ways) way.push(steps.length);
    }
  }
  write(whole);
  add({ is: 'end' });
  return steps;
}

const read = new Map<string, Step[] | null>();
/** Null for a pattern that can't be checked here. */
function readPattern(pattern: string): Step[] | null {
  let steps = read.get(pattern);
  if (steps === undefined) {
    try {
      if (pattern.length > LONGEST_PATTERN) throw new Unclear();
      steps = stepsOf(parse(pattern));
    } catch (error) {
      if (!(error instanceof Unclear)) throw error;
      steps = null;
    }
    if (read.size >= 50) read.clear();
    read.set(pattern, steps);
  }
  return steps;
}

export const canCheck = (pattern: string, text = '') =>
  text.length <= LONGEST_TEXT && readPattern(pattern) !== null;

/** Whether the pattern is found in the text. Null when that can't be checked here. */
export function matches(pattern: string, text: string): boolean | null {
  const steps = canCheck(pattern, text) ? readPattern(pattern) : null;
  if (!steps) return null;
  const wordAt = (at: number) =>
    at >= 0 && at < text.length && isWord(text.charCodeAt(at));
  const isAt = (edge: Edge, at: number) =>
    edge === 'start'
      ? at === 0
      : edge === 'end'
        ? at === text.length
        : (wordAt(at - 1) !== wordAt(at)) === (edge === 'word');
  /** The place in the text where each step was reached last, so none is taken twice there. */
  const reached = new Int32Array(steps.length).fill(-1);
  let here: number[] = [];
  for (let at = 0; at <= text.length; at++) {
    const next: number[] = [];
    // The pattern may begin at every sign.
    here.push(0);
    while (here.length) {
      const place = here.pop()!;
      if (reached[place] === at) continue;
      reached[place] = at;
      const step = steps[place]!;
      if (step.is === 'end') return true;
      if (step.is === 'go') here.push(...step.to);
      else if (step.is === 'edge') {
        if (isAt(step.edge, at)) here.push(place + 1);
      } else if (at < text.length && step.fits(text.charCodeAt(at)))
        next.push(place + 1);
    }
    here = next;
  }
  return false;
}
