import { expect, test, vi } from 'vitest';
import { encodePng, writePdf } from '@tuturuuu/research-generator';
import {
  BoundedRecognizer,
  ingestFile,
  IngestRun,
  MemoryRecognitionRouter,
  OpenAiCompatibleRecognitionRouter,
  validateEndpointUrl,
} from '../src';
import {
  HostRoutedRecognitionRouter,
  parseModelsConfig,
} from '../src/cli/models-config';
import {
  artifact,
  audioModel,
  gpuHost,
  ocrModel,
  recognizer,
  setup,
} from './helpers';

const page = {
  width: 4,
  height: 2,
  pixels: new Uint8Array([0, 255, 0, 255, 255, 0, 255, 0]),
};
const png = () => encodePng(page);
const scannedPdf = (pages: number) =>
  writePdf(
    Array.from({ length: pages }, () => ({
      kind: 'image' as const,
      image: page,
    }))
  );
const lines = () => [{ text: 'HOLDER: CALVERA HOLDINGS' }];

test('the fence is required: a closed fence opens no recognizer and nothing reaches a model', async () => {
  const env = await setup({ fence: 0 });
  const router = new MemoryRecognitionRouter([ocrModel], { ocr: lines });
  expect(await recognizer(env, router)).toBeNull();
  const result = await ingestFile(
    { projectId: 'p', name: 'scan.png', bytes: png() },
    { ...env, recognizer: null }
  );
  expect(result.status).toBe('needs-model');
  expect(router.calls).toHaveLength(0);
});

test('closing the fence mid-run stops further model calls before the provider is reached', async () => {
  const env = await setup();
  let calls = 0;
  const router = new MemoryRecognitionRouter([ocrModel], {
    ocr: async () => {
      calls++;
      if (calls === 2) await env.pipeline.setFence('p', 1, 0);
      return lines();
    },
  });
  const run = new IngestRun({
    ...env,
    recognizer: await recognizer(env, router),
  });
  const results = [];
  for (let index = 0; index < 4; index++)
    results.push(
      await run.ingest({
        projectId: 'p',
        name: `scan-${index}.png`,
        bytes: png(),
      })
    );
  expect(calls).toBe(2);
  expect(results.map((result) => result.status)).toEqual([
    'read',
    'read',
    'needs-model',
    'needs-model',
  ]);
  expect(results[2]?.warnings).toContain('ocr-fence-closed');
  expect(results.every((result) => result.documentId)).toBe(true);
});

test('per-document page budget, per-run call budget and retry cap bound every model step', async () => {
  const env = await setup();
  const router = new MemoryRecognitionRouter([ocrModel], { ocr: lines });
  const pdfResult = await ingestFile(
    { projectId: 'p', name: 'scan.pdf', bytes: scannedPdf(3) },
    {
      ...env,
      recognizer: await recognizer(env, router, {
        maxModelPagesPerDocument: 2,
      }),
    }
  );
  expect(router.calls).toHaveLength(2);
  const pages = (await artifact(env, pdfResult.normalizedBlobKey as string))
    .pages;
  expect(pages.map((entry) => entry.status)).toEqual([
    'read',
    'read',
    'model-pending',
  ]);
  expect(pdfResult.warnings).toContain('ocr-document-budget');

  const budgetRouter = new MemoryRecognitionRouter([ocrModel], { ocr: lines });
  const run = new IngestRun({
    ...env,
    recognizer: await recognizer(env, budgetRouter, { maxModelCallsPerRun: 3 }),
  });
  for (let index = 0; index < 5; index++)
    await run.ingest({ projectId: 'p', name: `s${index}.png`, bytes: png() });
  expect(budgetRouter.calls).toHaveLength(3);
  expect(run.usage.modelCalls).toBe(3);

  let attempts = 0;
  const failing = new MemoryRecognitionRouter([ocrModel], {
    ocr: () => {
      attempts++;
      throw new Error('upstream 503');
    },
  });
  const failed = await ingestFile(
    { projectId: 'p', name: 'f.png', bytes: png() },
    { ...env, recognizer: await recognizer(env, failing, { modelAttempts: 2 }) }
  );
  expect(attempts).toBe(2);
  expect(failed.status).toBe('partial');
  expect(failed.warnings).toContain('ocr-failed');
});

