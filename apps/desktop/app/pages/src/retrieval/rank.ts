import {
  RETRIEVAL_PARAMS,
  buildPreparedCorpus,
  compareIds,
  compareScoresDesc,
  defaultSpanForDoc,
  makeHit,
  runLexicalSearch,
  runOutlineSearch,
  scoreExcerptEvidence,
  takeHits,
  type PreparedCorpus,
} from './outline-search';
import { buildQueryProfile, type QueryProfile } from './outline-terms';
import { findPathAtOffset, type IndexedOutlineDoc } from './outline-tree';
import { strongest, withSentences } from './long-question';
import { onOneLine } from './one-line';
import type { Document, Hit, Method } from './types';
import { normalized } from '../domain/unicode';

export { RETRIEVAL_PARAMS };

function runClassic(corpus: PreparedCorpus, limit: number, vectorIds?: string[]): Hit[] {
  const selected: IndexedOutlineDoc[] = [];
  if (vectorIds && vectorIds.length > 0) {
    const seen = new Set<string>();
    for (const vid of vectorIds) {
      if (selected.length >= limit) break;
      if (seen.has(vid)) continue;
      const doc = corpus.docById.get(vid);
      if (!doc) continue;
      seen.add(vid);
      selected.push(doc);
    }
  } else {
    const count = Math.min(limit, corpus.indexedDocs.length);
    for (let i = 0; i < count; i += 1) {
      const doc = corpus.indexedDocs[i];
      if (doc) selected.push(doc);
    }
  }

  const hits: Hit[] = [];
  for (let i = 0; i < selected.length; i += 1) {
    const doc = selected[i];
    if (!doc) continue;
    const span = defaultSpanForDoc(doc);
    hits.push(makeHit(doc, span.start, span.end, span.path, 1 / (i + 1)));
  }
  return hits;
}

