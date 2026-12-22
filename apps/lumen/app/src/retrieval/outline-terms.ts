export const MAX_QUERY_TERMS = 64;
export const MAX_QUERY_BIGRAMS = 48;
export const MAX_NODE_TERMS = 256;
export const MAX_NODE_BIGRAMS = 192;
export const MAX_SUMMARY_TERMS = 96;
export const MAX_SUMMARY_BIGRAMS = 64;
export const MAX_FLAT_DOC_TERMS = 2048;
export const MAX_FLAT_DOC_BIGRAMS = 1024;

export const FOLDED_SAME_SCRIPT_WEIGHT = 0.35;
export const FOLDED_CROSS_SCRIPT_WEIGHT = 0.65;
export const ACCENTED_TO_ASCII_WEIGHT = 0.55;
export const BIGRAM_WEIGHT = 0.45;

export type Sig = [number, number, number, number];

export type TermBag = {
  terms: Map<string, number>;
  bigrams: Map<string, number>;
  length: number;
};

export type QueryTermLookup = {
  key: string;
  weight: number;
  conceptId: number;
};

export type QueryProfile = {
  terms: QueryTermLookup[];
  bigrams: QueryTermLookup[];
  conceptCount: number;
  conceptKeys: string[];
  sig: Sig;
};

const EN_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'but', 'by',
  'can', 'could', 'did', 'do', 'does', 'for', 'from', 'had', 'has', 'have',
  'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'just', 'may', 'might',
  'more', 'most', 'of', 'on', 'or', 'our', 'shall', 'should', 'so', 'some',
  'such', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these',
  'they', 'this', 'those', 'to', 'too', 'very', 'was', 'we', 'were', 'what',
  'when', 'where', 'which', 'who', 'whom', 'why', 'will', 'with', 'would',
  'you', 'your',
]);

const VI_STOPWORDS = new Set([
  'là', 'và', 'va', 'của', 'cua', 'có', 'cho', 'trong', 'với',
  'được', 'các', 'cac', 'một', 'những', 'nhung', 'này', 'đó',
  'khi', 'tại', 'từ', 'đến', 'về', 'theo', 'như', 'để', 'nếu', 'neu',
  'thì', 'hay', 'hoặc', 'hoac', 'nhưng', 'vì', 'nên', 'đã', 'đang',
  'sẽ', 'bị', 'bởi', 'cũng', 'rất', 'nào', 'gì', 'nhiêu', 'thế',
  'vậy', 'ở',
]);

const ASCII_WORD_RE = /^[a-z]+$/;
const TOKEN_RE = /[\p{L}\p{N}]+/gu;
const COMBINING_RE = /[\u0300-\u036f]/g;
const VOWEL_RE = /[aeiou]/;
const SILENT_E_STEM_RE = /[aeiou](?:[bcdfghklmnprstvz]|ch)$/;
const DOUBLE_CONSONANT_RE = /([bcdfghjklmnpqrstvwxz])\1$/;
const KEEP_DOUBLE_END_RE = /(?:ll|ss|zz)$/;

export function emptySig(): Sig {
  return [0, 0, 0, 0];
}