test('only allowlisted open models on their pinned host may read files', async () => {
  const env = await setup({ allow: [audioModel] });
  const router = new MemoryRecognitionRouter([ocrModel, audioModel], {
    ocr: lines,
    transcribe: () => [{ text: 'xin chào', startSeconds: 0, endSeconds: 1 }],
  });
  const bounded = await recognizer(env, router);
  const image = await ingestFile(
    { projectId: 'p', name: 'scan.png', bytes: png() },
    { ...env, recognizer: bounded }
  );
  expect(image.warnings).toContain('ocr-not-permitted');
  expect(router.calls).toHaveLength(0);

  const wav = new Uint8Array(64);
  wav.set(new TextEncoder().encode('RIFF'), 0);
  wav.set(new TextEncoder().encode('WAVE'), 8);
  const audio = await ingestFile(
    { projectId: 'p', name: 'call.wav', bytes: wav },
    { ...env, recognizer: bounded }
  );
  expect(audio.status).toBe('read');
  expect(
    (await artifact(env, audio.normalizedBlobKey as string)).segments[0]
  ).toMatchObject({
    text: 'xin chào',
    kind: 'transcript',
    meta: { startSeconds: 0, endSeconds: 1 },
  });
  expect(router.calls).toEqual([
    {
      purpose: 'transcribe',
      modelId: audioModel.id,
      hostId: gpuHost.id,
      filename: 'call.wav',
    },
  ]);

  const closed = new MemoryRecognitionRouter(
    [{ ...ocrModel, openness: 'closed' }],
    { ocr: lines }
  );
  const closedEnv = await setup();
  await expect(
    closed.ocr(
      {
        policy: closedEnv.policy,
        modelId: ocrModel.id,
        hostId: gpuHost.id,
        boundary: 'our-machines',
      },
      { bytes: png(), mediaType: 'image/png', filename: 'x' }
    )
  ).rejects.toThrow('not permitted');
  await expect(
    router.ocr(
      {
        policy: closedEnv.policy,
        modelId: ocrModel.id,
        hostId: 'other-host',
        boundary: 'our-machines',
      },
      { bytes: png(), mediaType: 'image/png', filename: 'x' }
    )
  ).rejects.toThrow('not permitted');
});

test('recognition endpoints accept http only on loopback', () => {
  expect(validateEndpointUrl('http://127.0.0.1:8000/v1/')).toBe(
    'http://127.0.0.1:8000/v1'
  );
  expect(validateEndpointUrl('http://localhost:8000/v1')).toBe(
    'http://localhost:8000/v1'
  );
  expect(validateEndpointUrl('http://[::1]:8000/v1')).toBe(
    'http://[::1]:8000/v1'
  );
  expect(validateEndpointUrl('https://gateway.example.invalid/v1')).toBe(
    'https://gateway.example.invalid/v1'
  );
  for (const url of [
    'http://10.0.0.5/v1',
    'http://gpu.lan/v1',
    'http://127.0.0.1.example.invalid/v1',
    'https://user:pw@host/v1',
    'https://host/v1?key=1',
    'ftp://host/v1',
  ]) {
    expect(() => validateEndpointUrl(url), url).toThrow('loopback');
  }
});

function endpoint(
  responses: Response[],
  seen: { url: string; init: RequestInit }[]
) {
  return new OpenAiCompatibleRecognitionRouter(
    {
      host: gpuHost,
      baseUrl: 'http://127.0.0.1:8000/v1',
      boundary: 'our-machines',
      models: [
        { id: ocrModel.id, purpose: 'ocr', openness: 'open' },
        { id: audioModel.id, purpose: 'transcribe', openness: 'open' },
      ],
    },
    async (url, init) => {
      seen.push({ url, init });
      return responses.shift() ?? new Response('{}', { status: 500 });
    }
  );
}

