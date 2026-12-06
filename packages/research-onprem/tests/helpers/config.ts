import type { ProfileConfig } from '../../src';

export const node = {
  id: 'gpu-01',
  name: 'Lab GPU 01',
  tunnelHostname: 'gpu-01.research.example.com',
  server: 'vllm' as const,
  accessClientIdEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID',
  accessClientSecretEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
};

export const nodeModels = [
  {
    modelId: 'Qwen/Qwen3-VL-30B-A3B-Instruct',
    purpose: 'extract' as const,
    kind: 'our-gpu-node' as const,
    host: 'gpu-01',
  },
  {
    modelId: 'BAAI/bge-m3',
    purpose: 'embed' as const,
    kind: 'our-gpu-node' as const,
    host: 'gpu-01',
  },
];

export function onpremConfig(
  patch: Partial<ProfileConfig> = {}
): ProfileConfig {
  return {
    version: 1,
    profile: 'onprem',
    boundary: 'our-machines',
    paths: { data: 'research-data', out: 'research-out' },
    postgres: { urlEnv: 'RESEARCH_PG_URL' },
    blobs: {
      endpoint: 'https://s3.research.example.com',
      bucket: 'research-files',
      region: 'us-east-1',
      accessKeyIdEnv: 'RESEARCH_S3_ACCESS_KEY_ID',
      secretAccessKeyEnv: 'RESEARCH_S3_SECRET_ACCESS_KEY',
    },
    vectors: { kind: 'pgvector' },
    services: { postgres: true },
    nodes: [node],
    models: nodeModels,
    ...patch,
  };
}

export const sampleAccessAud = 'a'.repeat(64);

export function gpuNodeConfig(
  patch: Partial<ProfileConfig> = {}
): ProfileConfig {
  return {
    version: 1,
    profile: 'gpu-node',
    boundary: 'our-machines',
    nodes: [node],
    models: [nodeModels[0]!],
    node,
    serve: {
      listen: 'http://127.0.0.1:8000',
      models: ['Qwen/Qwen3-VL-30B-A3B-Instruct'],
      tunnelCredentialsFile: '/etc/cloudflared/research-node-gpu-01.json',
      access: {
        teamName: 'tuturuuu-research',
        audTag: sampleAccessAud,
      },
    },
    ...patch,
  };
}

export function demoConfig(patch: Partial<ProfileConfig> = {}): ProfileConfig {
  return {
    version: 1,
    profile: 'demo',
    boundary: 'client-machines',
    paths: { out: 'research-out' },
    clientEndpoints: [
      {
        id: 'laptop',
        name: 'This laptop',
        baseUrl: 'http://127.0.0.1:11434/v1',
      },
    ],
    models: [
      {
        modelId: 'llama3.1:8b',
        purpose: 'extract',
        kind: 'client-machines',
        host: 'laptop',
      },
    ],
    ...patch,
  };
}