export function hashTerm(term: string): number {
  let h = 2166136261;
  for (let i = 0; i < term.length; i += 1) {
    h ^= term.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function addTermToSig(sig: Sig, term: string): void {
  const h = hashTerm(term);
  const bit = h & 127;
  const word = bit >>> 5;
  const mask = 1 << (bit & 31);
  if (word === 0) sig[0] = (sig[0] | mask) >>> 0;
  else if (word === 1) sig[1] = (sig[1] | mask) >>> 0;
  else if (word === 2) sig[2] = (sig[2] | mask) >>> 0;
  else sig[3] = (sig[3] | mask) >>> 0;
}

export function orSig(target: Sig, source: Sig): void {
  target[0] = (target[0] | source[0]) >>> 0;
  target[1] = (target[1] | source[1]) >>> 0;
  target[2] = (target[2] | source[2]) >>> 0;
  target[3] = (target[3] | source[3]) >>> 0;
}

export function hasSignatureHit(nodeSig: Sig, querySig: Sig): boolean {
  return (
    ((nodeSig[0] & querySig[0]) !== 0) ||
    ((nodeSig[1] & querySig[1]) !== 0) ||
    ((nodeSig[2] & querySig[2]) !== 0) ||
    ((nodeSig[3] & querySig[3]) !== 0)
  );
}

export function foldDiacritics(token: string): string {
  return token
    .normalize('NFD')
    .replace(COMBINING_RE, '')
    .replace(/đ/g, 'd');
}

function stemEnglishAscii(word: string): string {
  let w = word;
  if (w.length < 4) return w;

  if (w.length >= 5 && w.endsWith('ies')) {
    return `${w.slice(0, -3)}y`;
  }
  if (w.length >= 5 && w.endsWith('ied')) {
    return `${w.slice(0, -3)}y`;
  }
  if (w.length >= 6 && w.endsWith('sses')) {
    w = w.slice(0, -2);
  } else if (
    w.length >= 5 &&
    (w.endsWith('tches') || w.endsWith('shes') || w.endsWith('xes') || w.endsWith('zes'))
  ) {
    w = w.slice(0, -2);
  } else if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) {
    w = w.slice(0, -1);
  }

  if (w.length >= 6 && w.endsWith('ing')) {
    const stem = w.slice(0, -3);
    if (stem.length >= 3 && VOWEL_RE.test(stem)) {
      if (DOUBLE_CONSONANT_RE.test(stem) && !KEEP_DOUBLE_END_RE.test(stem)) {
        return stem.slice(0, -1);
      }
      if (
        stem.endsWith('bl') ||
        stem.endsWith('iz') ||
        (SILENT_E_STEM_RE.test(stem) && !/[aeiou]{2}.$/.test(stem))
      ) {
        return `${stem}e`;
      }
      return stem;
    }
  }
  if (w.length >= 6 && w.endsWith('ed') && !w.endsWith('eed')) {
    const stem = w.slice(0, -2);
    if (stem.length >= 3 && VOWEL_RE.test(stem)) {
      if (DOUBLE_CONSONANT_RE.test(stem) && !KEEP_DOUBLE_END_RE.test(stem)) {
        return stem.slice(0, -1);
      }
      if (
        stem.endsWith('bl') ||
        stem.endsWith('iz') ||
        (SILENT_E_STEM_RE.test(stem) && !/[aeiou]{2}.$/.test(stem))
      ) {
        return `${stem}e`;
      }
      return stem;
    }
  }
  return w;
}

type NormalizedToken = {
  exact: string;
  folded: string;
  hasDiacritics: boolean;
  isStopword: boolean;
};

function tokenizeRaw(text: string): NormalizedToken[] {
  const out: NormalizedToken[] = [];
  // Compose accents before token boundaries. Source offsets always refer to the original text.
  text = text.normalize('NFC');
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null = TOKEN_RE.exec(text);
  while (match !== null) {
    const raw = match[0].toLowerCase();
    const folded = foldDiacritics(raw);
    const hasDiacritics = folded !== raw;
    if (raw.length >= 2 || hasDiacritics || (raw.charCodeAt(0) >= 48 && raw.charCodeAt(0) <= 57)) {
      const exact = !hasDiacritics && ASCII_WORD_RE.test(raw) ? stemEnglishAscii(raw) : raw;
      const finalFolded = hasDiacritics ? folded : exact;
      const isStopword = EN_STOPWORDS.has(raw) || EN_STOPWORDS.has(exact) || VI_STOPWORDS.has(raw);
      out.push({ exact, folded: finalFolded, hasDiacritics, isStopword });
    }
    match = TOKEN_RE.exec(text);
  }
  return out;
}

function boundFrequencyMap(map: Map<string, number>, maxSize: number): Map<string, number> {
  if (map.size <= maxSize) return map;
  const entries = Array.from(map.entries());
  entries.sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const bounded = new Map<string, number>();
  const limit = Math.min(maxSize, entries.length);
  for (let i = 0; i < limit; i += 1) {
    const entry = entries[i];
    if (entry) bounded.set(entry[0], entry[1]);
  }
  return bounded;
}

export function buildTermBag(
  text: string,
  maxTerms = MAX_NODE_TERMS,
  maxBigrams = MAX_NODE_BIGRAMS,
): { bag: TermBag; sig: Sig } {
  const tokens = tokenizeRaw(text);
  const terms = new Map<string, number>();
  const bigrams = new Map<string, number>();
  const sig = emptySig();

  const content: NormalizedToken[] = [];
  for (const tok of tokens) {
    if (!tok.isStopword) content.push(tok);
  }
  const active = content.length > 0 ? content : tokens;

  for (let i = 0; i < active.length; i += 1) {
    const tok = active[i];
    if (!tok) continue;
    terms.set(tok.exact, (terms.get(tok.exact) ?? 0) + 1);
    addTermToSig(sig, tok.exact);
    if (tok.hasDiacritics) {
      const fKey = `~${tok.folded}`;
      terms.set(fKey, (terms.get(fKey) ?? 0) + 1);
      addTermToSig(sig, fKey);
    }

    const prev = i > 0 ? active[i - 1] : undefined;
    if (prev) {
      const bg = `${prev.exact}_${tok.exact}`;
      bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
      if (prev.hasDiacritics || tok.hasDiacritics) {
        const fBg = `~${prev.folded}_${tok.folded}`;
        bigrams.set(fBg, (bigrams.get(fBg) ?? 0) + 1);
      }
    }
  }

  return {
    bag: {
      terms: boundFrequencyMap(terms, maxTerms),
      bigrams: boundFrequencyMap(bigrams, maxBigrams),
      length: active.length,
    },
    sig,
  };
}

export function buildQueryProfile(question: string): QueryProfile {
  const tokens = tokenizeRaw(question);
  const filtered: NormalizedToken[] = [];
  for (const tok of tokens) {
    if (!tok.isStopword) filtered.push(tok);
  }
  const active = filtered.length > 0 ? filtered : tokens;

  const conceptMap = new Map<string, number>();
  const conceptKeys: string[] = [];
  const termLookups = new Map<string, QueryTermLookup>();
  const bigramLookups = new Map<string, QueryTermLookup>();
  const sig = emptySig();

  const getConcept = (canonical: string): number => {
    const existing = conceptMap.get(canonical);
    if (existing !== undefined) return existing;
    if (conceptKeys.length >= MAX_QUERY_TERMS) return -1;
    const id = conceptKeys.length;
    conceptMap.set(canonical, id);
    conceptKeys.push(canonical);
    return id;
  };

  const addLookup = (
    target: Map<string, QueryTermLookup>,
    key: string,
    weight: number,
    conceptId: number,
    maxSize: number,
  ): void => {
    const existing = target.get(key);
    if (existing) {
      if (weight > existing.weight) existing.weight = weight;
      return;
    }
    if (target.size >= maxSize) return;
    target.set(key, { key, weight, conceptId });
  };

  for (let i = 0; i < active.length; i += 1) {
    const tok = active[i];
    if (!tok) continue;
    const conceptId = getConcept(tok.exact);
    if (conceptId < 0) break;

    addLookup(termLookups, tok.exact, 1.0, conceptId, MAX_QUERY_TERMS * 3);
    addTermToSig(sig, tok.exact);

    if (tok.hasDiacritics) {
      const fKey = `~${tok.folded}`;
      addLookup(termLookups, fKey, FOLDED_SAME_SCRIPT_WEIGHT, conceptId, MAX_QUERY_TERMS * 3);
      addLookup(termLookups, tok.folded, ACCENTED_TO_ASCII_WEIGHT, conceptId, MAX_QUERY_TERMS * 3);
      addTermToSig(sig, fKey);
      addTermToSig(sig, tok.folded);
    } else {
      const fKey = `~${tok.folded}`;
      addLookup(termLookups, fKey, FOLDED_CROSS_SCRIPT_WEIGHT, conceptId, MAX_QUERY_TERMS * 3);
      addTermToSig(sig, fKey);
    }

    const prev = i > 0 ? active[i - 1] : undefined;
    if (prev && bigramLookups.size < MAX_QUERY_BIGRAMS * 2) {
      const bgExact = `${prev.exact}_${tok.exact}`;
      addLookup(bigramLookups, bgExact, 1.0, conceptId, MAX_QUERY_BIGRAMS * 2);
      if (prev.hasDiacritics || tok.hasDiacritics) {
        addLookup(
          bigramLookups,
          `~${prev.folded}_${tok.folded}`,
          FOLDED_SAME_SCRIPT_WEIGHT,
          conceptId,
          MAX_QUERY_BIGRAMS * 2,
        );
        addLookup(
          bigramLookups,
          `${prev.folded}_${tok.folded}`,
          ACCENTED_TO_ASCII_WEIGHT,
          conceptId,
          MAX_QUERY_BIGRAMS * 2,
        );
      } else {
        addLookup(
          bigramLookups,
          `~${prev.folded}_${tok.folded}`,
          FOLDED_CROSS_SCRIPT_WEIGHT,
          conceptId,
          MAX_QUERY_BIGRAMS * 2,
        );
      }
    }
  }

  return {
    terms: Array.from(termLookups.values()),
    bigrams: Array.from(bigramLookups.values()),
    conceptCount: conceptKeys.length,
    conceptKeys,
    sig,
  };
}

export function computeIdf(df: number, totalCount: number): number {
  const n = Math.max(1, totalCount);
  const safeDf = Math.min(n, Math.max(0, df));
  return Math.log(1 + (n - safeDf + 0.5) / (safeDf + 0.5));
}

export type BagMatchResult = {
  score: number;
  matchedConcepts: Set<number>;
};

export function scoreTermBagBm25(
  bag: TermBag,
  query: QueryProfile,
  termIdf: Map<string, number>,
  bigramIdf: Map<string, number>,
  defaultIdf: number,
  avgLen: number,
  k1: number,
  b: number,
): BagMatchResult {
  const matchedConcepts = new Set<number>();
  if (bag.length === 0 || query.terms.length === 0) {
    return { score: 0, matchedConcepts };
  }

  const normDenom = 1 - b + b * (bag.length / Math.max(1, avgLen));
  const bestConceptScore = new Map<number, number>();

  for (const lookup of query.terms) {
    const tf = bag.terms.get(lookup.key);
    if (tf === undefined || tf <= 0) continue;
    const rawIdf = termIdf.get(lookup.key) ?? defaultIdf;
    let idf = rawIdf;
    if (lookup.weight < 1.0) {
      const conceptKey = query.conceptKeys[lookup.conceptId];
      if (conceptKey !== undefined) {
        const exactIdf = termIdf.get(conceptKey);
        if (exactIdf !== undefined && exactIdf < idf) idf = exactIdf;
      }
    }
    const bm25 = idf * ((tf * (k1 + 1)) / (tf + k1 * normDenom)) * lookup.weight;
    matchedConcepts.add(lookup.conceptId);
    const prev = bestConceptScore.get(lookup.conceptId) ?? 0;
    if (bm25 > prev) bestConceptScore.set(lookup.conceptId, bm25);
  }

  let score = 0;
  for (const val of bestConceptScore.values()) {
    score += val;
  }

  if (score > 0 && bag.bigrams.size > 0 && query.bigrams.length > 0) {
    let bigramScore = 0;
    const seenBg = new Set<string>();
    for (const lookup of query.bigrams) {
      const tf = bag.bigrams.get(lookup.key);
      if (tf === undefined || tf <= 0) continue;
      const canonical = lookup.key.startsWith('~') ? lookup.key.slice(1) : lookup.key;
      if (seenBg.has(canonical)) continue;
      seenBg.add(canonical);
      const idf = bigramIdf.get(lookup.key) ?? defaultIdf;
      bigramScore += idf * ((tf * (k1 + 1)) / (tf + k1 * normDenom)) * lookup.weight;
    }
    score += bigramScore * BIGRAM_WEIGHT;
  }

  return { score, matchedConcepts };
}

export function mergeSummaryMaps(
  sources: Array<{ terms: Map<string, number>; bigrams: Map<string, number>; boost: number }>,
  termIdf: Map<string, number>,
  bigramIdf: Map<string, number>,
  defaultIdf: number,
  maxTerms = MAX_SUMMARY_TERMS,
  maxBigrams = MAX_SUMMARY_BIGRAMS,
): TermBag {
  const combinedTerms = new Map<string, number>();
  const combinedBigrams = new Map<string, number>();
  let totalLen = 0;

  for (const src of sources) {
    for (const [k, tf] of src.terms) {
      const weight = tf * src.boost;
      combinedTerms.set(k, (combinedTerms.get(k) ?? 0) + weight);
      totalLen += tf;
    }
    for (const [k, tf] of src.bigrams) {
      const weight = tf * src.boost;
      combinedBigrams.set(k, (combinedBigrams.get(k) ?? 0) + weight);
    }
  }

  const pruneBySalience = (
    map: Map<string, number>,
    idfMap: Map<string, number>,
    limit: number,
  ): Map<string, number> => {
    if (map.size <= limit) return map;
    const scored = Array.from(map.entries()).map(([key, weight]) => {
      const idf = idfMap.get(key) ?? defaultIdf;
      const salience = idf * Math.log(1 + weight);
      return { key, weight, salience };
    });
    scored.sort((a, b) =>
      b.salience !== a.salience
        ? b.salience - a.salience
        : a.key < b.key
          ? -1
          : a.key > b.key
            ? 1
            : 0,
    );
    const kept = new Map<string, number>();
    const count = Math.min(limit, scored.length);
    for (let i = 0; i < count; i += 1) {
      const item = scored[i];
      if (item) kept.set(item.key, item.weight);
    }
    return kept;
  };

  const keptTerms = pruneBySalience(combinedTerms, termIdf, maxTerms);
  const keptBigrams = pruneBySalience(combinedBigrams, bigramIdf, maxBigrams);

  return {
    terms: keptTerms,
    bigrams: keptBigrams,
    length: Math.max(1, Math.min(totalLen, maxTerms * 3)),
  };
}