test('the HTTPS router pins the host, refuses redirects and bounds responses', async () => {
  const env = await setup();
  const call = {
    policy: env.policy,
    modelId: ocrModel.id,
    hostId: gpuHost.id,
    boundary: 'our-machines' as const,
  };
  const image = { bytes: png(), mediaType: 'image/png', filename: 'scan.png' };
  const seen: { url: string; init: RequestInit }[] = [];
  const ok = endpoint(
    [
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                lines: [
                  {
                    text: 'RULE: AML-204',
                    bbox: { x: 0.1, y: 0.2, w: 0.5, h: 0.05 },
                  },
                ],
              }),
            },
          },
        ],
      }),
    ],
    seen
  );
  expect(await ok.ocr(call, image)).toEqual([
    { text: 'RULE: AML-204', bbox: { x: 0.1, y: 0.2, w: 0.5, h: 0.05 } },
  ]);
  expect(seen[0]?.url).toBe('http://127.0.0.1:8000/v1/chat/completions');
  expect(seen[0]?.init.redirect).toBe('error');
  expect(JSON.parse(String(seen[0]?.init.body)).model).toBe(ocrModel.id);

  await expect(ok.ocr({ ...call, hostId: 'elsewhere' }, image)).rejects.toThrow(
    'unavailable'
  );
  await expect(ok.ocr({ ...call, modelId: 'unlisted' }, image)).rejects.toThrow(
    'not permitted'
  );
  expect(seen).toHaveLength(1);

  const huge = endpoint([new Response('x'.repeat(2 * 1024 * 1024))], []);
  await expect(huge.ocr(call, image)).rejects.toThrow('exceeds limits');
  const failing = endpoint([new Response('nope', { status: 502 })], []);
  await expect(failing.ocr(call, image)).rejects.toThrow('request failed');

  const transcribed: { url: string; init: RequestInit }[] = [];
  const whisper = endpoint(
    [
      Response.json({
        segments: [{ text: 'Biên bản họp', start: 0, end: 3.2 }],
      }),
    ],
    transcribed
  );
  expect(
    await whisper.transcribe(
      { ...call, modelId: audioModel.id },
      {
        bytes: new Uint8Array(8),
        mediaType: 'audio/wav',
        filename: 'a.zip!/call.wav',
      }
    )
  ).toEqual([{ text: 'Biên bản họp', startSeconds: 0, endSeconds: 3.2 }]);
  expect(transcribed[0]?.url).toBe(
    'http://127.0.0.1:8000/v1/audio/transcriptions'
  );
  expect((transcribed[0]!.init.body as FormData).get('model')).toBe(
    audioModel.id
  );
});

