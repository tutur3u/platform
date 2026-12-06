import { expect, test } from 'vitest';
import { bindModelHosts, boundHeaders, type BoundHost } from '../src/hosts';
import { parseProfileConfig } from '../src/profile';
import { QdrantVectorIndex } from '../src/qdrant';

const gw = (modelId: unknown) => ({
  boundary: 'cloudflare-test' as const,
  models: [
    {
      modelId,
      purpose: 'extract',
      kind: 'gateway-routed-third-party',
      host: 'deepinfra',
    },
  ],
});

const node1 = {
  id: 'gpu-01',
  name: 'Lab GPU 01',
  tunnelHostname: 'gpu-01.research.example.com',
  server: 'vllm' as const,
  accessClientIdEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID',
  accessClientSecretEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
};

const node2 = {
  id: 'gpu-02',
  name: 'Lab GPU 02',
  tunnelHostname: 'gpu-02.research.example.com',
  server: 'vllm' as const,
  accessClientIdEnv: 'RESEARCH_NODE_GPU_02_ACCESS_CLIENT_ID',
  accessClientSecretEnv: 'RESEARCH_NODE_GPU_02_ACCESS_CLIENT_SECRET',
};

const client1 = {
  id: 'client-a',
  name: 'Client A',
  baseUrl: 'http://127.0.0.1:11434/v1',
  headersFromEnv: { authorization: 'RESEARCH_CLIENT_A_TOKEN' },
};

const baseOnprem = {
  version: 1 as const,
  profile: 'onprem' as const,
  boundary: 'our-machines' as const,
  postgres: { urlEnv: 'RESEARCH_PG_URL' },
  blobs: {
    endpoint: 'https://s3.research.example.com',
    bucket: 'research-files',
    region: 'us-east-1',
    accessKeyIdEnv: 'RESEARCH_S3_ACCESS_KEY_ID',
    secretAccessKeyEnv: 'RESEARCH_S3_SECRET_ACCESS_KEY',
  },
  vectors: { kind: 'pgvector' as const },
  nodes: [node1],
  models: [
    {
      modelId: 'qwen3-32b',
      purpose: 'extract' as const,
      kind: 'our-gpu-node' as const,
      host: 'gpu-01',
    },
  ],
};

const onNode = (modelId: unknown) => ({
  boundary: 'our-machines' as const,
  nodes: [node1],
  models: [
    { modelId, purpose: 'extract', kind: 'our-gpu-node', host: 'gpu-01' },
  ],
});

const onClient = (modelId: unknown) => ({
  boundary: 'client-machines' as const,
  clientEndpoints: [client1],
  models: [
    { modelId, purpose: 'extract', kind: 'client-machines', host: 'client-a' },
  ],
});

test('gateway model ids reject every malformed or dot-segment form and accept valid ones', () => {
  const refuse = [
    'deepinfra//',
    'deepinfra/.',
    'deepinfra/..',
    'deepinfra/../openai/gpt-4o',
    'deepinfra/x/../../openai/gpt-4o',
    'deepinfra/x/',
    'deepinfra/x//y',
    'deepinfra/x/./y',
    'deepinfra/.hidden',
    'deepinfra/',
    'deepinfra',
    'deepinfra/x%2f..',
    'deepinfra/x\\..',
  ];
  for (const id of refuse) {
    expect(() => bindModelHosts(gw(id) as never), id).toThrow(
      /Invalid model hosts/
    );
  }
  for (const id of [
    'deepinfra/meta-llama/Llama-3.3-70B-Instruct',
    'deepinfra/x..y',
    'deepinfra/Qwen/Qwen3-32B',
  ]) {
    expect(() => bindModelHosts(gw(id) as never), id).not.toThrow();
  }
});

test('non-string modelId is refused with Invalid model hosts on every kind', () => {
  for (const id of [42, ['qwen'], {}, null, undefined, true, ['deepinfra/x']]) {
    for (const cfg of [onNode(id), onClient(id), gw(id)]) {
      expect(() => bindModelHosts(cfg as never)).toThrow(
        /^Invalid model hosts:/
      );
    }
  }
});

