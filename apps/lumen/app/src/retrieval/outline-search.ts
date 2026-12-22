import {
  BIGRAM_WEIGHT,
  FOLDED_CROSS_SCRIPT_WEIGHT,
  FOLDED_SAME_SCRIPT_WEIGHT,
  MAX_FLAT_DOC_BIGRAMS,
  MAX_FLAT_DOC_TERMS,
  MAX_NODE_BIGRAMS,
  MAX_NODE_TERMS,
  MAX_QUERY_BIGRAMS,
  MAX_QUERY_TERMS,
  MAX_SUMMARY_BIGRAMS,
  MAX_SUMMARY_TERMS,
  buildTermBag,
  computeIdf,
  hasSignatureHit,
  scoreTermBagBm25,
  type BagMatchResult,
  type QueryProfile,
  type TermBag,
} from './outline-terms';
import {
  COHESION_JACCARD_MIN,
  MAX_DOCS,
  MAX_DOC_CHARS,
  MAX_EXCERPT_CHARS,
  MAX_TITLE_CHARS,
  MAX_TOTAL_CHARS,
  MIN_COHESION_SPLIT_CHARS,
  SUMMARY_CHILD_BOOST,
  SUMMARY_HEADING_BOOST,
  TARGET_LEAF_CHARS,
  buildIndexedOutlineDoc,
  computeDocCharCaps,
  finalizeNodeSummaries,
  type IndexedOutlineDoc,
  type OutlineLeaf,
  type OutlineNode,
} from './outline-tree';
import type { Document, Hit } from './types';

export const RETRIEVAL_PARAMS = Object.freeze({
  limits: {
    maxDocs: MAX_DOCS,
    maxDocChars: MAX_DOC_CHARS,
    maxTotalChars: MAX_TOTAL_CHARS,
    maxTitleChars: MAX_TITLE_CHARS,
    maxExcerptChars: MAX_EXCERPT_CHARS,
    targetLeafChars: TARGET_LEAF_CHARS,
    minCohesionSplitChars: MIN_COHESION_SPLIT_CHARS,
    cohesionJaccardMin: COHESION_JACCARD_MIN,
    maxQueryTerms: MAX_QUERY_TERMS,
    maxQueryBigrams: MAX_QUERY_BIGRAMS,
    maxNodeTerms: MAX_NODE_TERMS,
    maxNodeBigrams: MAX_NODE_BIGRAMS,
    maxSummaryTerms: MAX_SUMMARY_TERMS,
    maxSummaryBigrams: MAX_SUMMARY_BIGRAMS,
    maxFlatDocTerms: MAX_FLAT_DOC_TERMS,
    maxFlatDocBigrams: MAX_FLAT_DOC_BIGRAMS,
  },
  coverage: { minConcepts: 5, fraction: 1 / 3 },
  bm25: {
    k1: 1.2,
    docB: 0.75,
    passageB: 0.45,
    leafB: 0.45,
    headingB: 0.25,
    summaryB: 0.35,
    bigramWeight: BIGRAM_WEIGHT,
    foldedSameScriptWeight: FOLDED_SAME_SCRIPT_WEIGHT,
    foldedCrossScriptWeight: FOLDED_CROSS_SCRIPT_WEIGHT,
  },
  outline: {
    rootBeamWidth: 8,
    beamWidth: 6,
    leafWeight: 1.0,
    headingWeight: 0.95,
    titleWeight: 0.32,
    synergyWeight: 0.55,
    repeatedHeadingDiscount: 0.2,
    noBodyFactor: 0.72,
    branchHeadingWeight: 1.4,
    branchSummaryWeight: 0.9,
    branchCoverageWeight: 0.65,
    branchSigEpsilon: 0.02,
    branchInheritedEpsilon: 0.005,
    summaryHeadingBoost: SUMMARY_HEADING_BOOST,
    summaryChildBoost: SUMMARY_CHILD_BOOST,
  },
  hybrid: {
    rrfK: 60,
    clauseWeight: 0.65,
    minClauseConcepts: 3,
    outlineWeight: 1.0,
    lexicalWeight: 0.85,
    vectorWeight: 0.9,
    lexicalExcerptOverrideRatio: 1.15,
  },
});

