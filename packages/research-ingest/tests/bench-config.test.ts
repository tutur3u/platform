import type { ProjectPolicy } from '@tuturuuu/research-core';
import { bindModelHosts } from '@tuturuuu/research-onprem';
import { expect, test } from 'vitest';
import { benchRouter, type BenchModelsConfig } from '../src/cli/bench-config';

const host = {
  id: 'lab-gpu-1',
  displayName: 'Our GPU node lab-gpu-1',
  kind: 'our-gpu-node' as const,
};
const policy: ProjectPolicy = {
  projectId: 'p1',
  dataBoundary: 'our-machines',
  allowedModels: [{ modelId: 'qwen3-32b', host }],
  embedAllowedApps: [],
};

test('benchRouter ignores file-declared headersFromEnv and forwards only registry boundHeaders', async () => {
  const unboundConfig = {
    boundary: 'our-machines',
    endpoints: [
      {
        host,
        baseUrl: 'https://gpu.example/v1',
        headersFromEnv: {
          authorization: 'RESEARCH_LAB_TOKEN',
          'x-forge-token': 'RESEARCH_OTHER',
          'x-api-key': 'GITHUB_TOKEN',
        },
        models: [{ id: 'qwen3-32b', openness: 'open' }],
      },
    ],
  } as BenchModelsConfig;
  const seenUnbound: Record<string, string>[] = [];
  const unboundRouter = benchRouter(
    unboundConfig,
    {
      RESEARCH_LAB_TOKEN: 'lab',
      RESEARCH_OTHER: 'other',
      GITHUB_TOKEN: 'forge',
    },
    async (_url, init) => {
      seenUnbound.push(init.headers as Record<string, string>);
      return new Response('{}', { status: 500 });
    }
  );
  await expect(
    unboundRouter.extract(
      {
        policy,
        modelId: 'qwen3-32b',
        hostId: host.id,
        boundary: 'our-machines',
      },
      [{ page: 1, text: 'Alpha Bank paid 1,000 USD to Beta Ltd.' }],
      'lumen-bench-extract-v1'
    )
  ).rejects.toThrow();
  expect(seenUnbound).toEqual([{ 'content-type': 'application/json' }]);

  const [boundHost] = bindModelHosts({
    boundary: 'our-machines',
    nodes: [
      {
        id: 'lab-gpu-1',
        name: 'Lab GPU 1',
        tunnelHostname: 'gpu-1.research.example.com',
        server: 'vllm',
        accessClientIdEnv: 'RESEARCH_NODE_ID',
        accessClientSecretEnv: 'RESEARCH_NODE_SECRET',
      },
    ],
    models: [
      {
        modelId: 'qwen3-32b',
        purpose: 'extract',
        kind: 'our-gpu-node',
        host: 'lab-gpu-1',
      },
    ],
  }).hosts;
  const boundPolicy: ProjectPolicy = {
    ...policy,
    allowedModels: [{ modelId: 'qwen3-32b', host: boundHost!.host }],
  };
  const seenBound: Record<string, string>[] = [];
  const boundRouter = benchRouter(
    {
      boundary: 'our-machines',
      endpoints: [
        {
          host: boundHost!.host,
          baseUrl: boundHost!.baseUrl,
          boundHost: boundHost!,
          headersFromEnv: { authorization: 'RESEARCH_LAB_TOKEN' },
          models: [{ id: 'qwen3-32b', openness: 'open' }],
        },
      ],
    },
    {
      RESEARCH_LAB_TOKEN: 'lab',
      RESEARCH_NODE_ID: 'access-id',
      RESEARCH_NODE_SECRET: 'access-secret',
    },
    async (_url, init) => {
      seenBound.push(init.headers as Record<string, string>);
      return new Response('{}', { status: 500 });
    }
  );
  await expect(
    boundRouter.extract(
      {
        policy: boundPolicy,
        modelId: 'qwen3-32b',
        hostId: boundHost!.host.id,
        boundary: 'our-machines',
      },
      [{ page: 1, text: 'Alpha Bank paid 1,000 USD to Beta Ltd.' }],
      'lumen-bench-extract-v1'
    )
  ).rejects.toThrow();
  expect(seenBound).toEqual([
    {
      'cf-access-client-id': 'access-id',
      'cf-access-client-secret': 'access-secret',
      'content-type': 'application/json',
    },
  ]);
});
