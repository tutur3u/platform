import {
  assertResultScope,
  documentSourceRevision,
  linkEvidence,
  PipelineInputError,
  researchInputLimits,
  scoreEvidence,
  sha256,
  validateSourcePages,
  type BlobStore,
  type EvidenceGraph,
  type ExtractionCandidate,
  type ModelCall,
  type ModelRouter,
  type PipelineResultScope,
  type PipelineRun,
  type PipelineScore,
  type PipelineStage,
  type SourcePage,
  type StageHandler,
  type Store,
  type VectorIndex,
  type WithPermit,
} from '@tuturuuu/research-core';

export interface StageDependencies {
  data: Store;
  blobs: BlobStore;
  artifacts: BlobStore;
  models: ModelRouter;
  vectors: VectorIndex;
  writeResult: (
    run: PipelineResultScope,
    score: PipelineScore,
    graph: EvidenceGraph
  ) => Promise<void>;
}

interface Extracted {
  pages: SourcePage[];
  candidates: ExtractionCandidate[];
}

interface Linked {
  graph: EvidenceGraph;
  candidateCount: number;
}

async function loadBlob(
  blobs: BlobStore,
  projectId: string,
  key: string
): Promise<Uint8Array> {
  try {
    const blob = await blobs.get(
      projectId,
      key,
      researchInputLimits.artifactBytes
    );
    if (blob) return blob;
  } catch (error) {
    if (error instanceof RangeError)
      throw new PipelineInputError('Artifact exceeds the byte limit');
    throw error;
  }
  throw new PipelineInputError('Artifact is missing');
}

function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(
      bytes
    );
  } catch {
    throw new PipelineInputError('Expected UTF-8 source');
  }
}

function decodeJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(decodeText(bytes));
  } catch {
    throw new PipelineInputError('Invalid JSON artifact');
  }
}

async function saveArtifact(
  blobs: BlobStore,
  run: PipelineRun,
  permit: WithPermit,
  value: SourcePage[] | Extracted | Linked
): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  if (bytes.length > researchInputLimits.artifactBytes)
    throw new PipelineInputError('Artifact exceeds the byte limit');
  const path = `pipeline/${run.id}/${run.stage}/${run.attempt}.json`;
  await permit('artifact-write', () =>
    blobs.put(run.projectId, path, bytes, 'application/json')
  );
  return path;
}

async function readArtifact(
  blobs: BlobStore,
  run: PipelineRun,
  permit: WithPermit
): Promise<unknown> {
  const key = run.artifact;
  if (!key || !key.startsWith(`pipeline/${run.id}/`))
    throw new PipelineInputError();
  return decodeJson(
    await permit('artifact-read', () => loadBlob(blobs, run.projectId, key))
  );
}

async function modelCall(
  deps: StageDependencies,
  run: PipelineRun,
  modelId: string,
  hostId: string
): Promise<ModelCall> {
  const policy = await deps.data.get('policies', run.projectId, run.projectId);
  if (!policy) throw new PipelineInputError();
  return { policy, modelId, hostId, boundary: run.boundary };
}

export function createStageHandlers(
  deps: StageDependencies
): Record<PipelineStage, StageHandler> {
  return {
    async read(run, permit) {
      const document = await permit('document-read', () =>
        deps.data.get('documents', run.projectId, run.documentId)
      );
      if (
        !document ||
        (await documentSourceRevision(document)) !== run.sourceRevision
      ) {
        throw new PipelineInputError('Document revision is missing');
      }
      // Flagged documents stay stored with their flag; no model reads them.
      if (document.flag === 'unreadable')
        return { status: 'skipped', reason: 'unreadable' };
      if (document.kind === 'unknown' || document.flag === 'unknown-type')
        return { status: 'skipped', reason: 'unknown-type' };
      if (
        !document.preparedBlobKey &&
        document.kind !== 'text' &&
        document.kind !== 'csv'
      ) {
        return { status: 'skipped', reason: 'preparation-required' };
      }
      const key = document.preparedBlobKey ?? document.blobKey;
      const bytes = await permit('source-read', () =>
        loadBlob(deps.blobs, run.projectId, key)
      );
      if (
        !document.preparedBlobKey &&
        (await sha256(bytes)) !== document.sha256
      ) {
        throw new PipelineInputError('Document hash mismatch');
      }
      const pages = validateSourcePages(
        document.preparedBlobKey
          ? decodeJson(bytes)
          : [{ page: 1, text: decodeText(bytes) }]
      );
      return {
        status: 'advance',
        artifact: await saveArtifact(deps.artifacts, run, permit, pages),
      };
    },

    async extract(run, permit) {
      const pages = validateSourcePages(
        await readArtifact(deps.artifacts, run, permit)
      );
      const call = await modelCall(
        deps,
        run,
        run.extractModelId,
        run.extractHostId
      );
      const candidates = await permit('model-extract', () =>
        deps.models.extract(call, pages, run.promptVersion)
      );
      return {
        status: 'advance',
        artifact: await saveArtifact(deps.artifacts, run, permit, {
          pages,
          candidates,
        }),
      };
    },

    async link(run, permit) {
      // The internal artifact was written by the router's validated extraction.
      const { pages, candidates } = (await readArtifact(
        deps.artifacts,
        run,
        permit
      )) as Extracted;
      const graph = await linkEvidence(run, pages, candidates);
      return {
        status: 'advance',
        artifact: await saveArtifact(deps.artifacts, run, permit, {
          graph,
          candidateCount: candidates.length,
        }),
      };
    },

    async score(run, permit) {
      const { graph, candidateCount } = (await readArtifact(
        deps.artifacts,
        run,
        permit
      )) as Linked;
      const score = scoreEvidence(run, graph, candidateCount);
      assertResultScope(run, score, graph);
      if (graph.facts.length > 0) {
        const text = graph.facts
          .map(({ claim }) => claim)
          .join('\n')
          .slice(0, researchInputLimits.embeddingTextUnits);
        const call = await modelCall(
          deps,
          run,
          run.embedModelId,
          run.embedHostId
        );
        const vector = await permit('model-embed', () =>
          deps.models.embed(call, text)
        );
        await permit('vector-upsert', () =>
          deps.vectors.upsert(run.projectId, [
            {
              id: run.id,
              values: vector,
              documentId: run.documentId,
            },
          ])
        );
      }
      await permit('result-write', () => deps.writeResult(run, score, graph));
      return { status: 'completed' };
    },
  };
}
