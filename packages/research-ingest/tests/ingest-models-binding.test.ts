import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { generateDataset } from '@tuturuuu/research-generator';
import {
  realDataAllowed,
  realDataReadiness,
  realDataRefusal,
} from '@tuturuuu/research-onprem';
import { runResearch, type CliIo } from '../src/cli/commands';
import { SyntheticOnlyFence } from '../src/cli/models-binding';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((d) => rm(d, { recursive: true, force: true }))
  );
});

async function temp(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'research-ingest-models-'));
  directories.push(directory);
  return directory;
}

const node = {
  id: 'gpu-01',
  name: 'Lab GPU 01',
  tunnelHostname: 'gpu-01.research.example.com',
  server: 'vllm',
  accessClientIdEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID',
  accessClientSecretEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
};
const nodeUrl = 'https://gpu-01.research.example.com/v1';
const ocrId = 'qwen2.5-vl-7b-instruct';

/** An onprem profile with one registered node that allowlists one OCR model. */
const profile = {
  version: 1,
  profile: 'onprem',
  boundary: 'our-machines',
  postgres: { urlEnv: 'RESEARCH_PG_URL' },
  blobs: {
    endpoint: 'https://s3.research.example.com',
    bucket: 'research-files',
    region: 'us-east-1',
    accessKeyIdEnv: 'RESEARCH_S3_ACCESS_KEY_ID',
    secretAccessKeyEnv: 'RESEARCH_S3_SECRET_ACCESS_KEY',
  },
  vectors: { kind: 'pgvector' },
  nodes: [node],
  models: [
    { modelId: ocrId, purpose: 'ocr', kind: 'our-gpu-node', host: 'gpu-01' },
  ],
};

function endpoint(overrides: Record<string, unknown> = {}) {
  return {
    host: {
      id: 'gpu-01',
      displayName: 'Self-declared name',
      kind: 'our-gpu-node',
    },
    baseUrl: nodeUrl,
    models: [{ id: ocrId, purpose: 'ocr' }],
    ...overrides,
  };
}

function modelsFile(overrides: Record<string, unknown> = {}) {
  return {
    boundary: 'our-machines',
    endpoints: [endpoint()],
    ocr: { modelId: ocrId, hostId: 'gpu-01' },
    ...overrides,
  };
}

const ocrReply = () =>
  Response.json({
    choices: [{ message: { content: '{"lines":[{"text":"SYNTHETIC"}]}' } }],
  });

async function setup() {
  const root = await temp();
  const data = join(root, 'data');
  const generated = io(root);
  expect(
    await runResearch(
      [
        'generate',
        '--size',
        '2',
        '--seed',
        'fence',
        '--focus',
        'format=png-scan',
        '--out',
        data,
      ],
      generated.io
    ),
    generated.err.join('')
  ).toBe(0);
  const config = join(root, 'profile.json');
  await writeFile(config, JSON.stringify(profile), { mode: 0o600 });
  return { root, data, config };
}

function io(cwd: string) {
  const out: string[] = [];
  const err: string[] = [];
  const urls: string[] = [];
  return {
    out,
    err,
    urls,
    io: {
      stdout: (text: string) => out.push(text),
      stderr: (text: string) => err.push(text),
      cwd,
      env: {},
      now: () => 1_000,
      request: async (url: string) => {
        urls.push(url);
        return ocrReply();
      },
    } satisfies CliIo,
  };
}

async function ingest(
  root: string,
  data: string,
  models: unknown,
  extra: string[]
) {
  const file = join(root, `models-${Math.random().toString(36).slice(2)}.json`);
  await writeFile(file, JSON.stringify(models), { mode: 0o600 });
  const out = join(root, `out-${Math.random().toString(36).slice(2)}`);
  const run = io(root);
  const code = await runResearch(
    ['ingest', data, '--out', out, '--models', file, ...extra],
    run.io
  );
  return { code, out, err: run.err.join(''), urls: run.urls };
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  );
}

test('no real-data capability exists: origin Access, erasure and race-free reads are all absent', () => {
  expect(realDataReadiness).toEqual({
    originAccess: false,
    erasure: false,
    ingestReadRace: false,
  });
  expect(Object.isFrozen(realDataReadiness)).toBe(true);
  expect(realDataAllowed()).toBe(false);
  for (const name of ['origin Access', 'on-prem erasure', 'O_NOFOLLOW'])
    expect(realDataRefusal()).toContain(name);
});

test('ingest --models calls a registered node at its tunnel URL for a generated dataset', async () => {
  const { root, data, config } = await setup();
  const run = await ingest(root, data, modelsFile(), ['--config', config]);
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  expect(run.urls.length).toBeGreaterThan(0);
  for (const url of run.urls) expect(url).toBe(`${nodeUrl}/chat/completions`);
});