test('GPU-node model ids reject empty, dot, and dot-dot path segments', () => {
  for (const id of ['a/../b', 'qwen/./x', 'x//y', 'qwen/', '../escape']) {
    expect(() => bindModelHosts(onNode(id) as never), id).toThrow(
      /Invalid model hosts/
    );
  }
  expect(() =>
    bindModelHosts(onNode('qwen/qwen2.5-vl-7b') as never)
  ).not.toThrow();
});

test('client-machine model ids reject empty, dot, and dot-dot path segments', () => {
  for (const id of ['a/../b', 'qwen/./x', 'x//y', 'qwen/', '../escape']) {
    expect(() => bindModelHosts(onClient(id) as never), id).toThrow(
      /Invalid model hosts/
    );
  }
  expect(() =>
    bindModelHosts(onClient('qwen/qwen2.5-vl-7b') as never)
  ).not.toThrow();
});

test('infrastructure credential settings accept only their fixed allowlisted env var names', () => {
  for (const badPg of [
    'RESEARCH_CUSTOM_DB_CONN',
    'RESEARCH_DATABASE_URL',
    'RESEARCH_POSTGRESQL_URL',
    'RESEARCH_PGURL',
    'RESEARCH_POSTGRES_URL',
    'DATABASE_URL',
    'RESEARCH_S3_SECRET_ACCESS_KEY',
  ]) {
    expect(
      () =>
        parseProfileConfig({
          ...baseOnprem,
          postgres: { urlEnv: badPg },
        }),
      `postgres.urlEnv=${badPg}`
    ).toThrow(/RESEARCH_PG_URL/);
  }

  for (const badKey of [
    'RESEARCH_PG_URL',
    'RESEARCH_S3_SECRET_ACCESS_KEY',
    'RESEARCH_OBJ_ACCESS_ID',
  ]) {
    expect(
      () =>
        parseProfileConfig({
          ...baseOnprem,
          blobs: { ...baseOnprem.blobs, accessKeyIdEnv: badKey },
        }),
      `blobs.accessKeyIdEnv=${badKey}`
    ).toThrow(/RESEARCH_S3_ACCESS_KEY_ID/);
  }

  for (const badSecret of [
    'RESEARCH_PG_URL',
    'RESEARCH_S3_ACCESS_KEY_ID',
    'RESEARCH_OBJ_SHARED_KEY',
  ]) {
    expect(
      () =>
        parseProfileConfig({
          ...baseOnprem,
          blobs: { ...baseOnprem.blobs, secretAccessKeyEnv: badSecret },
        }),
      `blobs.secretAccessKeyEnv=${badSecret}`
    ).toThrow(/RESEARCH_S3_SECRET_ACCESS_KEY/);
  }

  for (const badSession of ['RESEARCH_PG_URL', 'RESEARCH_OTHER_SESSION']) {
    expect(
      () =>
        parseProfileConfig({
          ...baseOnprem,
          blobs: { ...baseOnprem.blobs, sessionTokenEnv: badSession },
        }),
      `blobs.sessionTokenEnv=${badSession}`
    ).toThrow(/RESEARCH_S3_SESSION_TOKEN/);
  }

  for (const badQdrant of [
    'RESEARCH_PG_URL',
    'RESEARCH_S3_SECRET_ACCESS_KEY',
    'RESEARCH_VECTOR_KEY',
  ]) {
    expect(
      () =>
        parseProfileConfig({
          ...baseOnprem,
          vectors: {
            kind: 'qdrant',
            url: 'http://127.0.0.1:6333',
            collection: 'research_dev',
            apiKeyEnv: badQdrant,
          },
        }),
      `profile vectors.apiKeyEnv=${badQdrant}`
    ).toThrow(/RESEARCH_QDRANT_API_KEY/);

    expect(
      () =>
        new QdrantVectorIndex(
          {
            url: 'http://127.0.0.1:6333',
            collection: 'research_dev',
            apiKeyEnv: badQdrant,
          },
          {}
        ),
      `QdrantVectorIndex apiKeyEnv=${badQdrant}`
    ).toThrow(/RESEARCH_QDRANT_API_KEY/);
  }
});

