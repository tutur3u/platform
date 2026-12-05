import {
  isModelAllowed,
  type ExtractionCandidate,
  type ModelCall,
  type ModelDescriptor,
  type ModelHost,
  type ModelRouter,
  type ProjectPolicy,
  type SourcePage,
} from '@tuturuuu/research-core';
import {
  MemoryClock,
  MemoryPipelineStore,
  MemoryStore,
} from '@tuturuuu/research-core/memory';
import {
  generateDataset,
  type GroundTruth,
  type TruthView,
} from '@tuturuuu/research-generator';
import { benchTruth } from '../src/splits';
import type { BenchDocument, BenchSplit } from '../src/types';

export const gpuHost: ModelHost = {
  id: 'lab-gpu-1',
  displayName: 'Our GPU node lab-gpu-1',
  kind: 'our-gpu-node',
};
export const otherGpuHost: ModelHost = {
  id: 'lab-gpu-2',
  displayName: 'Our GPU node lab-gpu-2',
  kind: 'our-gpu-node',
};

export function policyFor(
  entries: readonly { modelId: string; host: ModelHost }[],
  projectId = 'p1'
): ProjectPolicy {
  return {
    projectId,
    dataBoundary: 'our-machines',
    allowedModels: entries,
    embedAllowedApps: [],
  };
}

export async function fencedPipeline(policy: ProjectPolicy, maxRuns = 1) {
  const store = new MemoryStore();
  await store.put('projects', {
    id: policy.projectId,
    workspaceId: 'w1',
    name: 'Lumen',
    enabled: true,
    createdAt: 0,
  });
  await store.put('policies', policy);
  const pipeline = new MemoryPipelineStore(store);
  await pipeline.setFence(policy.projectId, 0, maxRuns);
  return { store, pipeline };
}

const sentenceChannels = new Set(['text-layer', 'email-body']);

/** A perfect reader: every mention rendered as one line per page, as the ingest reader would preserve it. */
export function readerPages(view: TruthView, path: string): SourcePage[] {
  const pages = new Map<number, string[]>();
  for (const mention of view.mentions) {
    if (mention.documentPath !== path) continue;
    const lines = pages.get(mention.page) ?? [];
    lines.push(
      sentenceChannels.has(mention.channel)
        ? (mention.evidence[0] as string)
        : mention.evidence.join(' | ')
    );
    pages.set(mention.page, lines);
  }
  return [...pages.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([page, lines]) => ({ page, text: lines.join('\n') }));
}

export function benchDocuments(view: TruthView): BenchDocument[] {
  const paths = [...new Set(view.mentions.map((m) => m.documentPath))].sort();
  return paths.map((path) => ({ path, pages: readerPages(view, path) }));
}

export interface Fixture {
  truth: GroundTruth;
  view: TruthView;
  documents: BenchDocument[];
}

const cache = new Map<string, Promise<GroundTruth>>();

export async function fixture(
  split: BenchSplit,
  size = 40,
  seed = 'bench'
): Promise<Fixture> {
  const key = `${size}|${seed}`;
  if (!cache.has(key))
    cache.set(
      key,
      generateDataset({ size, seed }).then((dataset) => dataset.truth)
    );
  const truth = await (cache.get(key) as Promise<GroundTruth>);
  const view = benchTruth(truth, split);
  return { truth, view, documents: benchDocuments(view) };
}

export type Respond = (
  pages: readonly SourcePage[],
  call: ModelCall
) => ExtractionCandidate[];

/** A router that answers with a scripted function and applies the runtime allowlist check. */
export class ScriptedRouter implements ModelRouter {
  calls = 0;
  failures = 0;

  constructor(
    private readonly models: readonly ModelDescriptor[],
    private readonly respond: Respond,
    private readonly failFirst = 0,
    private readonly onCall?: () => Promise<void>
  ) {}

  async extract(
    call: ModelCall,
    pages: readonly SourcePage[]
  ): Promise<ExtractionCandidate[]> {
    const model = this.models.find(
      (entry) => entry.id === call.modelId && entry.host.id === call.hostId
    );
    if (!model || !isModelAllowed(call.policy, model, call.boundary, 'extract'))
      throw new TypeError('Model not permitted');
    this.calls++;
    await this.onCall?.();
    if (this.failures < this.failFirst) {
      this.failures++;
      throw new Error('transient');
    }
    return this.respond(pages, call);
  }

  async embed(): Promise<number[]> {
    throw new Error('not used');
  }
}

export function descriptor(modelId: string, host: ModelHost): ModelDescriptor {
  return {
    id: modelId,
    host,
    purpose: 'extract',
    openness: 'open',
    boundaries: ['our-machines'],
  };
}

/** Answers with the truth fact for every mention line: a perfect model over a perfect reader. */
export function perfectResponder(view: TruthView): Respond {
  const facts = new Map(view.facts.map((fact) => [fact.id, fact]));
  const entities = new Map(view.entities.map((entity) => [entity.id, entity]));
  const edges = view.edges;
  return (pages) => {
    const candidates: ExtractionCandidate[] = [];
    for (const { page, text } of pages)
      for (const line of text.split('\n')) {
        const mention = view.mentions.find(
          (entry) =>
            entry.page === page &&
            (entry.evidence[0] === line || entry.evidence.join(' | ') === line)
        );
        const fact = mention ? facts.get(mention.factId) : undefined;
        if (!fact) continue;
        const linked = fact.entityIds.slice(0, 3);
        candidates.push({
          claim: fact.claim,
          confidence: 0.9,
          page,
          quote: line,
          entities: linked.map((id) => ({
            name: entities.get(id)?.name ?? '',
            kind: entities.get(id)?.kind ?? '',
          })),
          relations: edges
            .filter((edge) => edge.factId === fact.id)
            .map((edge) => ({
              from: linked.indexOf(edge.fromEntityId),
              to: linked.indexOf(edge.toEntityId),
              relation: edge.relation,
            }))
            .filter((relation) => relation.from >= 0 && relation.to >= 0),
        });
      }
    return candidates.slice(0, 12);
  };
}

export { MemoryClock };
