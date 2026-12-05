import {
  enqueuePipeline,
  PipelineScopeError,
  type PipelineRequest,
} from '@tuturuuu/research-core';
import { MemoryQueue } from '@tuturuuu/research-core/memory';
import { afterEach, expect, test } from 'vitest';
import {
  D1PipelineStore,
  D1ResearchStore,
  ResearchStorageUnavailable,
} from '../src';
import { sqliteFixture } from './sqlite-fixture';

const host = {
  id: 'example-host',
  displayName: 'Example Inference',
  kind: 'gateway-routed-third-party' as const,
};

const id = 'lumen';
const project = {
  id,
  workspaceId: 'work',
  name: 'Synthetic project',
  enabled: true,
  createdAt: 0,
};
const policy = {
  projectId: id,
  allowedModels: ['extract', 'embed'].map((modelId) => ({ modelId, host })),
  embedAllowedApps: [],
  dataBoundary: 'cloudflare-test' as const,
};
const request: PipelineRequest = {
  projectId: id,
  documentId: 'document',
  sourceRevision: 'revision',
  boundary: 'cloudflare-test',
  extractModelId: 'extract',
  extractHostId: host.id,
  embedModelId: 'embed',
  embedHostId: host.id,
  promptVersion: 'prompt',
};
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});

async function setup() {
  const control = sqliteFixture('control');
  const shard = sqliteFixture('project');
  cleanup.push(
    () => control.sqlite.close(),
    () => shard.sqlite.close()
  );
  const data = new D1ResearchStore(control.binding, { SHARD: shard.binding });
  const pipeline = new D1PipelineStore(control.binding);
  await data.put('projects', project);
  await data.put('policies', policy);
  const mount = () =>
    control.sqlite
      .prepare(
        'INSERT INTO project_shards (project_id, binding, writes_enabled) VALUES (?, ?, 1)'
      )
      .run(id, 'SHARD');
  return { ...control, data, pipeline, mount, queue: new MemoryQueue() };
}

test('pre-migration control fails closed and store returns an explicit unavailable error', async () => {
  const control = sqliteFixture();
  cleanup.push(() => control.sqlite.close());
  const pipeline = new D1PipelineStore(control.binding);
  const store = new D1ResearchStore(control.binding, {});
  expect(
    await enqueuePipeline(pipeline, new MemoryQueue(), request)
  ).toBeNull();
  await expect(store.get('projects', id, id)).rejects.toBeInstanceOf(
    ResearchStorageUnavailable
  );
});

test('admission requires enabled project, a cloud policy, a writable shard and both explicitly allowed models', async () => {
  const { data, pipeline, mount, queue } = await setup();
  expect(await pipeline.setFence(id, 0, 1)).toBeNull();
  mount();
  await data.put('projects', { ...project, enabled: false });
  expect(await pipeline.setFence(id, 0, 1)).toBeNull();
  await data.put('projects', project);
  await data.put('policies', { ...policy, dataBoundary: 'our-machines' });
  expect(await pipeline.setFence(id, 0, 1)).toBeNull();
  await data.put('policies', {
    ...policy,
    allowedModels: [{ modelId: 'extract', host }],
  });
  await pipeline.setFence(id, 0, 1);
  expect(await enqueuePipeline(pipeline, queue, request)).toBeNull();
  expect(queue.messages).toHaveLength(0);
});

test('atomic reservations cap distinct runs while duplicate delivery spends no budget', async () => {
  const { pipeline, mount, queue } = await setup();
  mount();
  await pipeline.setFence(id, 0, 1);
  const outcomes = await Promise.all([
    enqueuePipeline(pipeline, queue, request),
    enqueuePipeline(pipeline, queue, { ...request, documentId: 'other' }),
  ]);
  const [winner] = outcomes.filter((outcome) => outcome !== null);
  expect(outcomes.filter(Boolean)).toHaveLength(1);
  expect(await pipeline.getFence(id)).toMatchObject({ remainingRuns: 0 });
  expect(await enqueuePipeline(pipeline, queue, winner!)).toEqual(winner);
  expect(queue.messages).toHaveLength(1);
});