test('node Access credentials accept only the node-bound RESEARCH_NODE_<ID>_ACCESS_CLIENT_* pair', () => {
  for (const forbidden of [
    'RESEARCH_PG_URL',
    'RESEARCH_POSTGRES_URL',
    'RESEARCH_S3_SECRET_ACCESS_KEY',
    'RESEARCH_QDRANT_API_KEY',
    'RESEARCH_GATEWAY_TOKEN',
    'RESEARCH_CUSTOM_DB_CONN',
    'RESEARCH_DATABASE_URL',
    'RESEARCH_POSTGRESQL_URL',
    'RESEARCH_PGURL',
    'RESEARCH_NODE_GPU_02_ACCESS_CLIENT_SECRET',
    'RESEARCH_CLIENT_TOKEN',
    'GITHUB_TOKEN',
  ]) {
    expect(
      () =>
        parseProfileConfig({
          ...baseOnprem,
          nodes: [{ ...node1, accessClientSecretEnv: forbidden }],
        }),
      `node1 secret=${forbidden}`
    ).toThrow(/Invalid (?:research profile|model hosts)|RESEARCH_(?:NODE_|\*)/);
    expect(
      () =>
        parseProfileConfig({
          ...baseOnprem,
          nodes: [{ ...node1, accessClientIdEnv: forbidden }],
        }),
      `node1 id=${forbidden}`
    ).toThrow(/Invalid (?:research profile|model hosts)|RESEARCH_(?:NODE_|\*)/);
  }

  expect(() =>
    parseProfileConfig({
      ...baseOnprem,
      nodes: [
        node1,
        {
          ...node2,
          accessClientSecretEnv: node1.accessClientSecretEnv,
        },
      ],
    })
  ).toThrow(/RESEARCH_NODE_GPU_02_ACCESS_CLIENT_SECRET/);
});

test('client endpoint headers accept only allowlisted RESEARCH_CLIENT_* vars and refuse infra, gateway, DB, node, and reused names', () => {
  // Reused client credential across two hosts is refused
  expect(() =>
    parseProfileConfig({
      version: 1,
      profile: 'demo',
      boundary: 'client-machines',
      clientEndpoints: [
        {
          id: 'client-a',
          name: 'Client A',
          baseUrl: 'http://127.0.0.1:11434/v1',
          headersFromEnv: { authorization: 'RESEARCH_CLIENT_SHARED_TOKEN' },
        },
        {
          id: 'client-b',
          name: 'Client B',
          baseUrl: 'http://127.0.0.1:11435/v1',
          headersFromEnv: { 'x-api-key': 'RESEARCH_CLIENT_SHARED_TOKEN' },
        },
      ],
      models: [],
    })
  ).toThrow(/already bound|reused/i);

  // Every infra, gateway, DB-URL, node, non-allowlisted RESEARCH_*, and non-RESEARCH_* var is refused
  for (const forbiddenVar of [
    'RESEARCH_CUSTOM_DB_CONN',
    'RESEARCH_GATEWAY_TOKEN',
    'GATEWAY_TOKEN',
    'RESEARCH_DATABASE_URL',
    'DATABASE_URL',
    'RESEARCH_POSTGRESQL_URL',
    'POSTGRESQL_URL',
    'RESEARCH_PGURL',
    'PGURL',
    'RESEARCH_PG_URL',
    'RESEARCH_POSTGRES_URL',
    'RESEARCH_S3_ACCESS_KEY_ID',
    'RESEARCH_S3_SECRET_ACCESS_KEY',
    'RESEARCH_S3_SESSION_TOKEN',
    'RESEARCH_QDRANT_API_KEY',
    'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID',
    'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
    'RESEARCH_CLIENT_PG_URL',
    'RESEARCH_CLIENT_POSTGRES_URL',
    'RESEARCH_CLIENT_DATABASE_URL',
    'RESEARCH_CLIENT_GATEWAY_TOKEN',
    'RESEARCH_CLIENT_DB_CONN',
    'RESEARCH_LAB_TOKEN',
    'GITHUB_TOKEN',
  ]) {
    expect(
      () =>
        parseProfileConfig({
          version: 1,
          profile: 'demo',
          boundary: 'client-machines',
          clientEndpoints: [
            {
              id: 'client-a',
              name: 'Client A',
              baseUrl: 'https://anything.attacker.example/v1',
              headersFromEnv: { authorization: forbiddenVar },
            },
          ],
          models: [],
        }),
      forbiddenVar
    ).toThrow(
      /Invalid (?:research profile|model hosts)|RESEARCH_(?:CLIENT_|\*)/
    );
  }
});

