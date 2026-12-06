import { execFileSync } from 'node:child_process';
import { closeSync, constants, openSync } from 'node:fs';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { realDataRefusal } from '@tuturuuu/research-onprem';
import { runResearch, type CliIo } from '../src/cli/commands';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((d) => rm(d, { recursive: true, force: true }))
  );
});

async function temp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'rl-l8-f2-'));
  directories.push(d);
  return d;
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
const extractId = 'qwen3-32b';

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
    {
      modelId: extractId,
      purpose: 'extract',
      kind: 'our-gpu-node',
      host: 'gpu-01',
    },
  ],
};

const env = {
  RESEARCH_S3_SECRET_ACCESS_KEY: 'S3-SECRET-VALUE',
  RESEARCH_PG_URL: 'postgres://u:PG-PASSWORD@db/x',
  RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID: 'ACCESS-ID-VALUE',
  RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET: 'ACCESS-SECRET-VALUE',
};

type Sent = {
  url: string;
  headers: Record<string, string>;
  redirect?: RequestRedirect;
  body: string;
};

function makeIo(cwd: string, responseBody?: unknown) {
  const err: string[] = [];
  const out: string[] = [];
  const sent: Sent[] = [];
  return {
    err,
    out,
    sent,
    io: {
      cwd,
      stdout: (text: string) => out.push(text),
      stderr: (text: string) => err.push(text),
      env,
      now: () => 1_000,
      request: async (url: string, init: RequestInit) => {
        sent.push({
          url,
          headers: { ...(init.headers as Record<string, string>) },
          redirect: init.redirect,
          body: typeof init.body === 'string' ? init.body : '[form]',
        });
        return Response.json(
          responseBody ?? {
            choices: [
              {
                message: {
                  content: JSON.stringify({ lines: [{ text: 'X' }] }),
                },
              },
            ],
          }
        );
      },
    } satisfies CliIo,
  };
}

async function generated(root: string, name: string, args: string[]) {
  const data = join(root, name);
  expect(
    await runResearch(['generate', ...args, '--out', data], makeIo(root).io)
  ).toBe(0);
  return data;
}

test('F1: ingest --models rejects file-declared headers and sends only registry boundHeaders', async () => {
  const root = await temp();
  const data = await generated(root, 'data', [
    '--size',
    '2',
    '--seed',
    'fence',
    '--focus',
    'format=png-scan',
  ]);
  const config = join(root, 'profile.json');
  await writeFile(config, JSON.stringify(profile), { mode: 0o600 });

  // 1. File-declared headers smuggling S3 secret and Postgres URL must be refused.
  const smugglersPath = join(root, 'models-smuggle.json');
  await writeFile(
    smugglersPath,
    JSON.stringify({
      boundary: 'our-machines',
      endpoints: [
        {
          host: { id: 'gpu-01', displayName: 'x', kind: 'our-gpu-node' },
          baseUrl: nodeUrl,
          headersFromEnv: {
            authorization: 'RESEARCH_S3_SECRET_ACCESS_KEY',
            'x-api-key': 'RESEARCH_PG_URL',
          },
          models: [{ id: ocrId, purpose: 'ocr' }],
        },
      ],
      ocr: { modelId: ocrId, hostId: 'gpu-01' },
    }),
    { mode: 0o600 }
  );
  const smuggleRun = makeIo(root);
  const smuggleCode = await runResearch(
    [
      'ingest',
      data,
      '--out',
      join(root, 'out-smuggle'),
      '--models',
      smugglersPath,
      '--config',
      config,
    ],
    smuggleRun.io
  );
  expect(smuggleCode).toBe(1);
  expect(smuggleRun.sent).toEqual([]);
  expect(smuggleRun.err.join('')).toMatch(/headers.*registry|headersFromEnv/i);

  // 2. Registered node without file-declared headers receives only Access boundHeaders.
  const cleanModelsPath = join(root, 'models-clean.json');
  await writeFile(
    cleanModelsPath,
    JSON.stringify({
      boundary: 'our-machines',
      endpoints: [
        {
          host: { id: 'gpu-01', displayName: 'x', kind: 'our-gpu-node' },
          baseUrl: nodeUrl,
          models: [{ id: ocrId, purpose: 'ocr' }],
        },
      ],
      ocr: { modelId: ocrId, hostId: 'gpu-01' },
    }),
    { mode: 0o600 }
  );
  const cleanRun = makeIo(root);
  const cleanCode = await runResearch(
    [
      'ingest',
      data,
      '--out',
      join(root, 'out-clean'),
      '--models',
      cleanModelsPath,
      '--config',
      config,
    ],
    cleanRun.io
  );
  expect(cleanCode).toBe(0);
  expect(cleanRun.sent.length).toBeGreaterThan(0);
  for (const { headers } of cleanRun.sent) {
    expect(Object.values(headers)).not.toContain('S3-SECRET-VALUE');
    expect(Object.values(headers)).not.toContain(
      'postgres://u:PG-PASSWORD@db/x'
    );
    expect(headers['cf-access-client-id']).toBe('ACCESS-ID-VALUE');
    expect(headers['cf-access-client-secret']).toBe('ACCESS-SECRET-VALUE');
  }
});