// Avoid sending a passage for a long question just because a generic word overlapped.
function enoughEvidence(query: QueryProfile, matches: number) {
  const { minConcepts, fraction } = RETRIEVAL_PARAMS.coverage;
  return matches > 0 && (query.conceptCount < minConcepts || matches >= query.conceptCount * fraction);
}

const TIE_EPSILON = 1e-12;
const EMPTY_MATCH: BagMatchResult = { score: 0, matchedConcepts: new Set<number>() };

export type PreparedCorpus = {
  indexedDocs: IndexedOutlineDoc[];
  docById: Map<string, IndexedOutlineDoc>;
  avgFlatDocLen: number;
  avgPassageLen: number;
  avgLeafLen: number;
  docTermIdf: Map<string, number>;
  docBigramIdf: Map<string, number>;
  defaultDocIdf: number;
  leafTermIdf: Map<string, number>;
  leafBigramIdf: Map<string, number>;
  defaultLeafIdf: number;
  flatInvertedIndex: Map<string, number[]>;
  outlineInvertedIndex: Map<string, number[]>;
};

export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareScoresDesc(aScore: number, bScore: number): number {
  const diff = bScore - aScore;
  return Math.abs(diff) <= TIE_EPSILON ? 0 : diff;
}

export function defaultSpanForDoc(doc: IndexedOutlineDoc): { start: number; end: number; path: string[] } {
  const firstLeaf = doc.leaves[0];
  if (firstLeaf) return { start: firstLeaf.start, end: firstLeaf.end, path: [...firstLeaf.path] };
  const firstPassage = doc.flatPassages[0];
  if (firstPassage) return { start: firstPassage.start, end: firstPassage.end, path: [] };
  return { start: 0, end: 0, path: [] };
}

export function makeHit(doc: IndexedOutlineDoc, start: number, end: number, path: string[], score: number): Hit {
  const safeStart = Math.max(0, Math.min(start, doc.text.length));
  const safeEnd = Math.max(safeStart, Math.min(end, Math.min(doc.text.length, safeStart + MAX_EXCERPT_CHARS)));
  return {
    id: doc.id,
    path: [...path],
    excerpt: doc.text.slice(safeStart, safeEnd),
    start: safeStart,
    end: safeEnd,
    score: Number.isFinite(score) && score > 0 ? score : 0,
  };
}

function addPosting(index: Map<string, number[]>, term: string, docIndex: number): void {
  const list = index.get(term);
  if (!list) index.set(term, [docIndex]);
  else if (list[list.length - 1] !== docIndex) list.push(docIndex);
}

function collectNodeHeadingTerms(node: OutlineNode, into: Set<string>): void {
  for (const k of node.headingTerms.terms.keys()) into.add(k);
  for (const child of node.children) collectNodeHeadingTerms(child, into);
}