test('models config names each serving host, reads secrets only from named env vars, and routes by host', async () => {
  const config = parseModelsConfig({
    boundary: 'our-machines',
    endpoints: [
      {
        host: gpuHost,
        baseUrl: 'http://127.0.0.1:9000/v1',
        headersFromEnv: { authorization: 'RESEARCH_GPU_TOKEN' },
        models: [{ id: ocrModel.id, purpose: 'ocr' }],
      },
    ],
    ocr: { modelId: ocrModel.id, hostId: gpuHost.id },
  });
  expect(() =>
    parseModelsConfig({
      ...config,
      ocr: { modelId: ocrModel.id, hostId: 'missing' },
    })
  ).toThrow('listed host');
  expect(() =>
    parseModelsConfig({
      ...config,
      endpoints: [{ ...config.endpoints[0], baseUrl: 'http://192.168.1.4/v1' }],
    })
  ).toThrow('loopback');
  expect(() =>
    parseModelsConfig({
      ...config,
      endpoints: [
        { ...config.endpoints[0], host: { ...gpuHost, displayName: ' ' } },
      ],
    })
  ).toThrow('serving host');
  expect(() =>
    parseModelsConfig({
      ...config,
      endpoints: [
        {
          ...config.endpoints[0],
          headersFromEnv: { authorization: 'Bearer abc' },
        },
      ],
    })
  ).toThrow('environment variable');
  const seen: RequestInit[] = [];
  const boundConfig = {
    ...config,
    endpoints: [
      {
        ...config.endpoints[0]!,
        boundHost: {
          host: gpuHost,
          baseUrl: 'http://127.0.0.1:9000/v1',
          boundary: 'our-machines' as const,
          models: [
            {
              id: ocrModel.id,
              purpose: 'ocr' as const,
              openness: 'open' as const,
            },
          ],
          headersFromEnv: {
            'cf-access-client-id': 'RESEARCH_NODE_LAB_GPU_1_ACCESS_CLIENT_ID',
            'cf-access-client-secret':
              'RESEARCH_NODE_LAB_GPU_1_ACCESS_CLIENT_SECRET',
          },
        },
      },
    ],
  };
  const router = new HostRoutedRecognitionRouter(
    boundConfig,
    {
      RESEARCH_NODE_LAB_GPU_1_ACCESS_CLIENT_ID: 'test-access-id',
      RESEARCH_NODE_LAB_GPU_1_ACCESS_CLIENT_SECRET: 'test-access-secret',
    },
    async (_url, init) => {
      seen.push(init);
      return Response.json({
        choices: [{ message: { content: '{"lines":[]}' } }],
      });
    }
  );
  const env = await setup();
  await router.ocr(
    {
      policy: env.policy,
      modelId: ocrModel.id,
      hostId: gpuHost.id,
      boundary: 'our-machines',
    },
    { bytes: png(), mediaType: 'image/png', filename: 'x' }
  );
  expect(
    (seen[0]!.headers as Record<string, string>)['cf-access-client-id']
  ).toBe('test-access-id');
  expect(
    (seen[0]!.headers as Record<string, string>)['cf-access-client-secret']
  ).toBe('test-access-secret');
  await expect(
    router.ocr(
      {
        policy: env.policy,
        modelId: ocrModel.id,
        hostId: 'other',
        boundary: 'our-machines',
      },
      { bytes: png(), mediaType: 'image/png', filename: 'x' }
    )
  ).rejects.toThrow('not configured');
  expect(BoundedRecognizer).toBeDefined();
});