function runHybrid(
  corpus: PreparedCorpus,
  query: QueryProfile,
  question: string,
  limit: number,
  vectorIds?: string[],
): Hit[] {
  if (corpus.indexedDocs.length === 0) return [];
  const poolLimit = Math.min(corpus.indexedDocs.length, Math.max(limit * 4, 32));
  const outlineHits = runOutlineSearch(corpus, query, poolLimit);
  const lexicalHits = runLexicalSearch(corpus, query, poolLimit);

  const outlineById = new Map<string, { hit: Hit; rank: number }>();
  for (let i = 0; i < outlineHits.length; i += 1) {
    const h = outlineHits[i];
    if (h) outlineById.set(h.id, { hit: h, rank: i + 1 });
  }

  const lexicalById = new Map<string, { hit: Hit; rank: number }>();
  for (let i = 0; i < lexicalHits.length; i += 1) {
    const h = lexicalHits[i];
    if (h) lexicalById.set(h.id, { hit: h, rank: i + 1 });
  }

  const placed = (hit: Hit) => ({ ...hit, doc: corpus.docById.get(hit.id)! });
  // Independent parts of one question may be answered by different documents.
  // Keep the full question as the main signal and bound the extra work to two lookups.
  const clauses = normalized(question).split(/\s+(?:and|và)\s+/iu, 3);
  const clauseHits = new Map<string, { hit: Hit; rank: number }>();
  if (clauses.length === 2) {
    const profiles = clauses.map(buildQueryProfile);
    if (profiles.every(p => p.conceptCount >= RETRIEVAL_PARAMS.hybrid.minClauseConcepts)) {
      for (const profile of profiles) {
        const found = runOutlineSearch(corpus, profile, poolLimit);
        const matches = strongest(corpus, query, found.map(placed), [...outlineHits.slice(0, 1), ...lexicalHits.slice(0, 1)].map(placed));
        for (const [index, hit] of matches.entries()) {
          if ((clauseHits.get(hit.id)?.rank ?? Infinity) > index + 1) {
            clauseHits.set(hit.id, { hit, rank: index + 1 });
          }
        }
      }
    }
  }

  const vectorRankById = new Map<string, number>();
  if (vectorIds && vectorIds.length > 0) {
    let rank = 1;
    for (const vid of vectorIds) {
      if (vectorRankById.has(vid) || !corpus.docById.has(vid)) continue;
      vectorRankById.set(vid, rank);
      rank += 1;
    }
  }

  const allCandidateIds = new Set<string>();
  for (const id of outlineById.keys()) allCandidateIds.add(id);
  for (const id of lexicalById.keys()) allCandidateIds.add(id);
  for (const id of clauseHits.keys()) allCandidateIds.add(id);
  for (const id of vectorRankById.keys()) allCandidateIds.add(id);

  if (allCandidateIds.size === 0) return [];

  const hp = RETRIEVAL_PARAMS.hybrid;
  const fused: Array<{
    doc: IndexedOutlineDoc;
    start: number;
    end: number;
    path: string[];
    rrfScore: number;
    wordScore: number;
    meaningRank: number;
    evidenceScore: number;
  }> = [];

  for (const id of allCandidateIds) {
    const doc = corpus.docById.get(id);
    if (!doc) continue;

    const oEntry = outlineById.get(id);
    const lEntry = lexicalById.get(id);
    const clause = clauseHits.get(id);
    const vRank = vectorRankById.get(id);
    // Something is always nearest in meaning. Far down that list and without a shared word it is no evidence.
    if (!oEntry && !lEntry && !clause && (vRank ?? Infinity) > hp.meaningAlone) continue;

    let rrfScore = 0;
    if (oEntry) rrfScore += hp.outlineWeight / (hp.rrfK + oEntry.rank);
    if (lEntry) rrfScore += hp.lexicalWeight / (hp.rrfK + lEntry.rank);
    if (clause) rrfScore += hp.clauseWeight / (hp.rrfK + clause.rank);
    const wordScore = rrfScore;
    if (vRank !== undefined) rrfScore += hp.vectorWeight / (hp.rrfK + vRank);

    let chosenStart = 0;
    let chosenEnd = 0;
    let chosenPath: string[] = [];
    let evidenceScore = 0;

    if (oEntry && lEntry) {
      const oEv = scoreExcerptEvidence(corpus, query, oEntry.hit.excerpt, oEntry.hit.path);
      const lexPath = findPathAtOffset(doc.root, lEntry.hit.start);
      const lEv = scoreExcerptEvidence(corpus, query, lEntry.hit.excerpt, lexPath);
      if (lEv > oEv * hp.lexicalExcerptOverrideRatio) {
        chosenStart = lEntry.hit.start;
        chosenEnd = lEntry.hit.end;
        chosenPath = lexPath;
        evidenceScore = lEv;
      } else {
        chosenStart = oEntry.hit.start;
        chosenEnd = oEntry.hit.end;
        chosenPath = oEntry.hit.path;
        evidenceScore = oEv;
      }
    } else if (oEntry) {
      chosenStart = oEntry.hit.start;
      chosenEnd = oEntry.hit.end;
      chosenPath = oEntry.hit.path;
      evidenceScore = scoreExcerptEvidence(corpus, query, oEntry.hit.excerpt, oEntry.hit.path);
    } else if (lEntry) {
      chosenStart = lEntry.hit.start;
      chosenEnd = lEntry.hit.end;
      chosenPath = findPathAtOffset(doc.root, lEntry.hit.start);
      evidenceScore = scoreExcerptEvidence(corpus, query, lEntry.hit.excerpt, chosenPath);
    } else if (clause) {
      const { start, end, path, excerpt } = clause.hit;
      chosenStart = start;
      chosenEnd = end;
      chosenPath = path;
      evidenceScore = scoreExcerptEvidence(corpus, query, excerpt, path);
    } else {
      const def = defaultSpanForDoc(doc);
      chosenStart = def.start;
      chosenEnd = def.end;
      chosenPath = def.path;
      evidenceScore = 0;
    }

    fused.push({
      doc,
      start: chosenStart,
      end: chosenEnd,
      path: chosenPath,
      rrfScore,
      wordScore,
      meaningRank: vRank ?? Infinity,
      evidenceScore,
    });
  }

  fused.sort(
    (a, b) =>
      compareScoresDesc(a.rrfScore, b.rrfScore) ||
      compareScoresDesc(a.evidenceScore, b.evidenceScore) ||
      compareIds(a.doc.id, b.doc.id),
  );

  // Together they favour what both lists hold. The best of each list alone also gets a place near the top: records
  // that are not indexed yet have no meaning rank, and a question in other words or another language shares no word.
  const words = vectorRankById.size ? [...fused].sort((a, b) => compareScoresDesc(a.wordScore, b.wordScore)).filter((item) => item.wordScore > 0) : [];
  const meaning = [...fused].sort((a, b) => a.meaningRank - b.meaningRank).filter((item) => item.meaningRank < Infinity);
  const first = Array.from({ length: hp.bestAlone }, (_, at) => [fused[at], words[at], meaning[at]]).flat().filter((item) => item !== undefined);
  const order = [...new Set([...first, ...fused])];

  return takeHits(corpus, order.map((item) => makeHit(item.doc, item.start, item.end, item.path, item.rrfScore)), limit);
}

export function prepare(
  documents: Document[],
): (question: string, method: Method, limit: number, vectorIds?: string[], weaker?: boolean) => Hit[] {
  const corpus = buildPreparedCorpus(documents);

  return (question: string, method: Method, limit: number, vectorIds?: string[], weaker = false): Hit[] => {
    if (!Number.isFinite(limit) || limit <= 0 || corpus.indexedDocs.length === 0) return [];
    const effectiveLimit = Math.floor(limit);
    if (effectiveLimit <= 0) return [];

    if (method === 'classic') return runClassic(corpus, effectiveLimit, vectorIds);

    const query = { ...withSentences(question, buildQueryProfile(question)), weaker };
    const hits = method === 'lexical' ? runLexicalSearch(corpus, query, effectiveLimit)
      : method === 'outline' ? runOutlineSearch(corpus, query, effectiveLimit)
        : runHybrid(corpus, query, question, effectiveLimit, vectorIds);
    return hits.map((hit) => onOneLine(corpus.docById.get(hit.id)!, hit, query));
  };
}
