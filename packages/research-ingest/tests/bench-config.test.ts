import type { ProjectPolicy } from '@tuturuuu/research-core';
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

test('a config that skipped parsing still reads only allowed headers from RESEARCH_* variables', async () => {
  const config = {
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
  const seen: Record<string, string>[] = [];
  const router = benchRouter(
    config,
    {
      RESEARCH_LAB_TOKEN: 'lab',
      RESEARCH_OTHER: 'other',
      GITHUB_TOKEN: 'forge',
    },
    async (_url, init) => {
      seen.push(init.headers as Record<string, string>);
      return new Response('{}', { status: 500 });
    }
  );
  await expect(
    router.extract(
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
  expect(seen).toEqual([
    { authorization: 'lab', 'content-type': 'application/json' },
  ]);
});