export function buildPreparedCorpus(documents: Document[]): PreparedCorpus {
  const uniqueDocs: Document[] = [];
  const seenDocIds = new Set<string>();
  for (const doc of documents) {
    if (uniqueDocs.length >= MAX_DOCS) break;
    if (seenDocIds.has(doc.id)) continue;
    seenDocIds.add(doc.id);
    uniqueDocs.push(doc);
  }

  const charCaps = computeDocCharCaps(uniqueDocs.map((d) => d.text.length));
  const indexedDocs: IndexedOutlineDoc[] = [];
  const docById = new Map<string, IndexedOutlineDoc>();
  const docTermDf = new Map<string, number>();
  const docBigramDf = new Map<string, number>();
  const leafTermDf = new Map<string, number>();
  const leafBigramDf = new Map<string, number>();
  const flatInvertedIndex = new Map<string, number[]>();
  const outlineInvertedIndex = new Map<string, number[]>();

  let totalFlatDocLen = 0;
  let totalPassageLen = 0;
  let totalPassages = 0;
  let totalLeafLen = 0;
  let totalLeaves = 0;

  for (let i = 0; i < uniqueDocs.length; i += 1) {
    const rawDoc = uniqueDocs[i];
    if (!rawDoc) continue;
    const indexed = buildIndexedOutlineDoc(rawDoc, i, charCaps[i] ?? 0);
    indexedDocs.push(indexed);
    docById.set(indexed.id, indexed);

    totalFlatDocLen += indexed.flatTerms.length;
    for (const term of indexed.flatTerms.terms.keys()) {
      docTermDf.set(term, (docTermDf.get(term) ?? 0) + 1);
      addPosting(flatInvertedIndex, term, i);
    }
    for (const bg of indexed.flatTerms.bigrams.keys()) {
      docBigramDf.set(bg, (docBigramDf.get(bg) ?? 0) + 1);
    }
    for (const p of indexed.flatPassages) {
      totalPassageLen += p.terms.length;
      totalPassages += 1;
    }

    const outlineDocTerms = new Set<string>();
    for (const k of indexed.titleTerms.terms.keys()) outlineDocTerms.add(k);
    collectNodeHeadingTerms(indexed.root, outlineDocTerms);

    for (const leaf of indexed.leaves) {
      totalLeafLen += leaf.terms.length;
      totalLeaves += 1;
      for (const term of leaf.terms.terms.keys()) {
        leafTermDf.set(term, (leafTermDf.get(term) ?? 0) + 1);
        outlineDocTerms.add(term);
      }
      for (const bg of leaf.terms.bigrams.keys()) {
        leafBigramDf.set(bg, (leafBigramDf.get(bg) ?? 0) + 1);
      }
    }
    for (const term of outlineDocTerms) addPosting(outlineInvertedIndex, term, i);
  }

  const docCount = indexedDocs.length;
  const avgFlatDocLen = docCount > 0 ? Math.max(1, totalFlatDocLen / docCount) : 1;
  const avgPassageLen = totalPassages > 0 ? Math.max(1, totalPassageLen / totalPassages) : 1;
  const avgLeafLen = totalLeaves > 0 ? Math.max(1, totalLeafLen / totalLeaves) : 1;

  const docTermIdf = new Map<string, number>();
  for (const [term, df] of docTermDf) docTermIdf.set(term, computeIdf(df, docCount));
  const docBigramIdf = new Map<string, number>();
  for (const [bg, df] of docBigramDf) docBigramIdf.set(bg, computeIdf(df, docCount));
  const defaultDocIdf = computeIdf(0, docCount);

  const leafCountForIdf = Math.max(1, totalLeaves);
  const leafTermIdf = new Map<string, number>();
  for (const [term, df] of leafTermDf) leafTermIdf.set(term, computeIdf(df, leafCountForIdf));
  const leafBigramIdf = new Map<string, number>();
  for (const [bg, df] of leafBigramDf) leafBigramIdf.set(bg, computeIdf(df, leafCountForIdf));
  const defaultLeafIdf = computeIdf(0, leafCountForIdf);

  for (const doc of indexedDocs) {
    finalizeNodeSummaries(doc.root, leafTermIdf, leafBigramIdf, defaultLeafIdf);
  }

  return {
    indexedDocs,
    docById,
    avgFlatDocLen,
    avgPassageLen,
    avgLeafLen,
    docTermIdf,
    docBigramIdf,
    defaultDocIdf,
    leafTermIdf,
    leafBigramIdf,
    defaultLeafIdf,
    flatInvertedIndex,
    outlineInvertedIndex,
  };
}

