import { MAX_NODE_BIGRAMS, MAX_NODE_TERMS, buildTermBag, type TermBag } from './outline-terms';

export const MAX_EXCERPT_CHARS = 1400;
export const TARGET_LEAF_CHARS = 950;
export const MIN_COHESION_SPLIT_CHARS = 420;
export const COHESION_JACCARD_MIN = 0.08;
export const MAX_DOCS = 1000;
export const MAX_DOC_CHARS = 50_000;
export const MAX_TOTAL_CHARS = 2_000_000;
export const MAX_TITLE_CHARS = 512;

export type Span = {
  start: number;
  end: number;
};

export type FlatPassage = {
  start: number;
  end: number;
  terms: TermBag;
};

const BLANK_LINE_SPLIT_RE = /\r?\n[ \t]*\r?\n|\f/g;
const SENTENCE_BREAK_RE = /[.!?。！？](?:[ \t]+|\r?\n|$)|\r?\n/g;
const SIMPLE_TOKEN_RE = /[\p{L}\p{N}]{2,}/gu;

export function isWsCharCode(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12 || code === 160;
}

export function trimSpan(text: string, start: number, end: number): Span {
  let s = Math.max(0, start);
  let e = Math.min(text.length, end);
  while (s < e && isWsCharCode(text.charCodeAt(s))) s += 1;
  while (e > s && isWsCharCode(text.charCodeAt(e - 1))) e -= 1;
  return { start: s, end: e };
}

export function computeDocCharCaps(lengths: number[]): number[] {
  const count = Math.min(lengths.length, MAX_DOCS);
  const capped: number[] = new Array<number>(count);
  let total = 0;

  for (let i = 0; i < count; i += 1) {
    const len = lengths[i] ?? 0;
    const c = Math.max(0, Math.min(len, MAX_DOC_CHARS));
    capped[i] = c;
    total += c;
  }

  if (total <= MAX_TOTAL_CHARS) return capped;

  let lo = 0;
  let hi = MAX_DOC_CHARS;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    let sum = 0;
    for (let i = 0; i < count; i += 1) {
      const c = capped[i] ?? 0;
      sum += c < mid ? c : mid;
    }
    if (sum <= MAX_TOTAL_CHARS) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const result: number[] = new Array<number>(count);
  let used = 0;
  for (let i = 0; i < count; i += 1) {
    const c = capped[i] ?? 0;
    const alloc = c < lo ? c : lo;
    result[i] = alloc;
    used += alloc;
  }

  let rem = MAX_TOTAL_CHARS - used;
  for (let i = 0; i < count && rem > 0; i += 1) {
    const c = capped[i] ?? 0;
    const cur = result[i] ?? 0;
    if (cur < c) {
      result[i] = cur + 1;
      rem -= 1;
    }
  }

  return result;
}

function extractQuickTokenSet(text: string, start: number, end: number): Set<string> {
  const slice = text.slice(start, Math.min(end, start + 600)).toLowerCase();
  const out = new Set<string>();
  SIMPLE_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null = SIMPLE_TOKEN_RE.exec(slice);
  while (m !== null && out.size < 48) {
    out.add(m[0]);
    m = SIMPLE_TOKEN_RE.exec(slice);
  }
  return out;
}

function jaccardOverlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const token of small) {
    if (large.has(token)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

function splitLongUnit(text: string, start: number, end: number, maxChars: number): Span[] {
  const trimmed = trimSpan(text, start, end);
  if (trimmed.end <= trimmed.start) return [];
  if (trimmed.end - trimmed.start <= maxChars) return [trimmed];

  const slice = text.slice(trimmed.start, trimmed.end);
  const breaks: number[] = [];
  SENTENCE_BREAK_RE.lastIndex = 0;
  let m: RegExpExecArray | null = SENTENCE_BREAK_RE.exec(slice);
  while (m !== null) {
    breaks.push(trimmed.start + m.index + m[0].length);
    m = SENTENCE_BREAK_RE.exec(slice);
  }

  const out: Span[] = [];
  let cursor = trimmed.start;
  let breakIdx = 0;

  while (cursor < trimmed.end) {
    while (cursor < trimmed.end && isWsCharCode(text.charCodeAt(cursor))) cursor += 1;
    if (cursor >= trimmed.end) break;

    if (trimmed.end - cursor <= maxChars) {
      const last = trimSpan(text, cursor, trimmed.end);
      if (last.end > last.start) out.push(last);
      break;
    }

    const hardLimit = cursor + maxChars;
    let bestCut = -1;
    while (breakIdx < breaks.length) {
      const bPos = breaks[breakIdx] ?? 0;
      if (bPos <= cursor) {
        breakIdx += 1;
        continue;
      }
      if (bPos <= hardLimit) {
        bestCut = bPos;
        breakIdx += 1;
      } else {
        break;
      }
    }

    if (bestCut <= cursor) {
      let wsCut = hardLimit;
      while (wsCut > cursor + (maxChars >>> 2) && !isWsCharCode(text.charCodeAt(wsCut - 1))) {
        wsCut -= 1;
      }
      bestCut = wsCut > cursor + (maxChars >>> 2) ? wsCut : hardLimit;
    }

    const chunk = trimSpan(text, cursor, bestCut);
    if (chunk.end > chunk.start) {
      out.push(chunk);
    } else {
      const fallbackEnd = Math.min(trimmed.end, cursor + maxChars);
      out.push({ start: cursor, end: fallbackEnd });
      bestCut = fallbackEnd;
    }
    cursor = bestCut;
  }

  return out;
}

export function splitSpanIntoTopicalSpans(
  text: string,
  spanStart: number,
  spanEnd: number,
  maxChars = MAX_EXCERPT_CHARS,
  useCohesion = true,
): Span[] {
  const outer = trimSpan(text, spanStart, spanEnd);
  if (outer.end <= outer.start) return [];
  if (outer.end - outer.start <= maxChars) return [outer];

  const slice = text.slice(outer.start, outer.end);
  const units: Span[] = [];
  let paraStart = outer.start;

  BLANK_LINE_SPLIT_RE.lastIndex = 0;
  let m: RegExpExecArray | null = BLANK_LINE_SPLIT_RE.exec(slice);
  while (m !== null) {
    const paraEnd = outer.start + m.index;
    const pieces = splitLongUnit(text, paraStart, paraEnd, maxChars);
    for (const p of pieces) units.push(p);
    paraStart = outer.start + m.index + m[0].length;
    m = BLANK_LINE_SPLIT_RE.exec(slice);
  }
  const tailPieces = splitLongUnit(text, paraStart, outer.end, maxChars);
  for (const p of tailPieces) units.push(p);

  if (units.length <= 1) return units;

  const grouped: Span[] = [];
  const firstUnit = units[0];
  if (!firstUnit) return [];

  let gStart = firstUnit.start;
  let gEnd = firstUnit.end;
  let gTokens = useCohesion ? extractQuickTokenSet(text, gStart, gEnd) : new Set<string>();

  for (let i = 1; i < units.length; i += 1) {
    const u = units[i];
    if (!u) continue;
    const mergedLen = u.end - gStart;
    const curLen = gEnd - gStart;
    const unitLen = u.end - u.start;

    if (mergedLen > maxChars || (curLen >= MIN_COHESION_SPLIT_CHARS && mergedLen > TARGET_LEAF_CHARS)) {
      grouped.push({ start: gStart, end: gEnd });
      gStart = u.start;
      gEnd = u.end;
      gTokens = useCohesion ? extractQuickTokenSet(text, gStart, gEnd) : new Set<string>();
      continue;
    }

    if (useCohesion && curLen >= MIN_COHESION_SPLIT_CHARS && unitLen >= 220) {
      const uTokens = extractQuickTokenSet(text, u.start, u.end);
      if (jaccardOverlap(gTokens, uTokens) < COHESION_JACCARD_MIN) {
        grouped.push({ start: gStart, end: gEnd });
        gStart = u.start;
        gEnd = u.end;
        gTokens = uTokens;
        continue;
      }
      for (const tok of uTokens) {
        if (gTokens.size >= 64) break;
        gTokens.add(tok);
      }
    }

    gEnd = u.end;
  }

  grouped.push({ start: gStart, end: gEnd });
  return grouped;
}

export function buildFlatPassages(text: string, withBody: (span: Span) => Span): FlatPassage[] {
  const spans = new Set(splitSpanIntoTopicalSpans(text, 0, text.length, MAX_EXCERPT_CHARS, false).map(withBody));
  const passages: FlatPassage[] = [];
  for (const sp of spans) {
    const { bag } = buildTermBag(text.slice(sp.start, sp.end), MAX_NODE_TERMS, MAX_NODE_BIGRAMS);
    passages.push({ start: sp.start, end: sp.end, terms: bag });
  }
  return passages;
}