test('a fresh adapter honors stop after restart and a later epoch cannot revive a delivery or permit', async () => {
  const { pipeline, binding, mount, queue } = await setup();
  mount();
  await pipeline.setFence(id, 0, 1);
  const run = (await enqueuePipeline(pipeline, queue, request))!;
  expect(await pipeline.permitDelivery(run.id, 'workflow-start')).toBe(true);
  const attempt = (await pipeline.claim(run.id, 'read', 0))!;
  expect(await pipeline.permit(attempt, 'source-read', 0)).toBe(true);
  expect(await pipeline.permit(attempt, 'source-read', 0)).toBe(false);
  expect(await pipeline.setFence(id, 1, 0)).toMatchObject({
    enabled: false,
    epoch: 2,
  });
  const restarted = new D1PipelineStore(binding);
  expect(await restarted.permit(attempt, 'artifact-write', 0)).toBe(false);
  await restarted.finish(attempt, { status: 'advance', artifact: 'stale' });
  expect(await restarted.getRun(run.id)).toMatchObject({
    status: 'stopped',
    stage: 'read',
  });
  await restarted.setFence(id, 2, 1);
  expect(await restarted.permit(attempt, 'artifact-write', 0)).toBe(false);
  expect(await restarted.claim(run.id, 'read', 60_001)).toBeNull();
  expect(await restarted.permitDelivery(run.id, 'workflow-start')).toBe(false);
  expect((await enqueuePipeline(restarted, queue, request))?.id).not.toBe(
    run.id
  );
});

test.each([
  'policy-edit',
  'policy-delete',
  'project-edit',
  'shard-disable',
] as const)(
  '%s closes the durable fence and does not revive after rollback',
  async (cause) => {
    const { data, pipeline, sqlite, mount, queue } = await setup();
    mount();
    await pipeline.setFence(id, 0, 1);
    const run = (await enqueuePipeline(pipeline, queue, request))!;
    if (cause === 'policy-edit') {
      await data.put('policies', { ...policy, embedAllowedApps: ['meet'] });
      await data.put('policies', policy);
    } else if (cause === 'policy-delete') {
      sqlite.prepare('DELETE FROM policies WHERE project_id = ?').run(id);
      await data.put('policies', policy);
    } else if (cause === 'project-edit') {
      await data.put('projects', { ...project, enabled: false });
      await data.put('projects', project);
    } else {
      sqlite.exec(
        'UPDATE project_shards SET writes_enabled = 0; UPDATE project_shards SET writes_enabled = 1;'
      );
    }
    expect(await pipeline.getFence(id)).toMatchObject({ enabled: false });
    expect(await pipeline.permitDelivery(run.id, 'workflow-start')).toBe(false);
  }
);

test('lease expiry replaces ownership and a durable attempt cannot be spent twice', async () => {
  const { pipeline, mount, queue, binding } = await setup();
  mount();
  await pipeline.setFence(id, 0, 1);
  const run = (await enqueuePipeline(pipeline, queue, request))!;
  const old = (await pipeline.claim(run.id, 'read', 0))!;
  expect(await pipeline.permit(old, 'source-read', 60_000)).toBe(false);
  expect(await pipeline.claim(run.id, 'read', 59_999)).toBeNull();
  const restarted = new D1PipelineStore(binding);
  const resumed = (await restarted.claim(run.id, 'read', 60_000))!;
  expect(resumed.run.attempt).toBe(2);
  expect(await restarted.permit(old, 'source-read', 60_000)).toBe(false);
  expect(await restarted.permit(resumed, 'source-read', 60_000)).toBe(true);
  expect(await restarted.permit(resumed, 'model-extract', 60_000)).toBe(false);
  expect(await restarted.claim(run.id, 'read', 120_000)).toBeNull();
  await restarted.finish(old, { status: 'advance', artifact: 'stale' });
  await restarted.finish(resumed, { status: 'advance', artifact: 'fresh' });
  expect(await restarted.getRun(run.id)).toMatchObject({
    stage: 'extract',
    artifact: 'fresh',
  });
});

test('review and gold share evidence provenance and project storage does not fall back to a default shard', async () => {
  const { data, mount } = await setup();
  mount();
  await data.insert('documents', [
    {
      id: 'document',
      projectId: id,
      name: 'text.txt',
      kind: 'text',
      mediaType: 'text/plain',
      sha256: 'hash',
      byteSize: 1,
      blobKey: 'file',
      createdAt: 0,
    },
  ]);
  const fact = {
    id: 'fact',
    projectId: id,
    documentId: 'document',
    claim: 'A claim',
    spans: [],
    modelId: 'source-model',
    promptVersion: 'source-prompt',
    confidence: 0.5,
    reviewStatus: 'pending' as const,
    entityIds: [],
  };
  await data.put('facts', fact);
  const submission = {
    id: 'r',
    projectId: id,
    target: { kind: 'fact' as const, id: 'fact' },
    reviewerId: 'reviewer',
    createdAt: 1,
  };
  const label = await data.saveReview({
    ...submission,
    decision: { status: 'corrected', correctedValue: 'A correction' },
  });
  expect(await data.get('gold', id, 'r')).toEqual(label);
  expect(await data.get('reviews', id, 'r')).toMatchObject({
    modelId: 'source-model',
    promptVersion: 'source-prompt',
  });
  await expect(
    data.saveReview({ ...submission, decision: { status: 'wrong' } })
  ).rejects.toThrow('already used');
  await expect(
    data.get('facts', 'other-project', 'fact')
  ).rejects.toBeInstanceOf(ResearchStorageUnavailable);
  await expect(
    data.put('facts', { ...fact, documentId: 'missing' })
  ).rejects.toThrow('FOREIGN KEY');
});