export function runLexicalSearch(corpus: PreparedCorpus, query: QueryProfile, limit: number): Hit[] {
  if (query.terms.length === 0 || corpus.indexedDocs.length === 0) return [];

  const candidateIndices = new Set<number>();
  for (const lookup of query.terms) {
    const posting = corpus.flatInvertedIndex.get(lookup.key);
    if (!posting) continue;
    for (const idx of posting) candidateIndices.add(idx);
  }
  if (candidateIndices.size === 0) return [];

  const scored: Array<{ doc: IndexedOutlineDoc; start: number; end: number; score: number }> = [];
  const { k1, docB, passageB } = RETRIEVAL_PARAMS.bm25;

  for (const idx of candidateIndices) {
    const doc = corpus.indexedDocs[idx];
    if (!doc) continue;
    const docRes = scoreTermBagBm25(
      doc.flatTerms,
      query,
      corpus.docTermIdf,
      corpus.docBigramIdf,
      corpus.defaultDocIdf,
      corpus.avgFlatDocLen,
      k1,
      docB,
    );
    if (docRes.score <= 0 || !enoughEvidence(query, docRes.matchedConcepts.size)) continue;

    let bestStart = 0;
    let bestEnd = 0;
    let bestPassageScore = -1;

    for (const passage of doc.flatPassages) {
      const pRes = scoreTermBagBm25(
        passage.terms,
        query,
        corpus.docTermIdf,
        corpus.docBigramIdf,
        corpus.defaultDocIdf,
        corpus.avgPassageLen,
        k1,
        passageB,
      );
      const coverage = query.conceptCount > 0 ? pRes.matchedConcepts.size / query.conceptCount : 0;
      const pScore = pRes.score * (0.7 + 0.3 * coverage);
      if (
        pScore > bestPassageScore + TIE_EPSILON ||
        (Math.abs(pScore - bestPassageScore) <= TIE_EPSILON && passage.start < bestStart)
      ) {
        bestPassageScore = pScore;
        bestStart = passage.start;
        bestEnd = passage.end;
      }
    }

    if (bestPassageScore < 0) {
      const firstP = doc.flatPassages[0];
      if (firstP) {
        bestStart = firstP.start;
        bestEnd = firstP.end;
      }
    }
    scored.push({ doc, start: bestStart, end: bestEnd, score: docRes.score });
  }

  scored.sort((a, b) => compareScoresDesc(a.score, b.score) || compareIds(a.doc.id, b.doc.id));

  const out: Hit[] = [];
  const count = Math.min(limit, scored.length);
  for (let i = 0; i < count; i += 1) {
    const item = scored[i];
    if (item) out.push(makeHit(item.doc, item.start, item.end, [], item.score));
  }
  return out;
}

