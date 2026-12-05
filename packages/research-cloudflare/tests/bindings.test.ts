import { expect, test, vi } from 'vitest';
import {
  OpenAiCompatibleModelRouter,
  VectorizeIndex,
  createAiGatewayRouter,
  embeddingDimensions,
  extractionPromptVersion,
  gatewayModelHost,
  researchModels,
} from '../src';

const policy = {
  projectId: 'example',
  dataBoundary: 'cloudflare-test' as const,
  allowedModels: Object.values(researchModels).map((modelId) => ({
    modelId,
    host: gatewayModelHost,
  })),
  embedAllowedApps: [],
};
const call = {
  policy,
  boundary: 'cloudflare-test' as const,
  modelId: researchModels.extract,
  hostId: gatewayModelHost.id,
};
const pages = [{ page: 1, text: 'Example record' }];
const gateway = {
  RESEARCH_GATEWAY_ACCOUNT_ID: '0'.repeat(32),
  RESEARCH_GATEWAY_ID: 'research-synthetic-fixture',
  RESEARCH_GATEWAY_TOKEN: 'fixture-credential',
};
const completion = (facts: unknown[]) =>
  Response.json({
    choices: [{ message: { content: JSON.stringify({ facts }) } }],
  });

test('AI Gateway rejects unknown, closed, unallowed, mismatched and non-cloud models before spending', async () => {
  const transport = vi.fn<typeof fetch>();
  const router = createAiGatewayRouter(gateway, transport)!;
  const requests = [
    { ...call, modelId: 'openai/closed' },
    { ...call, modelId: 'dynamic/fallback' },
    { ...call, modelId: researchModels.embed },
    { ...call, policy: { ...policy, allowedModels: [] } },
    {
      ...call,
      policy: {
        ...policy,
        dataBoundary: 'client-machines' as const,
        allowedModels: [
          {
            modelId: call.modelId,
            host: { ...gatewayModelHost, kind: 'client-machines' as const },
          },
        ],
      },
    },
    { ...call, hostId: 'different-host' },
  ];
  for (const denied of requests) {
    await expect(
      router.extract(denied, pages, extractionPromptVersion)
    ).rejects.toThrow();
  }
  await expect(
    router.extract(call, pages, 'arbitrary-prompt')
  ).rejects.toThrow();
  expect(
    createAiGatewayRouter(
      { ...gateway, RESEARCH_GATEWAY_ID: 'default' },
      transport
    )
  ).toBeNull();
  expect(
    createAiGatewayRouter(
      { ...gateway, RESEARCH_GATEWAY_TOKEN: undefined },
      transport
    )
  ).toBeNull();
  expect(
    createAiGatewayRouter(
      { ...gateway, RESEARCH_GATEWAY_ACCOUNT_ID: '../other' },
      transport
    )
  ).toBeNull();
  expect(transport).not.toHaveBeenCalled();
});

test('refuses a model on the wrong upstream host before HTTPS', async () => {
  const transport = vi.fn<typeof fetch>();
  const router = createAiGatewayRouter(gateway, transport)!;
  const wrongHost = {
    ...gatewayModelHost,
    id: 'another-provider',
    displayName: 'Another provider',
  };
  await expect(
    router.extract(
      {
        ...call,
        policy: {
          ...policy,
          allowedModels: [{ modelId: call.modelId, host: wrongHost }],
        },
      },
      pages,
      extractionPromptVersion
    )
  ).rejects.toThrow('upstream host');
  expect(transport).not.toHaveBeenCalled();
});

test('each accepted call uses the dedicated fixed-host Gateway and one upstream attempt without logging or redirects', async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(completion([]))
    .mockResolvedValueOnce(
      Response.json({
        data: [{ embedding: Array<number>(embeddingDimensions).fill(0.5) }],
      })
    );
  const router = createAiGatewayRouter(gateway, transport)!;
  expect(await router.extract(call, pages, extractionPromptVersion)).toEqual(
    []
  );
  expect(
    await router.embed(
      { ...call, modelId: researchModels.embed },
      'Example record'
    )
  ).toHaveLength(embeddingDimensions);
  expect(transport).toHaveBeenCalledTimes(2);
  const [first, second] = transport.mock.calls;
  const base = `https://gateway.ai.cloudflare.com/v1/${gateway.RESEARCH_GATEWAY_ACCOUNT_ID}/research-synthetic-fixture/custom-research-deepinfra/v1/openai`;
  expect(first?.[0]).toBe(base + '/chat/completions');
  expect(second?.[0]).toBe(base + '/embeddings');
  expect(JSON.parse(first?.[1]?.body as string)).toMatchObject({
    model: 'Qwen/Qwen3-VL-30B-A3B-Instruct',
    max_tokens: 2048,
    response_format: { type: 'json_schema' },
  });
  expect(JSON.parse(second?.[1]?.body as string)).toEqual({
    model: 'BAAI/bge-m3',
    input: ['Example record'],
  });
  for (const [, options] of transport.mock.calls) {
    expect(options).toMatchObject({
      method: 'POST',
      redirect: 'error',
      signal: expect.any(AbortSignal),
      headers: {
        'cf-aig-authorization': expect.stringMatching(/^Bearer /),
        'cf-aig-max-attempts': '1',
        'cf-aig-skip-cache': 'true',
        'cf-aig-collect-log': 'false',
      },
    });
  }
});