test('D1 rolls back graph rows when the score transaction fails and replay inserts each record once', async () => {
  const { data, mount } = await setup();
  mount();
  const score = {
    id: 'score',
    projectId: id,
    documentId: 'document',
    candidateCount: 1,
    groundedCount: 1,
    entityCount: 1,
    edgeCount: 0,
  };
  const entity = {
    projectId: id,
    id: 'entity',
    name: 'Example',
    kind: 'organization',
  };
  const graph = {
    entities: [entity],
    facts: [
      {
        projectId: id,
        id: 'fact',
        documentId: 'document',
        claim: 'Example',
        spans: [],
        modelId: 'model',
        promptVersion: 'prompt',
        confidence: 1,
        reviewStatus: 'pending' as const,
        entityIds: [entity.id],
      },
    ],
    edges: [],
  };
  const run = { id: score.id, projectId: id, documentId: 'document' };
  await expect(data.writePipelineResult(run, score, graph)).rejects.toThrow(
    'FOREIGN KEY'
  );
  expect(await data.get('entities', id, entity.id)).toBeNull();
  await data.insert('documents', [
    {
      id: 'document',
      projectId: id,
      name: 'text.txt',
      kind: 'text',
      mediaType: 'text/plain',
      sha256: 'hash',
      byteSize: 1,
      blobKey: 'file',
      createdAt: 0,
    },
  ]);
  await data.writePipelineResult(run, score, graph);
  await data.writePipelineResult(run, score, graph);
  expect((await data.list('entities', id)).items).toEqual([entity]);
  expect((await data.list('facts', id)).items).toEqual(graph.facts);
  expect(await data.get('scores', id, score.id)).toEqual(score);

  // Every row is checked against the run's project before any write.
  const other = { id: 'other-score', projectId: id, documentId: 'document' };
  const otherScore = { ...score, id: other.id };
  const stray = { ...entity, id: 'stray', projectId: 'other-project' };
  const mismatched = [
    { ...graph, entities: [{ ...entity, id: 'kept' }, stray] },
    {
      ...graph,
      facts: [{ ...graph.facts[0]!, id: 'f2', projectId: 'other-project' }],
    },
    {
      ...graph,
      facts: [{ ...graph.facts[0]!, id: 'f3', documentId: 'other-document' }],
    },
    {
      ...graph,
      edges: [
        {
          id: 'edge',
          projectId: 'other-project',
          fromEntityId: entity.id,
          toEntityId: entity.id,
          relation: 'owns',
          factIds: ['fact'],
          spans: [],
          confidence: 1,
          modelId: 'model',
          promptVersion: 'prompt',
          reviewStatus: 'pending' as const,
        },
      ],
    },
  ];
  for (const rows of mismatched)
    await expect(
      data.writePipelineResult(other, otherScore, rows)
    ).rejects.toBeInstanceOf(PipelineScopeError);
  for (const wrongScore of [
    { ...otherScore, projectId: 'other-project' },
    { ...otherScore, documentId: 'other-document' },
    { ...otherScore, id: 'score' },
  ])
    await expect(
      data.writePipelineResult(other, wrongScore, graph)
    ).rejects.toBeInstanceOf(PipelineScopeError);
  expect(await data.get('entities', id, 'kept')).toBeNull();
  expect(await data.get('facts', id, 'f3')).toBeNull();
  expect(await data.get('scores', id, other.id)).toBeNull();
  expect((await data.list('entities', id)).items).toEqual([entity]);
});

