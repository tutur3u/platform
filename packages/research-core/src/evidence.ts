import type { Edge, Entity, Fact, SourcePage } from './domain';
import { PipelineInputError } from './pipeline';
import type { PipelineRun } from './pipeline-types';
import type { ExtractionCandidate } from './ports';
import { sha256 } from './records';

export const researchInputLimits = {
  artifactBytes: 128 * 1024,
  textUnits: 12_000,
  pages: 24,
  candidates: 12,
  entitiesPerFact: 3,
  relationsPerFact: 3,
  embeddingTextUnits: 1_500,
} as const;

export interface EvidenceGraph {
  facts: Fact[];
  entities: Entity[];
  edges: Edge[];
}

export interface PipelineScore {
  id: string;
  projectId: string;
  documentId: string;
  candidateCount: number;
  groundedCount: number;
  entityCount: number;
  edgeCount: number;
}

export function validateSourcePages(value: unknown): SourcePage[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > researchInputLimits.pages
  ) {
    throw new PipelineInputError();
  }
  let previous = 0;
  let size = 0;
  const pages: SourcePage[] = [];
  for (const entry of value as unknown[]) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      !('page' in entry) ||
      !('text' in entry) ||
      typeof entry.page !== 'number' ||
      !Number.isSafeInteger(entry.page) ||
      entry.page <= previous ||
      typeof entry.text !== 'string'
    )
      throw new PipelineInputError();
    size += entry.text.length;
    if (size > researchInputLimits.textUnits) throw new PipelineInputError();
    previous = entry.page;
    pages.push({ page: entry.page, text: entry.text });
  }
  if (size === 0) throw new PipelineInputError();
  return pages;
}

export async function linkEvidence(
  run: PipelineRun,
  pages: readonly SourcePage[],
  candidates: readonly ExtractionCandidate[]
): Promise<EvidenceGraph> {
  if (
    candidates.length > researchInputLimits.candidates ||
    candidates.some(
      ({ entities, relations }) =>
        entities.length > researchInputLimits.entitiesPerFact ||
        relations.length > researchInputLimits.relationsPerFact
    )
  )
    throw new PipelineInputError('Extraction exceeds Research limits');
  const facts: Fact[] = [];
  const entities = new Map<string, Entity>();
  const edges = new Map<string, Edge>();
  const byPage = new Map(pages.map(({ page, text }) => [page, text]));
  for (const [index, candidate] of candidates.entries()) {
    const text = byPage.get(candidate.page);
    if (!text || !candidate.quote) continue;
    const start = text.indexOf(candidate.quote);
    if (start < 0 || text.indexOf(candidate.quote, start + 1) >= 0) continue;
    const factId = await sha256(JSON.stringify([run.id, 'fact', index]));
    const resolvedEntities = await Promise.all(
      candidate.entities.map(async ({ name, kind }) => {
        const id = await sha256(
          JSON.stringify([
            run.projectId,
            name.normalize('NFKC').toLowerCase(),
            kind.toLowerCase(),
          ])
        );
        return { id, projectId: run.projectId, name, kind };
      })
    );
    // Promise.all preserves source order even when digests finish out of order.
    const candidateEntities: string[] = [];
    for (const entity of resolvedEntities) {
      entities.set(entity.id, entity);
      candidateEntities.push(entity.id);
    }
    const spans = [
      {
        fileId: run.documentId,
        page: candidate.page,
        start,
        end: start + candidate.quote.length,
      },
    ];
    const evidence = {
      spans,
      confidence: candidate.confidence,
      modelId: run.extractModelId,
      promptVersion: run.promptVersion,
      reviewStatus: 'pending' as const,
    };
    facts.push({
      ...evidence,
      id: factId,
      projectId: run.projectId,
      documentId: run.documentId,
      claim: candidate.claim,
      entityIds: [...new Set(candidateEntities)],
    });
    for (const { from, to, relation } of candidate.relations) {
      const fromEntityId = candidateEntities[from];
      const toEntityId = candidateEntities[to];
      if (!fromEntityId || !toEntityId || fromEntityId === toEntityId) continue;
      const id = await sha256(
        JSON.stringify([factId, fromEntityId, toEntityId, relation])
      );
      edges.set(id, {
        ...evidence,
        id,
        projectId: run.projectId,
        fromEntityId,
        toEntityId,
        relation,
        factIds: [factId],
      });
    }
  }
  return {
    facts,
    entities: [...entities.values()],
    edges: [...edges.values()],
  };
}

export function scoreEvidence(
  run: PipelineRun,
  graph: EvidenceGraph,
  candidateCount: number
): PipelineScore {
  return {
    id: run.id,
    projectId: run.projectId,
    documentId: run.documentId,
    candidateCount,
    groundedCount: graph.facts.length,
    entityCount: graph.entities.length,
    edgeCount: graph.edges.length,
  };
}

export type PipelineResultScope = Pick<
  PipelineRun,
  'id' | 'projectId' | 'documentId'
>;

/** A result row that names another project or document than its run. */
export class PipelineScopeError extends PipelineInputError {}

/**
 * Checks every row of a pipeline result against its run before anything is
 * written: the score, each entity, fact and edge must name the run's project,
 * each fact the run's document, and every span on a fact or edge must cite
 * the run's document as its file. A mismatch refuses the whole result.
 */
export function assertResultScope(
  run: PipelineResultScope,
  score: PipelineScore,
  graph: EvidenceGraph
): void {
  const { projectId, documentId } = run;
  const rows = [graph.entities, graph.facts, graph.edges];
  if (
    score.id !== run.id ||
    score.projectId !== projectId ||
    score.documentId !== documentId ||
    rows.some(
      (list) =>
        !Array.isArray(list) || list.some((row) => row?.projectId !== projectId)
    ) ||
    graph.facts.some((fact) => fact.documentId !== documentId) ||
    [graph.facts, graph.edges].some((list) =>
      list.some(
        (row) =>
          !Array.isArray(row.spans) ||
          row.spans.some((span) => span?.fileId !== documentId)
      )
    )
  )
    throw new PipelineScopeError(
      'Pipeline result rows must belong to the run project and document'
    );
}