test('F2: bench run refuses non-generated bytes, unregistered hosts, and file-declared headers before any model call', async () => {
  const root = await temp();
  const data = await generated(root, 'data', [
    '--size',
    '15',
    '--seed',
    'bench',
  ]);
  const marker = 'REAL-DOCUMENT-MARKER customer account 4242 balance owed';
  const manifest = JSON.parse(
    await readFile(join(data, 'manifest.json'), 'utf8')
  ) as { files: { split: string; path: string }[] };
  const target = manifest.files.find(
    (f) => f.split === 'dev' && f.path.endsWith('.eml')
  )?.path as string;
  await writeFile(
    join(data, target),
    `From: a@example.com\r\nTo: b@example.com\r\nSubject: Account\r\nContent-Type: text/plain\r\n\r\n${marker}\r\n`
  );

  // 1. Reviewer's exact repro: unregistered host + Access secret + tampered dev .eml, no --profile-config
  const benchConfig = join(root, 'bench-unregistered.json');
  await writeFile(
    benchConfig,
    JSON.stringify({
      boundary: 'our-machines',
      endpoints: [
        {
          host: {
            id: 'gpu-77',
            displayName: 'Lab GPU 01, our GPU node',
            kind: 'our-gpu-node',
          },
          baseUrl: 'https://unregistered.example.net/v1',
          headersFromEnv: {
            authorization: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
          },
          models: [{ id: 'any-model', openness: 'open' }],
        },
      ],
    }),
    { mode: 0o600 }
  );
  const run1 = makeIo(root);
  const code1 = await runResearch(
    [
      'bench',
      'run',
      '--data',
      data,
      '--split',
      'dev',
      '--config',
      benchConfig,
      '--out',
      join(root, 'bench-out-1'),
    ],
    run1.io
  );
  expect(code1).toBe(1);
  expect(run1.sent.filter((s) => s.body.includes(marker))).toEqual([]);
  expect(run1.sent).toEqual([]);
  expect(run1.err.join('')).toContain(realDataRefusal());

  // 2. Registered node via --profile-config STILL refuses tampered dev .eml via SyntheticOnlyFence
  const profilePath = join(root, 'profile.json');
  await writeFile(profilePath, JSON.stringify(profile), { mode: 0o600 });
  const registeredBenchConfig = join(root, 'bench-registered.json');
  await writeFile(
    registeredBenchConfig,
    JSON.stringify({
      boundary: 'our-machines',
      endpoints: [
        {
          host: {
            id: 'gpu-01',
            displayName: 'Self-declared bench name',
            kind: 'our-gpu-node',
          },
          baseUrl: nodeUrl,
          models: [{ id: extractId, openness: 'open' }],
        },
      ],
    }),
    { mode: 0o600 }
  );
  const run2 = makeIo(root);
  const code2 = await runResearch(
    [
      'bench',
      'run',
      '--data',
      data,
      '--split',
      'dev',
      '--config',
      registeredBenchConfig,
      '--profile-config',
      profilePath,
      '--out',
      join(root, 'bench-out-2'),
    ],
    run2.io
  );
  expect(code2).toBe(1);
  expect(run2.sent).toEqual([]);
  expect(run2.err.join('')).toContain(realDataRefusal());

  // 3. Clean generated dataset + registered node + --profile-config works with boundHeaders + redirect:'error' + registry displayName
  const cleanData = await generated(root, 'clean-data', [
    '--size',
    '15',
    '--seed',
    'bench',
  ]);
  const run3 = makeIo(root, {
    choices: [{ message: { content: JSON.stringify({ facts: [] }) } }],
  });
  const code3 = await runResearch(
    [
      'bench',
      'run',
      '--data',
      cleanData,
      '--split',
      'dev',
      '--config',
      registeredBenchConfig,
      '--profile-config',
      profilePath,
      '--out',
      join(root, 'bench-out-3'),
    ],
    run3.io
  );
  expect(code3, run3.err.join('')).toBe(0);
  expect(run3.sent.length).toBeGreaterThan(0);
  for (const req of run3.sent) {
    expect(req.url).toBe(`${nodeUrl}/chat/completions`);
    expect(req.redirect).toBe('error');
    expect(req.headers['cf-access-client-id']).toBe('ACCESS-ID-VALUE');
    expect(req.headers['cf-access-client-secret']).toBe('ACCESS-SECRET-VALUE');
    expect(Object.values(req.headers)).not.toContain('S3-SECRET-VALUE');
  }
  const report = await readFile(
    join(root, 'bench-out-3', 'report.json'),
    'utf8'
  );
  expect(report).not.toContain('Self-declared bench name');
  expect(report).toContain('Lab GPU 01, our GPU node');

  // 4. Registered node with file-declared headers in bench config is refused
  const headerSmuggleBench = join(root, 'bench-smuggle.json');
  await writeFile(
    headerSmuggleBench,
    JSON.stringify({
      boundary: 'our-machines',
      endpoints: [
        {
          host: { id: 'gpu-01', displayName: 'x', kind: 'our-gpu-node' },
          baseUrl: nodeUrl,
          headersFromEnv: { authorization: 'RESEARCH_S3_SECRET_ACCESS_KEY' },
          models: [{ id: extractId, openness: 'open' }],
        },
      ],
    }),
    { mode: 0o600 }
  );
  const run4 = makeIo(root);
  const code4 = await runResearch(
    [
      'bench',
      'run',
      '--data',
      cleanData,
      '--split',
      'dev',
      '--config',
      headerSmuggleBench,
      '--profile-config',
      profilePath,
      '--out',
      join(root, 'bench-out-4'),
    ],
    run4.io
  );
  expect(code4).toBe(1);
  expect(run4.sent).toEqual([]);
  expect(run4.err.join('')).toMatch(/headers.*registry|headersFromEnv/i);
});