test('D1 writes nothing when a fact or edge span cites a file other than the run document', async () => {
  const { data, mount } = await setup();
  mount();
  await data.insert('documents', [
    {
      id: 'document',
      projectId: id,
      name: 'text.txt',
      kind: 'text',
      mediaType: 'text/plain',
      sha256: 'hash',
      byteSize: 1,
      blobKey: 'file',
      createdAt: 0,
    },
  ]);
  const run = { id: 'span-score', projectId: id, documentId: 'document' };
  const span = { fileId: 'document', page: 1, start: 0, end: 7 };
  const foreign = { ...span, fileId: 'other-document' };
  const entity = { projectId: id, id: 'kept', name: 'Kept', kind: 'org' };
  const evidence = {
    confidence: 1,
    modelId: 'model',
    promptVersion: 'prompt',
    reviewStatus: 'pending' as const,
  };
  const fact = {
    ...evidence,
    projectId: id,
    id: 'span-fact',
    documentId: 'document',
    claim: 'Kept',
    spans: [span],
    entityIds: [entity.id],
  };
  const edge = {
    ...evidence,
    id: 'span-edge',
    projectId: id,
    fromEntityId: entity.id,
    toEntityId: entity.id,
    relation: 'owns',
    factIds: [fact.id],
    spans: [span],
  };
  const score = {
    id: run.id,
    projectId: id,
    documentId: 'document',
    candidateCount: 1,
    groundedCount: 1,
    entityCount: 1,
    edgeCount: 1,
  };
  const graphs = {
    'a fact span': {
      entities: [entity],
      facts: [{ ...fact, spans: [span, foreign] }],
      edges: [edge],
    },
    'an edge span': {
      entities: [entity],
      facts: [fact],
      edges: [{ ...edge, spans: [foreign] }],
    },
  };
  for (const [label, graph] of Object.entries(graphs)) {
    await expect(
      data.writePipelineResult(run, score, graph),
      label
    ).rejects.toBeInstanceOf(PipelineScopeError);
    expect(await data.get('entities', id, entity.id), label).toBeNull();
    expect(await data.get('facts', id, fact.id), label).toBeNull();
    expect(await data.get('edges', id, edge.id), label).toBeNull();
    expect(await data.get('scores', id, run.id), label).toBeNull();
  }
});

test('delivery permits remain bounded after ambiguous provider responses and adapter replacement', async () => {
  const { pipeline, binding, mount, queue } = await setup();
  mount();
  expect(await pipeline.setFence(id, 1, 1)).toBeNull();
  await pipeline.setFence(id, 0, 1);
  const run = (await enqueuePipeline(pipeline, queue, request))!;
  const restarted = new D1PipelineStore(binding);
  expect(await restarted.permitDelivery(run.id, 'queue-send')).toBe(false);
  expect(await restarted.permitDelivery(run.id, 'workflow-start')).toBe(true);
  expect(await pipeline.permitDelivery(run.id, 'workflow-start')).toBe(true);
  expect(await restarted.permitDelivery(run.id, 'workflow-start')).toBe(false);
});

test('a terminal run stops future stage claims even if the attempt budget remains', async () => {
  const { pipeline, mount, queue } = await setup();
  mount();
  await pipeline.setFence(id, 0, 1);
  const run = (await enqueuePipeline(pipeline, queue, request))!;
  const attempt = (await pipeline.claim(run.id, 'read', 0))!;
  await pipeline.finish(attempt, { status: 'skipped', reason: 'unknown-type' });
  expect(await pipeline.claim(run.id, 'read', 60_000)).toBeNull();
  expect(await pipeline.permitDelivery(run.id, 'workflow-start')).toBe(false);
});

test('the control DB records model host metadata and rejects reservations for another host', async () => {
  const { data, mount, pipeline, queue, sqlite } = await setup();
  mount();
  const audioHost = {
    id: 'audio-gpu',
    displayName: 'Audio GPU',
    kind: 'our-gpu-node' as const,
  };
  await data.put('policies', {
    ...policy,
    allowedModels: [
      ...policy.allowedModels,
      { modelId: 'whisper-local', host: audioHost },
    ],
  });
  const audio = sqlite
    .prepare(
      `SELECT model_id, host_id, host_name, host_kind FROM policy_model_allowlist WHERE model_id = ?`
    )
    .get('whisper-local');
  expect(audio).toEqual({
    model_id: 'whisper-local',
    host_id: audioHost.id,
    host_name: audioHost.displayName,
    host_kind: audioHost.kind,
  });
  await pipeline.setFence(id, 0, 2);
  expect(
    await enqueuePipeline(pipeline, queue, {
      ...request,
      extractHostId: 'other-provider',
    })
  ).toBeNull();
  expect(
    await enqueuePipeline(pipeline, queue, {
      ...request,
      embedHostId: 'other-provider',
    })
  ).toBeNull();
  expect(queue.messages).toHaveLength(0);
  expect(await enqueuePipeline(pipeline, queue, request)).not.toBeNull();
  expect(queue.messages).toHaveLength(1);
});

test('the control DB requires serving host metadata on every allowlist entry', async () => {
  const { data, sqlite } = await setup();
  const invalid = JSON.stringify({
    ...policy,
    allowedModels: [{ modelId: 'implicit-transcription' }],
  });
  expect(() =>
    sqlite
      .prepare('UPDATE policies SET body = ? WHERE project_id = ?')
      .run(invalid, id)
  ).toThrow('requires a serving host');
  await data.put('projects', { ...project, id: 'empty-project' });
  const invalidNew = JSON.stringify({
    ...policy,
    projectId: 'empty-project',
    allowedModels: [{ modelId: 'implicit-transcription' }],
  });
  expect(() =>
    sqlite
      .prepare('INSERT INTO policies VALUES (?, ?, ?)')
      .run('empty-project', 'empty-project', invalidNew)
  ).toThrow('requires a serving host');
});
