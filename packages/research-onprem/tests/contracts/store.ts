import {
  PipelineScopeError,
  type Document,
  type EvidenceGraph,
  type Fact,
  type PipelineScore,
  type Store,
} from '@tuturuuu/research-core';
import { describe, expect, test } from 'vitest';

export interface StoreFixture {
  store: Store & {
    writePipelineResult(
      run: { id: string; projectId: string; documentId: string },
      score: PipelineScore,
      graph: EvidenceGraph
    ): Promise<void>;
  };
  /** Turns project shard writes off. */
  disableWrites(): Promise<void>;
  /** A store over a database with no Research schema at all. */
  unmigrated(): Promise<Store>;
}

export const projectId = 'example';

export function document(id: string, extra: Partial<Document> = {}): Document {
  return {
    id,
    projectId,
    name: `${id}.txt`,
    sha256: id.padEnd(64, '0'),
    mediaType: 'text/plain',
    kind: 'text',
    byteSize: 1,
    blobKey: `files/${id}`,
    createdAt: 1,
    ...extra,
  };
}

export function fact(
  id: string,
  documentId: string,
  extra: Partial<Fact> = {}
): Fact {
  return {
    id,
    projectId,
    documentId,
    claim: 'A claim',
    spans: [{ fileId: documentId, page: 1, start: 0, end: 1 }],
    confidence: 0.9,
    modelId: 'model-a',
    promptVersion: 'lumen-extract-v1',
    reviewStatus: 'pending',
    entityIds: [],
    ...extra,
  };
}

/**
 * The `Store` port contract. Each adapter runs it against its own fixture
 * with project `example` already registered and writable.
 */
export function storeContract(
  name: string,
  setup: () => Promise<StoreFixture>
) {
  describe(`Store contract: ${name}`, () => {
    test('round-trips control and project records and reads a missing ID as null', async () => {
      const { store } = await setup();
      const project = await store.get('projects', projectId, projectId);
      expect(project?.id).toBe(projectId);
      await store.put('documents', document('d1'));
      expect(await store.get('documents', projectId, 'd1')).toEqual(
        document('d1')
      );
      await store.put('documents', document('d1', { name: 'renamed.txt' }));
      expect((await store.get('documents', projectId, 'd1'))?.name).toBe(
        'renamed.txt'
      );
      expect(await store.get('documents', projectId, 'missing')).toBeNull();
    });

    test('pages by ID with a cursor and refuses page sizes outside 1-100', async () => {
      const { store } = await setup();
      await store.insert(
        'documents',
        ['d3', 'd1', 'd5', 'd2', 'd4'].map((id) => document(id))
      );
      const first = await store.list('documents', projectId, { limit: 2 });
      expect(first.items.map((d) => d.id)).toEqual(['d1', 'd2']);
      const second = await store.list('documents', projectId, {
        limit: 2,
        after: first.next,
      });
      expect(second.items.map((d) => d.id)).toEqual(['d3', 'd4']);
      const last = await store.list('documents', projectId, {
        limit: 2,
        after: second.next,
      });
      expect(last.items.map((d) => d.id)).toEqual(['d5']);
      expect(last.next).toBeUndefined();
      await expect(
        store.list('documents', projectId, { limit: 0 })
      ).rejects.toThrow(RangeError);
      await expect(
        store.list('documents', projectId, { limit: 101 })
      ).rejects.toThrow(RangeError);
    });

    test('keeps reviews, gold and audit append-only', async () => {
      const { store } = await setup();
      for (const collection of ['reviews', 'gold', 'audit'] as const)
        await expect(
          store.put(collection, { id: 'x', projectId } as never)
        ).rejects.toThrow('append-only');
    });

    test('insert keeps the first value of an existing ID, stays in one project and is atomic', async () => {
      const { store } = await setup();
      await store.insert('documents', [document('d1')]);
      await store.insert('documents', [
        document('d1', { name: 'second.txt' }),
        document('d2'),
      ]);
      expect((await store.get('documents', projectId, 'd1'))?.name).toBe(
        'd1.txt'
      );
      expect(await store.get('documents', projectId, 'd2')).not.toBeNull();
      await expect(
        store.insert('documents', [
          document('d3'),
          document('d4', { projectId: 'other' }),
        ])
      ).rejects.toThrow('one project');
      // A fact naming a missing document violates the foreign key: nothing is written.
      await expect(
        store.insert('facts', [
          fact('f-ok', 'd1'),
          fact('f-bad', 'missing-document'),
        ])
      ).rejects.toThrow();
      expect(await store.get('facts', projectId, 'f-ok')).toBeNull();
    });

    test('saves a review with its gold label and the target provenance, once per ID', async () => {
      const { store } = await setup();
      await store.insert('documents', [document('d1')]);
      await store.insert('facts', [fact('f1', 'd1', { modelId: 'model-z' })]);
      const submission = {
        id: 'r1',
        projectId,
        target: { kind: 'fact' as const, id: 'f1' },
        reviewerId: 'u1',
        decision: { status: 'correct' as const },
        createdAt: 2,
      };
      const gold = await store.saveReview(submission);
      expect(gold).toMatchObject({
        reviewId: 'r1',
        modelId: 'model-z',
        decision: { status: 'correct' },
      });
      expect(await store.saveReview(submission)).toEqual(gold);
      await expect(
        store.saveReview({ ...submission, decision: { status: 'wrong' } })
      ).rejects.toThrow('Review ID already used');
      await expect(
        store.saveReview({
          ...submission,
          id: 'r2',
          target: { kind: 'edge', id: 'none' },
        })
      ).rejects.toThrow('Review target unavailable');
      expect((await store.get('reviews', projectId, 'r1'))?.modelId).toBe(
        'model-z'
      );
    });

    test('writes a pipeline result only when every row belongs to the run', async () => {
      const { store } = await setup();
      await store.insert('documents', [document('d1')]);
      const run = { id: 'run-1', projectId, documentId: 'd1' };
      const score = {
        id: 'run-1',
        projectId,
        documentId: 'd1',
        candidateCount: 1,
        groundedCount: 1,
        entityCount: 1,
        edgeCount: 0,
      };
      const entity = { id: 'e1', projectId, name: 'Entity', kind: 'org' };
      const graph = {
        facts: [fact('f1', 'd1', { entityIds: ['e1'] })],
        entities: [entity],
        edges: [],
      };
      await expect(
        store.writePipelineResult(run, score, {
          ...graph,
          entities: [{ ...entity, projectId: 'other' }],
        })
      ).rejects.toThrow(PipelineScopeError);
      expect(await store.get('facts', projectId, 'f1')).toBeNull();
      await store.writePipelineResult(run, score, graph);
      expect(await store.get('facts', projectId, 'f1')).not.toBeNull();
      expect(await store.get('scores', projectId, 'run-1')).toEqual(score);
    });

    test('refuses writes to a shard with writes off, unknown projects and a missing schema', async () => {
      const fixture = await setup();
      await fixture.disableWrites();
      await expect(
        fixture.store.put('documents', document('d1'))
      ).rejects.toThrow('Research storage is unavailable');
      await expect(
        fixture.store.get('documents', 'unknown', 'd1')
      ).rejects.toThrow('Research storage is unavailable');
      const bare = await fixture.unmigrated();
      await expect(bare.get('projects', projectId, projectId)).rejects.toThrow(
        'Research storage is unavailable'
      );
    });
  });
}
