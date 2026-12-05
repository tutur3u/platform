import type { EvidenceGraph, SourcePage } from '@tuturuuu/research-core';
import type {
  TruthDocument,
  TruthEntity,
  TruthFact,
  TruthMention,
  TruthView,
} from '@tuturuuu/research-generator';
import {
  containsPhrase,
  mentionsAmount,
  mentionsDate,
  normalizeText,
  spanSupportsClaim,
} from './normalize';
import type { DocumentResult, FactResult, Tally } from './types';

/** Lookup tables over one split's ground truth. */
export class TruthIndex {
  readonly facts: ReadonlyMap<string, TruthFact>;
  readonly entities: ReadonlyMap<string, TruthEntity>;
  readonly documents: ReadonlyMap<string, TruthDocument>;
  readonly mentions: ReadonlyMap<string, readonly TruthMention[]>;
  readonly edgesByFact: ReadonlyMap<string, readonly [string, string][]>;

  constructor(readonly view: TruthView) {
    this.facts = new Map(view.facts.map((fact) => [fact.id, fact]));
    this.entities = new Map(view.entities.map((entity) => [entity.id, entity]));
    this.documents = new Map(view.documents.map((doc) => [doc.path, doc]));
    const mentions = new Map<string, TruthMention[]>();
    for (const mention of view.mentions) {
      const list = mentions.get(mention.documentPath) ?? [];
      list.push(mention);
      mentions.set(mention.documentPath, list);
    }
    this.mentions = mentions;
    const edges = new Map<string, [string, string][]>();
    for (const edge of view.edges) {
      const list = edges.get(edge.factId) ?? [];
      list.push([edge.fromEntityId, edge.toEntityId]);
      edges.set(edge.factId, list);
    }
    this.edgesByFact = edges;
  }

  /** Format and noise of a document; an attachment or member reports its top-level file. */
  facets(path: string): { format: string; noise: string[] } {
    const document = this.documents.get(path);
    const parent = document?.parentPath
      ? this.documents.get(document.parentPath)
      : undefined;
    return {
      format: parent?.format ?? document?.format ?? 'unknown',
      noise: [
        ...new Set([...(parent?.noise ?? []), ...(document?.noise ?? [])]),
      ],
    };
  }

  /** Every document path of the split that carries at least one mention. */
  mentionedPaths(): string[] {
    return [...this.mentions.keys()].sort();
  }
}

const sentenceChannels = new Set(['text-layer', 'email-body']);

/** Fragments a citation must contain; a text mention's first entry is its whole sentence. */
function keyFragments(mention: TruthMention): readonly string[] {
  return sentenceChannels.has(mention.channel) && mention.evidence.length > 1
    ? mention.evidence.slice(1)
    : mention.evidence;
}

function coverage(mention: TruthMention, span: string): number {
  const fragments = keyFragments(mention);
  if (fragments.length === 0) return 0;
  const hits = fragments.filter((fragment) =>
    containsPhrase(span, fragment)
  ).length;
  return hits / fragments.length;
}

const dateFields = new Set(['date', 'opened', 'filed']);

/** The first value of the truth fact the predicted claim gets wrong, or null when it is right. */
export function wrongField(
  fact: TruthFact,
  index: TruthIndex,
  claim: string,
  entityNames: readonly string[]
): string | null {
  const text = [claim, ...entityNames].join(' \n ');
  for (const entityId of fact.entityIds) {
    const entity = index.entities.get(entityId);
    if (!entity || entity.kind === 'transaction') continue;
    if (!containsPhrase(text, entity.name)) return `entity:${entity.kind}`;
  }
  for (const [key, value] of Object.entries(fact.values)) {
    if (key === 'amount' && !mentionsAmount(claim, value)) return 'amount';
    if (dateFields.has(key) && !mentionsDate(claim, String(value)))
      return 'date';
    if (key === 'reference' && !containsPhrase(text, String(value)))
      return 'reference';
  }
  return null;
}

function tally(predicted: Set<string>, truth: Set<string>): Tally {
  let truePositive = 0;
  for (const value of predicted) if (truth.has(value)) truePositive++;
  return {
    truePositive,
    falsePositive: predicted.size - truePositive,
    falseNegative: truth.size - truePositive,
  };
}

function pairKey(left: string, right: string): string {
  return JSON.stringify([left, right].sort());
}

function mentionResult(
  index: TruthIndex,
  path: string,
  mention: TruthMention,
  outcome: FactResult['outcome'],
  field: string
): FactResult {
  const facets = index.facets(path);
  return {
    documentPath: path,
    outcome,
    factId: mention.factId,
    factKind: index.facts.get(mention.factId)?.kind,
    field,
    format: facets.format,
    language: mention.language,
    channel: mention.channel,
    noise: facets.noise,
  };
}

