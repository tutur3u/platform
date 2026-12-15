import { expect, test, vi } from 'vitest';
import {
  documentKind,
  goldOverlap,
  groupAllowlistByHost,
  ingestDocument,
  isEmbedAllowed,
  isModelAllowed,
  linkEvidence,
  validateSourcePages,
  type PipelineRun,
} from '../src';
import {
  MemoryBlobStore,
  MemoryClock,
  MemoryStore,
  SequentialIdentity,
} from '../src/memory';
import * as records from '../src/records';

const host = {
  id: 'example-host',
  displayName: 'Example Inference',
  kind: 'gateway-routed-third-party' as const,
};

const policy = {
  projectId: 'project',
  dataBoundary: 'cloudflare-test' as const,
  allowedModels: [{ modelId: 'candidate', host }],
  embedAllowedApps: ['meet'],
};
const model = {
  id: 'candidate',
  host,
  purpose: 'extract' as const,
  openness: 'open' as const,
  boundaries: ['cloudflare-test'] as const,
};

test('unknown types preserve original bytes and the SHA-256 hash in project scope', async () => {
  const blobs = new MemoryBlobStore();
  const store = new MemoryStore();
  const bytes = new TextEncoder().encode('abc');
  const document = await ingestDocument(
    {
      projectId: 'project',
      name: 'file.xyz',
      mediaType: 'application/octet-stream',
      bytes,
    },
    {
      blobs,
      store,
      clock: new MemoryClock(42),
      identity: new SequentialIdentity(),
    }
  );
  expect(document).toMatchObject({
    flag: 'unknown-type',
    kind: 'unknown',
    createdAt: 42,
    sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  });
  expect(await blobs.get('project', document.blobKey, 3)).toEqual(bytes);
  expect(await blobs.get('other', document.blobKey, 3)).toBeNull();
  expect(await store.get('documents', 'other', document.id)).toBeNull();
  await blobs.put(
    'project',
    document.blobKey,
    Uint8Array.of(0),
    'application/octet-stream'
  );
  expect(await blobs.get('project', document.blobKey, 3)).toEqual(bytes);
  await expect(blobs.get('project', document.blobKey, 2)).rejects.toThrow(
    'read limit'
  );
});

test('model policy requires an explicit open, purpose-matching model at the project boundary', () => {
  expect(isModelAllowed(policy, model, 'cloudflare-test', 'extract')).toBe(
    true
  );
  expect(
    isModelAllowed(
      policy,
      { ...model, openness: 'closed' },
      'cloudflare-test',
      'extract'
    )
  ).toBe(false);
  expect(
    isModelAllowed(
      policy,
      { ...model, id: 'unknown' },
      'cloudflare-test',
      'extract'
    )
  ).toBe(false);
  expect(isModelAllowed(policy, model, 'client-machines', 'extract')).toBe(
    false
  );
  expect(isModelAllowed(policy, model, 'cloudflare-test', 'embed')).toBe(false);
  expect(isEmbedAllowed(policy, 'meet')).toBe(true);
  expect(isEmbedAllowed(policy, 'tasks')).toBe(false);
});

test('overlapping answers preserve provenance, corrections, uncertainty and distinct reviewers', async () => {
  const store = new MemoryStore();
  const target = { kind: 'fact' as const, id: 'fact' };
  const proposal = {
    projectId: 'project',
    id: 'first',
    target,
    reviewerId: 'reviewer-a',
    createdAt: 1,
  };
  await expect(
    store.saveReview({ ...proposal, decision: { status: 'unsure' } })
  ).rejects.toThrow('target unavailable');
  await store.put('facts', {
    projectId: 'project',
    id: 'fact',
    documentId: 'document',
    claim: 'Original',
    confidence: 0.9,
    modelId: 'model',
    promptVersion: 'prompt-v1',
    reviewStatus: 'pending',
    entityIds: [],
    spans: [],
  });
  const first = await store.saveReview({
    ...proposal,
    decision: { status: 'unsure' },
  });
  const second = await store.saveReview({
    ...proposal,
    id: 'second',
    reviewerId: 'reviewer-b',
    decision: { status: 'wrong' },
  });
  const corrected = await store.saveReview({
    ...proposal,
    id: 'third',
    createdAt: 2,
    decision: { status: 'corrected', correctedValue: 'Revised' },
  });
  expect(first).toMatchObject({
    modelId: 'model',
    promptVersion: 'prompt-v1',
    decision: { status: 'unsure' },
  });
  expect(corrected.decision).toEqual({
    status: 'corrected',
    correctedValue: 'Revised',
  });
  expect([...goldOverlap([first, corrected]).values()]).toEqual([]);
  expect([...goldOverlap([first, corrected, second]).values()]).toEqual([
    [corrected, second],
  ]);
  await expect(
    store.saveReview({ ...proposal, decision: { status: 'correct' } })
  ).rejects.toThrow('already used');
  expect((await store.list('gold', 'project', { limit: 1 })).next).toBe(
    'first'
  );
  expect(
    (await store.list('gold', 'project', { limit: 1, after: 'first' })).items
  ).toEqual([second]);
});

