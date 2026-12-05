import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from 'cloudflare:workers';
import {
  VectorizeIndex,
  D1PipelineStore,
  gatewayModelHost,
  embeddingDimensions,
  researchModels,
} from '@tuturuuu/research-cloudflare';
import {
  ingestDocument,
  type ModelRouter,
  type PipelineMessage,
} from '@tuturuuu/research-core';
import { MemoryModelRouter } from '@tuturuuu/research-core/memory';
import { buildRuntime, type Env } from '../src/worker-runtime';

type FixtureEnv = Omit<Env, 'RESEARCH_VECTORS'>;

function runtime(env: FixtureEnv) {
  const provider = env.RESEARCH_CONTROL;
  const count = async (operation: string) => {
    await provider
      .prepare('INSERT INTO fixture_calls (operation) VALUES (?)')
      .bind(operation)
      .run();
  };
  const catalog = [
    {
      id: researchModels.extract,
      host: gatewayModelHost,
      openness: 'open',
      purpose: 'extract',
      boundaries: ['cloudflare-test'],
    },
    {
      id: researchModels.embed,
      host: gatewayModelHost,
      openness: 'open',
      purpose: 'embed',
      boundaries: ['cloudflare-test'],
    },
  ] as const;
  const models: ModelRouter = {
    async extract(call, pages) {
      await count('extract');
      const first = pages.some(({ text }) => text.includes('North'))
        ? 'North'
        : 'East';
      return new MemoryModelRouter(catalog, [
        {
          claim: `${first} owns South`,
          page: 2,
          quote: `${first} owns South`,
          confidence: 0.91,
          entities: [
            { name: first, kind: 'organization' },
            { name: 'South', kind: 'organization' },
          ],
          relations: [{ from: 0, to: 1, relation: 'owns' }],
        },
      ]).extract(call);
    },
    async embed(call, text) {
      await count('embed');
      if (text.includes('East')) {
        const pipeline = new D1PipelineStore(provider);
        const fence = await pipeline.getFence('stopped');
        if (
          !fence?.enabled ||
          !(await pipeline.setFence('stopped', fence.epoch, 0))
        )
          throw new Error('fixture stop failed');
      }
      return new MemoryModelRouter(
        catalog,
        [],
        Array<number>(embeddingDimensions).fill(0.5)
      ).embed(call);
    },
  };
  const vectors = new VectorizeIndex({
    async upsert() {
      await count('upsert');
      return { mutationId: 'fixture' };
    },
  } as unknown as Vectorize);
  return buildRuntime(env, { models, vectors });
}

export class FixtureWorkflow extends WorkflowEntrypoint<
  FixtureEnv,
  PipelineMessage
> {
  run(event: WorkflowEvent<PipelineMessage>, step: WorkflowStep) {
    return runtime(this.env).workflow(event.payload, event.instanceId, step);
  }
}

export default {
  queue(batch, env) {
    return runtime(env).queue(batch);
  },

  async fetch(request, env) {
    const path = new URL(request.url);
    const projectId = path.searchParams.get('project') ?? '';
    const id = path.searchParams.get('id') ?? '';
    const app = runtime(env);
    if (path.pathname === '/ready') return new Response('ready');
    if (path.pathname === '/seed' && request.method === 'POST') {
      await env.RESEARCH_CONTROL.prepare(
        'CREATE TABLE IF NOT EXISTS fixture_calls (operation TEXT NOT NULL)'
      ).run();
      await app.data.put('projects', {
        id: projectId,
        workspaceId: 'fixture',
        name: 'Synthetic project',
        enabled: true,
        createdAt: 0,
      });
      await app.data.put('policies', {
        projectId,
        dataBoundary: 'cloudflare-test',
        allowedModels: Object.values(researchModels).map((modelId) => ({
          modelId,
          host: gatewayModelHost,
        })),
        embedAllowedApps: [],
      });
      await env.RESEARCH_CONTROL.prepare(
        'INSERT INTO project_shards VALUES (?, ?, 1)'
      )
        .bind(
          projectId,
          projectId === 'complete' ? 'RESEARCH_PROJECT_1' : 'RESEARCH_PROJECT_2'
        )
        .run();
      await app.pipeline.setFence(projectId, 0, 2);
      const bytes = new TextEncoder().encode(
        'Local synthetic PDF byte fixture'
      );
      const doc = await ingestDocument(
        {
          projectId,
          name: 'synthetic.pdf',
          mediaType: 'application/pdf',
          bytes,
        },
        {
          store: app.data,
          blobs: app.blobs,
          clock: { now: () => 0 },
          identity: { next: () => 'fixture-document' },
        }
      );
      const preparedBlobKey = 'prepared/fixture.json';
      await app.blobs.put(
        projectId,
        preparedBlobKey,
        new TextEncoder().encode(
          JSON.stringify([
            {
              page: 2,
              text:
                projectId === 'complete'
                  ? 'North owns South.'
                  : 'East owns South.',
            },
          ])
        ),
        'application/json'
      );
      await app.data.put('documents', { ...doc, preparedBlobKey });
      return Response.json(await app.enqueue(projectId, doc.id));
    }
    if (path.pathname === '/redeliver' && request.method === 'POST') {
      await env.RESEARCH_QUEUE.send({ runId: id });
      return new Response(null, { status: 204 });
    }
    if (path.pathname === '/inspect') {
      const run = await app.pipeline.getRun(id);
      const calls = await env.RESEARCH_CONTROL.prepare(
        'SELECT operation, count(*) AS count FROM fixture_calls GROUP BY operation ORDER BY operation'
      ).all();
      const deliveries = await env.RESEARCH_CONTROL.prepare(
        'SELECT queue_count, workflow_count FROM pipeline_runs WHERE id = ?'
      )
        .bind(id)
        .first();
      const permits = await env.RESEARCH_CONTROL.prepare(
        'SELECT stage, operation FROM pipeline_permits WHERE run_id = ? ORDER BY stage, operation'
      )
        .bind(id)
        .all();
      const facts = await app.data.list('facts', projectId);
      const edges = await app.data.list('edges', projectId);
      return Response.json({
        run,
        calls: calls.results,
        deliveries,
        permits: permits.results,
        facts,
        edges,
        fence: await app.pipeline.getFence(projectId),
      });
    }
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<FixtureEnv>;
