import {
  PipelineInputError,
  type ProjectPolicy,
} from '@tuturuuu/research-core';
import { expect, test } from 'vitest';
import {
  BenchHttpRouter,
  benchExtractionPromptVersion,
  parseCandidates,
} from '../src/cli/bench-http';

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
const call = {
  policy,
  modelId: 'qwen3-32b',
  hostId: host.id,
  boundary: 'our-machines' as const,
};
const pages = [
  { page: 1, text: 'Alpha Bank paid 1,000 USD to Beta Ltd on 2025-01-02.' },
];
const answer = {
  facts: [
    {
      claim: 'Alpha Bank paid 1000 USD to Beta Ltd on 2025-01-02.',
      confidence: 0.8,
      page: 1,
      quote: 'Alpha Bank paid 1,000 USD to Beta Ltd',
      entities: [
        { name: 'Alpha Bank', kind: 'bank' },
        { name: 'Beta Ltd', kind: 'organisation' },
      ],
      relations: [{ from: 0, to: 1, relation: 'paid' }],
    },
  ],
};

function router(
  respond: () => Response,
  models: { id: string; openness: 'open' | 'closed' }[] = [
    { id: 'qwen3-32b', openness: 'open' },
  ]
) {
  const seen: RequestInit[] = [];
  return {
    seen,
    router: new BenchHttpRouter(
      {
        host,
        baseUrl: 'https://gpu.example/v1',
        boundary: 'our-machines',
        models,
        headers: {},
      },
      async (_url, init) => {
        seen.push(init);
        return respond();
      }
    ),
  };
}

const ok = (content: unknown) =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(content) } }],
    })
  );

test('a valid answer parses into candidates, with redirects refused', async () => {
  const { router: http, seen } = router(() => ok(answer));
  const result = await http.extract(call, pages, benchExtractionPromptVersion);
  expect(result[0]?.entities).toHaveLength(2);
  expect(seen[0]?.redirect).toBe('error');
});

test('malformed answers, wrong prompts and unlisted or closed models are refused', async () => {
  expect(() =>
    parseCandidates({
      facts: [
        { ...answer.facts[0], relations: [{ from: 0, to: 5, relation: 'x' }] },
      ],
    })
  ).toThrow(PipelineInputError);
  const { router: http, seen } = router(
    () => ok(answer),
    [{ id: 'qwen3-32b', openness: 'closed' }]
  );
  await expect(
    http.extract(call, pages, benchExtractionPromptVersion)
  ).rejects.toThrow(PipelineInputError);
  await expect(
    router(() => ok(answer)).router.extract(call, pages, 'other')
  ).rejects.toThrow(PipelineInputError);
  await expect(
    router(() => ok(answer)).router.extract(
      { ...call, hostId: 'elsewhere' },
      pages,
      benchExtractionPromptVersion
    )
  ).rejects.toThrow(PipelineInputError);
  expect(seen).toHaveLength(0);
});

test('an oversized response is refused', async () => {
  const { router: http } = router(() => new Response('x'.repeat(300 * 1024)));
  await expect(
    http.extract(call, pages, benchExtractionPromptVersion)
  ).rejects.toThrow(/exceeds limits/);
});

test('endpoints: https anywhere, plain http only on loopback', () => {
  const make = (baseUrl: string) =>
    new BenchHttpRouter({
      host,
      baseUrl,
      boundary: 'our-machines',
      models: [],
      headers: {},
    });
  expect(() => make('http://127.0.0.1:8000/v1')).not.toThrow();
  expect(() => make('http://[::1]:8000/v1')).not.toThrow();
  expect(() => make('http://gpu.internal:8000/v1')).toThrow(/loopback/);
  expect(() => make('https://user:pw@gpu.example/v1')).toThrow();
  expect(() => make('https://gpu.example/v1?')).toThrow(/loopback/);
  expect(() => make('https://gpu.example/v1#')).toThrow(/loopback/);
});