test('headersFromEnv forwards only RESEARCH_* secrets into allowlisted credential headers', async () => {
  const endpoint = {
    host: gpuHost,
    baseUrl: 'http://127.0.0.1:9000/v1',
    models: [{ id: ocrModel.id, purpose: 'ocr' }],
  };
  const parse = (headersFromEnv: Record<string, string>) =>
    parseModelsConfig({
      boundary: 'our-machines',
      endpoints: [{ ...endpoint, headersFromEnv }],
      ocr: { modelId: ocrModel.id, hostId: gpuHost.id },
    });
  const refused: Record<string, string>[] = [
    { authorization: 'GITHUB_TOKEN' },
    { authorization: 'AWS_SECRET_ACCESS_KEY' },
    { 'x-forwarded-for': 'RESEARCH_GPU_TOKEN' },
    { cookie: 'RESEARCH_GPU_TOKEN' },
  ];
  for (const headersFromEnv of refused)
    expect(() => parse(headersFromEnv)).toThrow('RESEARCH_*');
  expect(
    parse({ 'X-API-Key': 'RESEARCH_GPU_KEY' }).endpoints[0]?.headersFromEnv
  ).toEqual({ 'X-API-Key': 'RESEARCH_GPU_KEY' });

  const seen: RequestInit[] = [];
  const router = new HostRoutedRecognitionRouter(
    {
      boundary: 'our-machines',
      endpoints: [
        {
          ...endpoint,
          models: [{ id: ocrModel.id, purpose: 'ocr' as const }],
          headersFromEnv: {
            authorization: 'GITHUB_TOKEN',
            cookie: 'RESEARCH_GPU_TOKEN',
            'X-API-Key': 'RESEARCH_GPU_KEY',
          },
          boundHost: {
            host: gpuHost,
            baseUrl: 'http://127.0.0.1:9000/v1',
            boundary: 'our-machines',
            models: [{ id: ocrModel.id, purpose: 'ocr', openness: 'open' }],
            headersFromEnv: {
              'cf-access-client-id': 'RESEARCH_NODE_LAB_GPU_1_ACCESS_CLIENT_ID',
              'cf-access-client-secret':
                'RESEARCH_NODE_LAB_GPU_1_ACCESS_CLIENT_SECRET',
            },
          },
        },
      ],
      ocr: { modelId: ocrModel.id, hostId: gpuHost.id },
    },
    {
      GITHUB_TOKEN: 'forge-token',
      RESEARCH_GPU_TOKEN: 'gpu-token',
      RESEARCH_GPU_KEY: 'gpu-key',
      RESEARCH_NODE_LAB_GPU_1_ACCESS_CLIENT_ID: 'node-access-id',
      RESEARCH_NODE_LAB_GPU_1_ACCESS_CLIENT_SECRET: 'node-access-secret',
    },
    async (_url, init) => {
      seen.push(init);
      return Response.json({
        choices: [{ message: { content: '{"lines":[]}' } }],
      });
    }
  );
  const env = await setup();
  await router.ocr(
    {
      policy: env.policy,
      modelId: ocrModel.id,
      hostId: gpuHost.id,
      boundary: 'our-machines',
    },
    { bytes: png(), mediaType: 'image/png', filename: 'x' }
  );
  const headers = seen[0]!.headers as Record<string, string>;
  expect(headers['cf-access-client-id']).toBe('node-access-id');
  expect(headers['cf-access-client-secret']).toBe('node-access-secret');
  expect(headers['x-api-key']).toBeUndefined();
  expect(headers.authorization).toBeUndefined();
  expect(headers.cookie).toBeUndefined();
  expect(JSON.stringify(headers)).not.toContain('forge-token');
  expect(JSON.stringify(headers)).not.toContain('gpu-token');
  expect(JSON.stringify(headers)).not.toContain('gpu-key');
});

test('endpoint URLs carrying a username, password, query or fragment are refused', () => {
  for (const url of [
    'https://user@gateway.example.invalid/v1',
    'https://:secret@gateway.example.invalid/v1',
    'http://user@127.0.0.1:8000/v1',
    'https://gateway.example.invalid/v1#frag',
    'https://gateway.example.invalid/v1?token=1',
    'https://gateway.example.invalid/v1?',
    'https://gateway.example.invalid/v1#',
    'http://127.0.0.1:8000/v1?',
  ])
    expect(() => validateEndpointUrl(url), url).toThrow('loopback');
});

test('every recognition request carries a 60 second timeout signal', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  try {
    const env = await setup();
    const seen: { url: string; init: RequestInit }[] = [];
    const router = endpoint(
      [
        Response.json({ choices: [{ message: { content: '{"lines":[]}' } }] }),
        Response.json({ segments: [] }),
      ],
      seen
    );
    const call = {
      policy: env.policy,
      hostId: gpuHost.id,
      boundary: 'our-machines' as const,
    };
    await router.ocr(
      { ...call, modelId: ocrModel.id },
      { bytes: png(), mediaType: 'image/png', filename: 'scan.png' }
    );
    await router
      .transcribe(
        { ...call, modelId: audioModel.id },
        { bytes: new Uint8Array(8), mediaType: 'audio/wav', filename: 'a.wav' }
      )
      .catch(() => undefined);
    expect(seen.length).toBe(2);
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([60_000, 60_000]);
    const signals = timeout.mock.results.map((result) => result.value);
    expect(seen.map(({ init }) => init.signal)).toEqual(signals);
    expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
  } finally {
    timeout.mockRestore();
  }
});