function graphFixture() {
  const pages = validateSourcePages([
    { page: 2, text: '😀 A owns B. repeated repeated' },
  ]);
  const run: PipelineRun = {
    id: 'run',
    projectId: 'project',
    documentId: 'file',
    boundary: 'cloudflare-test',
    sourceRevision: 'revision',
    promptVersion: 'prompt-v1',
    extractModelId: 'model',
    extractHostId: host.id,
    embedModelId: 'embedding',
    embedHostId: host.id,
    stage: 'link',
    epoch: 1,
    attempt: 1,
    leasedUntil: 1,
    status: 'running',
  };
  const parsed = {
    claim: 'A owns B',
    confidence: 0.9,
    page: 2,
    quote: 'A owns B',
    entities: [
      { name: 'A', kind: 'org' },
      { name: 'B', kind: 'org' },
    ],
    relations: [{ from: 0, to: 1, relation: 'owns' }],
  };
  return { pages, run, parsed };
}

test('graph hops retain exact UTF-16 evidence and discard ambiguous and invented source quotes', async () => {
  const { pages, run, parsed } = graphFixture();
  const graph = await linkEvidence(run, pages, [
    parsed,
    { ...parsed, quote: 'repeated' },
    { ...parsed, quote: 'invented' },
  ]);
  expect(graph.facts).toHaveLength(1);
  expect(graph.edges).toHaveLength(1);
  expect(graph.edges[0]).toMatchObject({
    reviewStatus: 'pending',
    modelId: 'model',
    promptVersion: 'prompt-v1',
    spans: [{ fileId: 'file', page: 2, start: 3, end: 11 }],
  });
  expect(await linkEvidence(run, pages, [parsed])).toEqual(graph);
  expect(() =>
    validateSourcePages([
      { page: 2, text: 'A' },
      { page: 1, text: 'B' },
    ])
  ).toThrow();
  expect(() =>
    validateSourcePages([{ page: 1, text: 'x'.repeat(12_001) }])
  ).toThrow();
});

test('graph entities follow source order when the second digest resolves first', async () => {
  const { pages, run, parsed } = graphFixture();
  const hash = records.sha256;
  const second = JSON.stringify([run.projectId, 'b', 'org']);
  // A cache hit for B overtakes A's native digest without timers or fake IDs.
  const cached = await hash(second);
  const digest = vi
    .spyOn(records, 'sha256')
    .mockImplementation((value) =>
      value === second ? Promise.resolve(cached) : hash(value)
    );
  try {
    const graph = await linkEvidence(run, pages, [parsed]);
    expect(digest).toHaveBeenCalledWith(second);
    expect(graph.entities.map(({ name }) => name)).toEqual(['A', 'B']);
    expect(graph.facts[0]?.entityIds).toEqual(
      graph.entities.map(({ id }) => id)
    );
  } finally {
    digest.mockRestore();
  }
});

test('declared CSV and TSV media types recognize tabular input independently of the filename', () => {
  expect(documentKind('upload', 'Text/CSV; charset=UTF-8')).toBe('csv');
  expect(documentKind('upload.bin', 'text/tab-separated-values')).toBe('csv');
  expect(documentKind('table.tsv', 'application/octet-stream')).toBe('csv');
});

test('groups text and transcription entries by the serving host', () => {
  const audio = { modelId: 'speech/example', host };
  const onPrem = {
    modelId: 'speech/example',
    host: { id: 'gpu-a', displayName: 'GPU A', kind: 'our-gpu-node' as const },
  };
  expect(
    groupAllowlistByHost({
      ...policy,
      allowedModels: [...policy.allowedModels, audio, onPrem],
    })
  ).toEqual([
    { host, models: [...policy.allowedModels, audio] },
    { host: onPrem.host, models: [onPrem] },
  ]);
});
