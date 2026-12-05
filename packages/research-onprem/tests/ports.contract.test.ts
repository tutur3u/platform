import {
  CloudflareQueue,
  OpenAiCompatibleModelRouter,
  R2BlobStore,
  VectorizeIndex,
  embeddingDimensions as cloudflareDimensions,
} from '@tuturuuu/research-cloudflare';
import { MemoryClock } from '@tuturuuu/research-core/memory';
import { afterAll, expect, test, vi } from 'vitest';
import {
  PgVectorIndex,
  PostgresPipelineQueue,
  QdrantVectorIndex,
  RandomIdentity,
  S3BlobStore,
  SystemClock,
  bindModelHosts,
  boundHeaders,
  embeddingDimensions,
} from '../src';
import {
  blobContract,
  clockIdentityContract,
  queueContract,
  routerContract,
  vectorContract,
} from './contracts/ports';
import { fakeQdrant, fakeR2, fakeS3, fakeVectorize } from './helpers/fakes';
import { pgvectorFake } from './helpers/pgvector-fake';
import { postgresFixture, seedPostgresProject } from './helpers/pglite';

const servers: { close: () => Promise<void> }[] = [];
afterAll(async () => {
  await Promise.all(servers.map((server) => server.close()));
});

test('both runtimes use the same embedding dimension', () => {
  expect(embeddingDimensions).toBe(cloudflareDimensions);
});

const s3Env = {
  RESEARCH_S3_ACCESS_KEY_ID: 'AKIDFIXTURE',
  RESEARCH_S3_SECRET_ACCESS_KEY: 'fixture-secret-not-real',
};

blobContract('Cloudflare R2', async () => new R2BlobStore(fakeR2().bucket));
blobContract('on-prem S3-compatible', async () => {
  const server = await fakeS3(s3Env.RESEARCH_S3_ACCESS_KEY_ID);
  servers.push(server);
  return new S3BlobStore(
    {
      endpoint: server.url,
      bucket: 'research-files',
      region: 'us-east-1',
      accessKeyIdEnv: 'RESEARCH_S3_ACCESS_KEY_ID',
      secretAccessKeyEnv: 'RESEARCH_S3_SECRET_ACCESS_KEY',
    },
    s3Env,
    new SystemClock()
  );
});

vectorContract(
  'Cloudflare Vectorize',
  async () => new VectorizeIndex(fakeVectorize().index)
);
vectorContract(
  'on-prem pgvector (statement fake)',
  async () => new PgVectorIndex(pgvectorFake().client)
);
vectorContract('on-prem Qdrant', async () => {
  const server = await fakeQdrant('fixture-qdrant-key');
  servers.push(server);
  return new QdrantVectorIndex(
    {
      url: server.url,
      collection: 'research',
      apiKeyEnv: 'RESEARCH_QDRANT_API_KEY',
    },
    { RESEARCH_QDRANT_API_KEY: 'fixture-qdrant-key' }
  );
});

queueContract('Cloudflare Queue', async () => {
  const sent: { runId: string }[] = [];
  const binding = {
    send: vi.fn(async (message: { runId: string }) => void sent.push(message)),
  };
  return {
    queue: new CloudflareQueue(binding as unknown as Queue<{ runId: string }>),
    delivered: async () => sent.map((message) => message.runId),
  };
});
queueContract('on-prem Postgres queue', async () => {
  const { sql } = await postgresFixture();
  await seedPostgresProject(sql, 'example', 'our-machines', []);
  for (const id of ['a', 'b'])
    await sql.query(
      `INSERT INTO research_control.pipeline_runs (id, project_id, document_id, source_revision, boundary,
        extract_model_id, extract_host_id, embed_model_id, embed_host_id, prompt_version, epoch)
       VALUES ($1, 'example', 'd', 'r', 'our-machines', 'm', 'h', 'm', 'h', 'v', 7)`,
      [id.repeat(64)]
    );
  const queue = new PostgresPipelineQueue(sql, new MemoryClock(1));
  return {
    queue,
    delivered: async () =>
      (await queue.receive(10)).map((message) => message.runId),
  };
});

const policyFor = (
  boundary: 'cloudflare-test' | 'our-machines',
  allowedModels: never[]
) => ({
  projectId: 'example',
  dataBoundary: boundary,
  allowedModels,
  embedAllowedApps: [],
});

function routerFixture(boundary: 'cloudflare-test' | 'our-machines') {
  const transport = vi.fn(async () =>
    Response.json({ data: [{ embedding: [0.5, 0.25] }] })
  );
  if (boundary === 'cloudflare-test') {
    const host = {
      id: 'deepinfra',
      displayName: 'DeepInfra',
      kind: 'gateway-routed-third-party' as const,
    };
    const policy = policyFor(boundary, [
      { modelId: 'deepinfra/BAAI/bge-m3', host },
    ] as never[]);
    const router = new OpenAiCompatibleModelRouter(
      {
        host,
        baseUrl: 'https://gateway.example.com/v1',
        boundary,
        models: [
          { id: 'deepinfra/BAAI/bge-m3', purpose: 'embed', openness: 'open' },
        ],
      },
      transport
    );
    const allowed = {
      policy,
      boundary,
      modelId: 'deepinfra/BAAI/bge-m3',
      hostId: 'deepinfra',
    };
    return { router, allowed, transport };
  }
  const binding = bindModelHosts({
    boundary,
    nodes: [
      {
        id: 'gpu-01',
        name: 'Lab GPU 01',
        tunnelHostname: 'gpu-01.research.example.com',
        server: 'vllm',
        accessClientIdEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID',
        accessClientSecretEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
      },
    ],
    models: [
      {
        modelId: 'BAAI/bge-m3',
        purpose: 'embed',
        kind: 'our-gpu-node',
        host: 'gpu-01',
      },
    ],
  });
  const [bound] = binding.hosts;
  const router = new OpenAiCompatibleModelRouter(
    { ...bound!, headers: boundHeaders(bound!, {}) },
    transport
  );
  const policy = policyFor(boundary, binding.allowlist as never[]);
  return {
    router,
    allowed: { policy, boundary, modelId: 'BAAI/bge-m3', hostId: 'gpu-01' },
    transport,
  };
}

for (const [name, boundary] of [
  ['Cloudflare AI Gateway endpoint', 'cloudflare-test'],
  ['on-prem GPU node through the same router', 'our-machines'],
] as const) {
  routerContract(name, () => {
    const { router, allowed, transport } = routerFixture(boundary);
    return {
      router,
      allowed,
      refused: [
        { ...allowed, hostId: 'other-host' },
        { ...allowed, modelId: 'unlisted/model' },
        { ...allowed, policy: { ...allowed.policy, allowedModels: [] } },
        { ...allowed, boundary: 'client-machines' as const },
      ],
      requests: () => transport.mock.calls.length,
    };
  });
}

clockIdentityContract(
  'Cloudflare runtime',
  { now: () => Date.now() },
  { next: () => crypto.randomUUID() }
);
clockIdentityContract(
  'on-prem runtime',
  new SystemClock(),
  new RandomIdentity()
);