export function runOutlineSearch(corpus: PreparedCorpus, query: QueryProfile, limit: number): Hit[] {
  if (query.terms.length === 0 || corpus.indexedDocs.length === 0) return [];

  const candidateIndices = new Set<number>();
  for (const lookup of query.terms) {
    const posting = corpus.outlineInvertedIndex.get(lookup.key);
    if (!posting) continue;
    for (const idx of posting) candidateIndices.add(idx);
  }
  if (candidateIndices.size === 0) return [];

  const conceptWeights: number[] = new Array<number>(query.conceptCount);
  let totalConceptWeight = 0;
  for (let c = 0; c < query.conceptCount; c += 1) {
    const key = query.conceptKeys[c];
    const w = key !== undefined ? (corpus.leafTermIdf.get(key) ?? corpus.defaultLeafIdf) : corpus.defaultLeafIdf;
    conceptWeights[c] = w;
    totalConceptWeight += w;
  }
  if (totalConceptWeight <= 0) totalConceptWeight = 1;

  const sumConceptWeight = (concepts: Set<number>): number => {
    let sum = 0;
    for (const c of concepts) sum += conceptWeights[c] ?? 0;
    return sum;
  };

  const { k1, leafB, headingB, summaryB } = RETRIEVAL_PARAMS.bm25;
  const op = RETRIEVAL_PARAMS.outline;
  const scoredDocs: Array<{ doc: IndexedOutlineDoc; start: number; end: number; path: string[]; score: number }> = [];

  for (const idx of candidateIndices) {
    const doc = corpus.indexedDocs[idx];
    if (!doc) continue;

    const titleRes =
      doc.titleTerms.length > 0
        ? scoreTermBagBm25(
            doc.titleTerms,
            query,
            corpus.leafTermIdf,
            corpus.leafBigramIdf,
            corpus.defaultLeafIdf,
            8,
            k1,
            headingB,
          )
        : EMPTY_MATCH;

    let bestScore = 0;
    let bestLeaf: OutlineLeaf | undefined;

    const evaluateLeaf = (leaf: OutlineLeaf, ancestorConcepts: Set<number>, ancestorHeadingScore: number): void => {
      const leafRes = scoreTermBagBm25(
        leaf.terms,
        query,
        corpus.leafTermIdf,
        corpus.leafBigramIdf,
        corpus.defaultLeafIdf,
        corpus.avgLeafLen,
        k1,
        leafB,
      );
      if (leafRes.score <= 0 && ancestorHeadingScore <= 0 && titleRes.score <= 0) return;

      const combined = new Set<number>(ancestorConcepts);
      for (const c of leafRes.matchedConcepts) combined.add(c);
      if (!enoughEvidence(query, combined.size)) return;

      const combinedCoverage = sumConceptWeight(combined) / totalConceptWeight;
      let complementaryWeight = 0;
      if (ancestorConcepts.size > 0 && leafRes.matchedConcepts.size > 0) {
        let ancestorOnly = 0;
        let leafOnly = 0;
        for (const c of ancestorConcepts) {
          if (!leafRes.matchedConcepts.has(c)) ancestorOnly += conceptWeights[c] ?? 0;
        }
        for (const c of leafRes.matchedConcepts) {
          if (!ancestorConcepts.has(c)) leafOnly += conceptWeights[c] ?? 0;
        }
        complementaryWeight = ancestorOnly < leafOnly ? ancestorOnly : leafOnly;
      }

      const baseEvidence =
        leafRes.score * op.leafWeight + ancestorHeadingScore * op.headingWeight + titleRes.score * op.titleWeight;
      const coverageLift = 0.55 + 0.9 * combinedCoverage + 0.35 * combinedCoverage * combinedCoverage;
      const finalScore =
        (baseEvidence + complementaryWeight * op.synergyWeight) *
        coverageLift *
        (leafRes.score > 0 ? 1.0 : op.noBodyFactor);
      if (finalScore <= 0) return;

      if (
        bestLeaf === undefined ||
        finalScore > bestScore + TIE_EPSILON ||
        (Math.abs(finalScore - bestScore) <= TIE_EPSILON && leaf.start < bestLeaf.start)
      ) {
        bestScore = finalScore;
        bestLeaf = leaf;
      }
    };

    const traverse = (
      node: OutlineNode,
      ancestorConcepts: Set<number>,
      ancestorHeadingScore: number,
      depth: number,
    ): void => {
      for (const leaf of node.leaves) evaluateLeaf(leaf, ancestorConcepts, ancestorHeadingScore);
      if (node.children.length === 0) return;

      const candidates: Array<{
        child: OutlineNode;
        hRes: BagMatchResult;
        branchScore: number;
        hasDirectSignal: boolean;
      }> = [];

      for (const child of node.children) {
        const hRes =
          child.headingTerms.length > 0
            ? scoreTermBagBm25(
                child.headingTerms,
                query,
                corpus.leafTermIdf,
                corpus.leafBigramIdf,
                corpus.defaultLeafIdf,
                6,
                k1,
                headingB,
              )
            : EMPTY_MATCH;
        const sRes =
          child.summaryTerms.length > 0
            ? scoreTermBagBm25(
                child.summaryTerms,
                query,
                corpus.leafTermIdf,
                corpus.leafBigramIdf,
                corpus.defaultLeafIdf,
                36,
                k1,
                summaryB,
              )
            : EMPTY_MATCH;
        const sigHit = hasSignatureHit(child.sig, query.sig);
        const directSignal =
          hRes.score * op.branchHeadingWeight +
          sRes.score * op.branchSummaryWeight +
          (sigHit ? op.branchSigEpsilon : 0);

        if (directSignal > 0) {
          const branchConcepts = new Set<number>(ancestorConcepts);
          for (const c of hRes.matchedConcepts) branchConcepts.add(c);
          for (const c of sRes.matchedConcepts) branchConcepts.add(c);
          const branchCoverage = sumConceptWeight(branchConcepts) / totalConceptWeight;
          candidates.push({
            child,
            hRes,
            branchScore: directSignal + branchCoverage * op.branchCoverageWeight,
            hasDirectSignal: true,
          });
        } else if (ancestorHeadingScore > 0 || titleRes.score > 0) {
          candidates.push({ child, hRes, branchScore: op.branchInheritedEpsilon, hasDirectSignal: false });
        }
      }

      if (candidates.length === 0) return;
      candidates.sort((a, b) => compareScoresDesc(a.branchScore, b.branchScore) || a.child.start - b.child.start);

      const hasAnyDirect = candidates[0]?.hasDirectSignal ?? false;
      const beamLimit = hasAnyDirect ? (depth === 0 ? op.rootBeamWidth : op.beamWidth) : 1;
      const count = Math.min(beamLimit, candidates.length);

      for (let i = 0; i < count; i += 1) {
        const cand = candidates[i];
        if (!cand) continue;
        if (hasAnyDirect && !cand.hasDirectSignal) break;

        const nextConcepts = new Set<number>(ancestorConcepts);
        let newConceptCount = 0;
        for (const c of cand.hRes.matchedConcepts) {
          if (!ancestorConcepts.has(c)) newConceptCount += 1;
          nextConcepts.add(c);
        }
        const headingContrib =
          cand.hRes.score > 0
            ? newConceptCount > 0
              ? cand.hRes.score
              : cand.hRes.score * op.repeatedHeadingDiscount
            : 0;
        traverse(cand.child, nextConcepts, ancestorHeadingScore + headingContrib, depth + 1);
      }
    };

    traverse(doc.root, new Set<number>(titleRes.matchedConcepts), 0, 0);

    if (bestLeaf && bestScore > 0) {
      scoredDocs.push({ doc, start: bestLeaf.start, end: bestLeaf.end, path: bestLeaf.path, score: bestScore });
    } else if (doc.leaves.length === 0 && enoughEvidence(query, titleRes.matchedConcepts.size)) {
      const titleCov = sumConceptWeight(titleRes.matchedConcepts) / totalConceptWeight;
      const titleOnlyScore = titleRes.score * op.titleWeight * (0.55 + 0.9 * titleCov) * op.noBodyFactor;
      if (titleOnlyScore > 0) {
        scoredDocs.push({ doc, start: 0, end: 0, path: [], score: titleOnlyScore });
      }
    }
  }

  scoredDocs.sort((a, b) => compareScoresDesc(a.score, b.score) || compareIds(a.doc.id, b.doc.id));

  const out: Hit[] = [];
  const count = Math.min(limit, scoredDocs.length);
  for (let i = 0; i < count; i += 1) {
    const item = scoredDocs[i];
    if (item) out.push(makeHit(item.doc, item.start, item.end, item.path, item.score));
  }
  return out;
}