test('ingest --models rejects every endpoint that is not a registered host', async () => {
  const { root, data, config } = await setup();
  const withConfig = ['--config', config];
  const cases: [string, unknown, string[], RegExp][] = [
    [
      'no profile config',
      modelsFile(),
      [],
      /--models needs --config <profile config>/,
    ],
    [
      'unregistered node',
      modelsFile({
        endpoints: [
          endpoint({
            host: { id: 'gpu-99', displayName: 'GPU', kind: 'our-gpu-node' },
          }),
        ],
        ocr: { modelId: ocrId, hostId: 'gpu-99' },
      }),
      withConfig,
      /gpu-99 is not a our-gpu-node host registered in the profile config/,
    ],
    [
      'registered node at another URL',
      modelsFile({
        endpoints: [endpoint({ baseUrl: 'https://elsewhere.example.com/v1' })],
      }),
      withConfig,
      /gpu-01 must use its registered base URL https:\/\/gpu-01\.research\.example\.com\/v1/,
    ],
    [
      'loopback stand-in for a node',
      modelsFile({
        endpoints: [endpoint({ baseUrl: 'http://127.0.0.1:8100/v1' })],
      }),
      withConfig,
      /must use its registered base URL/,
    ],
    [
      'gateway endpoint',
      modelsFile({
        boundary: 'cloudflare-test',
        endpoints: [
          endpoint({
            host: {
              id: 'deepinfra',
              displayName: 'Open models hosted by DeepInfra',
              kind: 'gateway-routed-third-party',
            },
            baseUrl: 'https://gateway.ai.cloudflare.com/v1/a/b/compat',
          }),
        ],
        ocr: { modelId: ocrId, hostId: 'deepinfra' },
      }),
      withConfig,
      /boundary cloudflare-test does not match the profile config's our-machines/,
    ],
    [
      'model the profile does not allowlist',
      modelsFile({
        endpoints: [
          endpoint({ models: [{ id: 'other-model', purpose: 'ocr' }] }),
        ],
        ocr: { modelId: 'other-model', hostId: 'gpu-01' },
      }),
      withConfig,
      /other-model \(ocr\) is not allowlisted on gpu-01/,
    ],
    [
      'allowlisted model for another purpose',
      modelsFile({
        endpoints: [
          endpoint({ models: [{ id: ocrId, purpose: 'transcribe' }] }),
        ],
        ocr: undefined,
        transcribe: { modelId: ocrId, hostId: 'gpu-01' },
      }),
      withConfig,
      /\(transcribe\) is not allowlisted on gpu-01/,
    ],
  ];
  for (const [name, models, extra, message] of cases) {
    const run = await ingest(root, data, models, extra);
    expect(run.code, name).toBe(1);
    expect(run.err, name).toMatch(message);
    expect(run.urls, name).toEqual([]);
    expect(await exists(join(run.out, 'report.json')), name).toBe(false);
  }
});

test('ingest --models refuses real documents for a registered node before any model call', async () => {
  const { root, data, config } = await setup();
  const withConfig = ['--config', config];
  // A scan that is not in this dataset stands in for a real document.
  const scan = (
    await generateDataset({
      size: 1,
      seed: 'other',
      focus: { formats: ['png-scan'] },
    })
  ).files[0]?.bytes as Uint8Array;
  expect(scan).toBeInstanceOf(Uint8Array);
  const manifest = JSON.parse(
    await readFile(join(data, 'manifest.json'), 'utf8')
  ) as { files: { path: string; sha256: string }[] };
  const first = manifest.files[0]?.path as string;

  const loose = join(root, 'scans');
  await mkdir(loose);
  for (let index = 0; index < 2; index++)
    await writeFile(join(loose, `scan-${index}.png`), scan);
  const single = join(loose, 'scan-0.png');

  const edited = join(root, 'edited');
  await runResearch(
    [
      'generate',
      '--size',
      '2',
      '--seed',
      'fence',
      '--focus',
      'format=png-scan',
      '--out',
      edited,
    ],
    io(root).io
  );
  await writeFile(join(edited, first), scan);

  const forged = join(root, 'forged');
  await runResearch(
    [
      'generate',
      '--size',
      '2',
      '--seed',
      'fence',
      '--focus',
      'format=png-scan',
      '--out',
      forged,
    ],
    io(root).io
  );
  await writeFile(join(forged, first), scan);
  const { sha256 } = await import('@tuturuuu/research-core');
  const forgedManifest = structuredClone(manifest);
  (forgedManifest.files[0] as { sha256: string }).sha256 = await sha256(scan);
  await writeFile(
    join(forged, 'manifest.json'),
    JSON.stringify(forgedManifest)
  );

  const extra = join(root, 'extra');
  await runResearch(
    [
      'generate',
      '--size',
      '2',
      '--seed',
      'fence',
      '--focus',
      'format=png-scan',
      '--out',
      extra,
    ],
    io(root).io
  );
  await writeFile(join(extra, 'files', 'real-scan.png'), scan);

  for (const [name, input] of [
    ['a folder of real scans', loose],
    ['a single real file', single],
    ['a generated dataset with one file replaced', edited],
    ['a replaced file whose manifest hash was rewritten', forged],
    ['a generated dataset with an extra file', extra],
  ] as const) {
    const run = await ingest(root, input, modelsFile(), withConfig);
    expect(run.code, name).toBe(1);
    expect(run.err, name).toContain(realDataRefusal());
    expect(run.urls, name).toEqual([]);
    expect(await exists(join(run.out, 'report.json')), name).toBe(false);
  }

  // Without --models no model endpoint is called, so real files still ingest locally.
  const local = io(root);
  expect(
    await runResearch(
      ['ingest', loose, '--out', join(root, 'local-out')],
      local.io
    )
  ).toBe(0);
  expect(local.urls).toEqual([]);
});

test('the fence re-checks the exact bytes read for ingest, so a file swapped after the first pass is refused', async () => {
  const { data } = await setup();
  const { files } = await generateDataset({
    size: 2,
    seed: 'fence',
    focus: { formats: ['png-scan'] },
  });
  const bytes = new Map(files.map((file) => [file.path, file.bytes]));
  const fence = await SyntheticOnlyFence.open({
    root: data,
    files: [...bytes.keys()],
    denylist: [],
    read: async (name) => bytes.get(name) as Uint8Array,
  });
  const [name, original] = [...bytes.entries()][0] as [string, Uint8Array];
  await expect(fence.check(name, original)).resolves.toBeUndefined();
  await expect(
    fence.check(name, new Uint8Array([...original, 0]))
  ).rejects.toThrow(realDataRefusal());
  await expect(fence.check('files/unknown.png', original)).rejects.toThrow(
    realDataRefusal()
  );
});