test('invalid structured provider output and oversized input cannot produce stored evidence', async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(completion([{ claim: 'missing provenance' }]))
    .mockResolvedValueOnce(Response.json({ data: [{ embedding: [] }] }));
  const router = createAiGatewayRouter(gateway, transport)!;
  await expect(
    router.extract(
      call,
      [{ page: 1, text: 'x'.repeat(12_001) }],
      extractionPromptVersion
    )
  ).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
  await expect(
    router.extract(call, pages, extractionPromptVersion)
  ).rejects.toThrow('candidate');
  await expect(
    router.embed({ ...call, modelId: researchModels.embed }, pages[0]!.text)
  ).rejects.toThrow('embedding response');
  expect(transport).toHaveBeenCalledTimes(2);
});

test('the GPU adapter sends only to its configured node with the matching project boundary and host grant', async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValue(completion([]));
  const node = {
    id: 'gpu-local',
    displayName: 'Local GPU',
    kind: 'our-gpu-node' as const,
  };
  const model = {
    id: 'open-model',
    purpose: 'extract' as const,
    openness: 'open' as const,
  };
  const localPolicy = {
    ...policy,
    dataBoundary: 'our-machines' as const,
    allowedModels: [{ modelId: model.id, host: node }],
  };
  const router = new OpenAiCompatibleModelRouter(
    {
      host: node,
      baseUrl: 'http://127.0.0.1:8080/v1/',
      boundary: 'our-machines',
      models: [model],
    },
    transport
  );
  const work = {
    modelId: model.id,
    hostId: node.id,
    policy: localPolicy,
    boundary: 'our-machines' as const,
  };
  await expect(
    router.extract(
      { ...work, boundary: 'client-machines' },
      pages,
      extractionPromptVersion
    )
  ).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
  await expect(
    router.extract(work, pages, extractionPromptVersion)
  ).resolves.toEqual([]);
  expect(transport.mock.calls[0]?.[0]).toBe(
    'http://127.0.0.1:8080/v1/chat/completions'
  );
  for (const baseUrl of [
    'http://gpu.lan:8080/v1',
    'http://10.0.0.5:8080/v1',
    'http://127.0.0.1.example.invalid/v1',
    'https://gpu.example.invalid/v1?',
    'https://gpu.example.invalid/v1#',
    'https://gpu.example.invalid/v1?key=1',
    'https://user@gpu.example.invalid/v1',
  ])
    expect(
      () =>
        new OpenAiCompatibleModelRouter(
          { host: node, baseUrl, boundary: 'our-machines', models: [model] },
          transport
        ),
      baseUrl
    ).toThrow('loopback');
  expect(transport).toHaveBeenCalledTimes(1);
});

test('Vectorize namespaces and physical IDs are project scoped and writes have a finite batch limit', async () => {
  const upsert = vi.fn(async (_rows: VectorizeVector[]) => ({
    mutationId: 'receipt',
  }));
  const query = vi.fn(
    async (_values: number[], _options: VectorizeQueryOptions) => ({
      matches: [{ metadata: { id: 'same', documentId: 'document' }, score: 1 }],
      count: 1,
    })
  );
  const index = new VectorizeIndex({ upsert, query } as unknown as Vectorize);
  const vector = {
    id: 'same',
    values: Array<number>(embeddingDimensions).fill(0.5),
    documentId: 'document',
  };
  await index.upsert('project-a', [vector]);
  await index.upsert('project-b', [vector]);
  const first = upsert.mock.calls[0]?.[0][0];
  const second = upsert.mock.calls[1]?.[0][0];
  expect(first?.id).not.toBe(second?.id);
  expect(first?.namespace).not.toBe(second?.namespace);
  expect(await index.search('project-a', vector.values, 2)).toEqual([
    { id: 'same', documentId: 'document', score: 1 },
  ]);
  expect(query).toHaveBeenCalledWith(
    vector.values,
    expect.objectContaining({ namespace: first?.namespace })
  );
  await expect(
    index.upsert('project-a', Array(101).fill(vector))
  ).rejects.toThrow('batch');
  expect(upsert).toHaveBeenCalledTimes(2);
});