export function scoreExcerptEvidence(
  corpus: PreparedCorpus,
  query: QueryProfile,
  excerpt: string,
  path: string[],
): number {
  if (query.terms.length === 0 || (excerpt.length === 0 && path.length === 0)) return 0;
  const { k1, leafB, headingB } = RETRIEVAL_PARAMS.bm25;
  const bodyBag: TermBag = buildTermBag(excerpt, MAX_NODE_TERMS, MAX_NODE_BIGRAMS).bag;
  const bodyRes = scoreTermBagBm25(
    bodyBag,
    query,
    corpus.leafTermIdf,
    corpus.leafBigramIdf,
    corpus.defaultLeafIdf,
    corpus.avgLeafLen,
    k1,
    leafB,
  );
  const pathText = path.join(' ');
  const pathRes =
    pathText.length > 0
      ? scoreTermBagBm25(
          buildTermBag(pathText, 64, 48).bag,
          query,
          corpus.leafTermIdf,
          corpus.leafBigramIdf,
          corpus.defaultLeafIdf,
          8,
          k1,
          headingB,
        )
      : EMPTY_MATCH;
  const combined = new Set<number>(bodyRes.matchedConcepts);
  for (const c of pathRes.matchedConcepts) combined.add(c);
  const cov = query.conceptCount > 0 ? combined.size / query.conceptCount : 0;
  return (bodyRes.score + pathRes.score * 0.75) * (0.65 + 0.7 * cov);
}