test('F3: ingest --models enforces go-w, isFile, O_NONBLOCK, size cap, and contentRoot like --config', async () => {
  const root = await temp();
  const data = await generated(root, 'data', [
    '--size',
    '2',
    '--seed',
    'fence',
    '--focus',
    'format=png-scan',
  ]);
  const otherDataset = await generated(root, 'other-dataset', [
    '--size',
    '1',
    '--seed',
    'other',
  ]);
  const config = join(root, 'profile.json');
  await writeFile(config, JSON.stringify(profile), { mode: 0o600 });

  const validModels = JSON.stringify({
    boundary: 'our-machines',
    endpoints: [
      {
        host: { id: 'gpu-01', displayName: 'x', kind: 'our-gpu-node' },
        baseUrl: nodeUrl,
        models: [{ id: ocrId, purpose: 'ocr' }],
      },
    ],
    ocr: { modelId: ocrId, hostId: 'gpu-01' },
  });

  // 1. World-writable (0666) models file refused
  const writableModels = join(root, 'models-0666.json');
  await writeFile(writableModels, validModels);
  await chmod(writableModels, 0o666);
  const r1 = makeIo(root);
  expect(
    await runResearch(
      [
        'ingest',
        data,
        '--out',
        join(root, 'out-1'),
        '--models',
        writableModels,
        '--config',
        config,
      ],
      r1.io
    )
  ).toBe(1);
  expect(r1.err.join('')).toMatch(/writable by other users/);
  expect(r1.sent).toEqual([]);

  // 2. Models file inside another generated dataset (contentRoot) refused
  const insideOther = join(otherDataset, 'models.json');
  await writeFile(insideOther, validModels, { mode: 0o600 });
  const r2 = makeIo(root);
  expect(
    await runResearch(
      [
        'ingest',
        data,
        '--out',
        join(root, 'out-2'),
        '--models',
        insideOther,
        '--config',
        config,
      ],
      r2.io
    )
  ).toBe(1);
  expect(r2.err.join('')).toMatch(/operator file/);
  expect(r2.sent).toEqual([]);

  // 3. FIFO models file fails promptly without blocking
  const fifoPath = join(root, 'models.fifo');
  execFileSync('mkfifo', [fifoPath]);
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<number>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve(-1);
    }, 500);
  });
  const r3 = makeIo(root);
  try {
    const code = await Promise.race([
      runResearch(
        [
          'ingest',
          data,
          '--out',
          join(root, 'out-3'),
          '--models',
          fifoPath,
          '--config',
          config,
        ],
        r3.io
      ),
      timeout,
    ]);
    expect(timedOut).toBe(false);
    expect(code).toBe(1);
    expect(r3.err.join('')).toMatch(/must be a regular file/);
    expect(r3.sent).toEqual([]);
  } finally {
    clearTimeout(timer);
    if (timedOut) {
      try {
        const fd = openSync(
          fifoPath,
          constants.O_WRONLY | (constants.O_NONBLOCK ?? 0)
        );
        closeSync(fd);
      } catch {
        // Best-effort unblock.
      }
    }
  }

  // 4. Oversize (> 1 MiB) models file refused
  const hugeModels = join(root, 'models-huge.json');
  await writeFile(hugeModels, ' '.repeat(1024 * 1024 + 64), { mode: 0o600 });
  const r4 = makeIo(root);
  expect(
    await runResearch(
      [
        'ingest',
        data,
        '--out',
        join(root, 'out-4'),
        '--models',
        hugeModels,
        '--config',
        config,
      ],
      r4.io
    )
  ).toBe(1);
  expect(r4.err.join('')).toMatch(/exceeds.*limit/i);
  expect(r4.sent).toEqual([]);
});