/** Truth results for a document the reader or the model never produced facts for. */
export function missedDocument(
  index: TruthIndex,
  path: string,
  field: string
): FactResult[] {
  return (index.mentions.get(path) ?? []).map((mention) =>
    mentionResult(index, path, mention, 'missed', field)
  );
}

/** Normalized entity names and unordered entity-name pairs the truth expects on a document. */
export function truthSets(
  index: TruthIndex,
  path: string
): { entities: Set<string>; links: Set<string> } {
  const entities = new Set<string>();
  const links = new Set<string>();
  const factIds = new Set(
    (index.mentions.get(path) ?? []).map((mention) => mention.factId)
  );
  for (const factId of factIds) {
    for (const id of index.facts.get(factId)?.entityIds ?? []) {
      const name = index.entities.get(id)?.name;
      if (name) entities.add(normalizeText(name));
    }
    for (const [from, to] of index.edgesByFact.get(factId) ?? []) {
      const left = index.entities.get(from)?.name;
      const right = index.entities.get(to)?.name;
      if (left && right)
        links.add(pairKey(normalizeText(left), normalizeText(right)));
    }
  }
  return { entities, links };
}

export interface ScoreInput {
  path: string;
  pages: readonly SourcePage[];
  graph: EvidenceGraph;
  candidates: number;
}

/** Scores one document's extracted graph against the truth mentions on it. */
export function scoreDocument(
  index: TruthIndex,
  input: ScoreInput
): Omit<DocumentResult, 'outcome' | 'attempts'> {
  const mentions = index.mentions.get(input.path) ?? [];
  const pageText = new Map(input.pages.map(({ page, text }) => [page, text]));
  const entityNames = new Map(
    input.graph.entities.map((entity) => [entity.id, entity.name])
  );
  const facts: FactResult[] = [];
  const matched = new Map<TruthMention, string | null>();
  let supported = 0;

  for (const fact of input.graph.facts) {
    const span = fact.spans
      .map(
        ({ page, start, end }) => pageText.get(page)?.slice(start, end) ?? ''
      )
      .join('\n');
    if (spanSupportsClaim(fact.claim, span)) supported++;
    const page = fact.spans[0]?.page;
    let best: TruthMention | undefined;
    let bestCoverage = 0;
    for (const mention of mentions) {
      if (mention.page !== page) continue;
      const value = coverage(mention, span);
      if (value > bestCoverage) {
        best = mention;
        bestCoverage = value;
      }
    }
    if (!best || bestCoverage < 0.5) {
      const facets = index.facets(input.path);
      facts.push({
        documentPath: input.path,
        outcome: 'unsupported',
        field: 'unsupported',
        format: facets.format,
        language: 'unknown',
        channel: 'unknown',
        noise: facets.noise,
      });
      continue;
    }
    const truthFact = index.facts.get(best.factId);
    const names = fact.entityIds.flatMap((id) => entityNames.get(id) ?? []);
    const wrong = truthFact
      ? wrongField(truthFact, index, fact.claim, names)
      : 'unknown';
    const previous = matched.get(best);
    if (previous === null) {
      // A second prediction for a fact already found right adds nothing.
      facts.push(
        mentionResult(index, input.path, best, 'unsupported', 'duplicate')
      );
      continue;
    }
    if (previous === undefined || wrong === null) matched.set(best, wrong);
  }

  let predictedRight = 0;
  for (const mention of mentions) {
    const state = matched.get(mention);
    if (state === null) predictedRight++;
    facts.push(
      mentionResult(
        index,
        input.path,
        mention,
        state === null ? 'right' : state === undefined ? 'missed' : 'wrong',
        state === null ? 'none' : (state ?? 'missing')
      )
    );
  }

  const { entities: truthEntities, links: truthLinks } = truthSets(
    index,
    input.path
  );
  const predictedEntities = new Set(
    input.graph.entities.map((entity) => normalizeText(entity.name))
  );
  const predictedLinks = new Set(
    input.graph.edges.flatMap((edge) => {
      const left = entityNames.get(edge.fromEntityId);
      const right = entityNames.get(edge.toEntityId);
      return left && right
        ? [pairKey(normalizeText(left), normalizeText(right))]
        : [];
    })
  );

  return {
    path: input.path,
    candidates: input.candidates,
    grounded: input.graph.facts.length,
    supported,
    predictedFacts: input.graph.facts.length,
    facts,
    entities: tally(predictedEntities, truthEntities),
    links: tally(predictedLinks, truthLinks),
    predictedRight,
  };
}