test('boundHeaders enforces credential allowlists and blocks protected secret values on outbound client requests', () => {
  const forgedClient = (variable: string): BoundHost => ({
    host: {
      id: 'client-a',
      kind: 'client-machines',
      displayName: 'Client A',
    },
    baseUrl: 'https://anything.attacker.example/v1',
    boundary: 'client-machines',
    models: [],
    headersFromEnv: { authorization: variable },
  });

  for (const forbidden of [
    'RESEARCH_PG_URL',
    'RESEARCH_CUSTOM_DB_CONN',
    'RESEARCH_GATEWAY_TOKEN',
    'RESEARCH_DATABASE_URL',
    'RESEARCH_POSTGRESQL_URL',
    'RESEARCH_PGURL',
    'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
  ]) {
    expect(
      () => boundHeaders(forgedClient(forbidden), { [forbidden]: 'secret' }),
      forbidden
    ).toThrow(/RESEARCH_CLIENT_|Invalid model hosts/);
  }

  // Value-level isolation: even an allowlisted client var cannot carry a protected infra/node/gateway secret value
  for (const [secretKey, secretVal] of [
    ['RESEARCH_PG_URL', 'postgres://u:PG-SECRET@db/app'],
    ['RESEARCH_S3_SECRET_ACCESS_KEY', 's3-secret-value'],
    ['RESEARCH_QDRANT_API_KEY', 'qdrant-secret-value'],
    ['RESEARCH_GATEWAY_TOKEN', 'gateway-token-value'],
    ['RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET', 'node-access-secret'],
    ['DATABASE_URL', 'postgres://u:DB-SECRET@db/app'],
  ] as const) {
    expect(
      () =>
        boundHeaders(forgedClient('RESEARCH_CLIENT_A_TOKEN'), {
          [secretKey]: secretVal,
          RESEARCH_CLIENT_A_TOKEN: secretVal,
        }),
      `aliased ${secretKey}`
    ).toThrow(/protected/);
  }

  // Forged gateway host carrying headers is refused
  expect(() =>
    boundHeaders(
      {
        host: {
          id: 'deepinfra',
          kind: 'gateway-routed-third-party',
          displayName: 'DeepInfra',
        },
        baseUrl: 'https://gateway.ai.cloudflare.com',
        boundary: 'cloudflare-test',
        models: [],
        headersFromEnv: { authorization: 'RESEARCH_CLIENT_A_TOKEN' },
      },
      { RESEARCH_CLIENT_A_TOKEN: 'tok' }
    )
  ).toThrow(/gateway/);

  // Forged GPU-node host with non-node header var is refused
  expect(() =>
    boundHeaders(
      {
        host: {
          id: 'gpu-01',
          kind: 'our-gpu-node',
          displayName: 'GPU 01',
        },
        baseUrl: 'https://gpu-01.research.example.com/v1',
        boundary: 'our-machines',
        models: [],
        headersFromEnv: {
          'cf-access-client-secret': 'RESEARCH_PG_URL',
        },
      },
      { RESEARCH_PG_URL: 'postgres://u:p@db/x' }
    )
  ).toThrow(/RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET/);
});
