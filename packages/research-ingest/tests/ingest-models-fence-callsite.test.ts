import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { parseProfileConfig, realDataRefusal } from '@tuturuuu/research-onprem';
import { runResearch, type CliIo } from '../src/cli/commands';
import { bindModelsToProfile } from '../src/cli/models-binding';
import {
  allowlistFromConfig,
  parseModelsConfig,
} from '../src/cli/models-config';

// Rewrites one dataset file in place (same inode, same length) after the
// fence's up-front pass and before the per-file ingest read.
const swap = vi.hoisted(() => ({
  armed: false,
  done: false,
  target: '',
  benchArmed: false,
  benchReads: 0,
  benchDone: false,
  benchTarget: '',
}));
vi.mock('../src/cli/dataset-files', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../src/cli/dataset-files')>();
  const fs = await import('node:fs/promises');
  return {
    ...original,
    readWalkedIngestFile: async (
      root: string,
      file: { path: string; name: string; dev: number; ino: number },
      maxBytes: number
    ) => {
      if (swap.armed && !swap.done && file.name.startsWith('files/')) {
        swap.done = true;
        swap.target = file.name;
        const bytes = new Uint8Array(await fs.readFile(file.path));
        const middle = Math.floor(bytes.length / 2);
        bytes[middle] = (bytes[middle] as number) ^ 0xff;
        await fs.writeFile(file.path, bytes);
      }
      return original.readWalkedIngestFile(root, file, maxBytes);
    },
    readDatasetMember: async (root: string, path: string) => {
      if (swap.benchArmed) {
        swap.benchReads += 1;
        // Pass 1 is SyntheticOnlyFence.open; flip bytes right before pass 2 (readSplit).
        if (swap.benchReads > swap.benchTarget.length && !swap.benchDone) {
          swap.benchDone = true;
          const full = join(root, path);
          const bytes = new Uint8Array(await fs.readFile(full));
          bytes[0] = (bytes[0] as number) ^ 0xff;
          await fs.writeFile(full, bytes);
        }
      }
      return original.readDatasetMember(root, path);
    },
  };
});

const directories: string[] = [];
afterEach(async () => {
  swap.armed = false;
  swap.done = false;
  swap.target = '';
  swap.benchArmed = false;
  swap.benchReads = 0;
  swap.benchDone = false;
  swap.benchTarget = '';
  await Promise.all(
    directories.splice(0).map((d) => rm(d, { recursive: true, force: true }))
  );
});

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
const models = {
  boundary: 'our-machines',
  endpoints: [
    {
      host: {
        id: 'gpu-01',
        displayName: 'Self-declared name',
        kind: 'our-gpu-node',
      },
      baseUrl: nodeUrl,
      models: [{ id: ocrId, purpose: 'ocr' }],
    },
  ],
  ocr: { modelId: ocrId, hostId: 'gpu-01' },
};
const registryName =
  'Lab GPU 01, our GPU node at gpu-01.research.example.com (Cloudflare Tunnel)';

// Kills R-M2d (`return { ...endpoint, host: bound.host }` -> `return { ...endpoint }`).
test('F6 (R-M2d): the bound host and allowlist carry the registry display name, never the models file name', () => {
  const bound = bindModelsToProfile(
    parseModelsConfig(structuredClone(models)),
    parseProfileConfig(structuredClone(profile))
  );
  expect(bound.endpoints[0]?.host).toEqual({
    id: 'gpu-01',
    kind: 'our-gpu-node',
    displayName: registryName,
  });
  for (const entry of allowlistFromConfig(bound))
    expect(entry.host.displayName).toBe(registryName);
  expect(JSON.stringify(bound)).not.toContain('Self-declared name');
});

function makeIo(cwd: string) {
  const err: string[] = [];
  const urls: string[] = [];
  return {
    err,
    urls,
    io: {
      cwd,
      stdout: () => undefined,
      stderr: (text: string) => err.push(text),
      env: {},
      now: () => 1_000,
      request: async (url: string) => {
        urls.push(url);
        return Response.json({
          choices: [{ message: { content: '{"lines":[{"text":"X"}]}' } }],
        });
      },
    } satisfies CliIo,
  };
}

// Kills R-M2f (delete `await fence?.check(file.name, bytes);` in runIngest).
test('F6 (R-M2f): a file rewritten in place after the fence pass is refused at the per-file check', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ingest-fence-callsite-'));
  directories.push(root);
  const data = join(root, 'data');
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
      makeIo(root).io
    )
  ).toBe(0);
  const config = join(root, 'profile.json');
  await writeFile(config, JSON.stringify(profile), { mode: 0o600 });
  const modelsPath = join(root, 'models.json');
  await writeFile(modelsPath, JSON.stringify(models), { mode: 0o600 });
  const out = join(root, 'out');
  const run = makeIo(root);
  swap.armed = true;
  const code = await runResearch(
    ['ingest', data, '--out', out, '--models', modelsPath, '--config', config],
    run.io
  );
  expect(swap.done).toBe(true);
  expect(code).toBe(1);
  expect(run.err.join('')).toContain(realDataRefusal());
  expect(run.err.join('')).toContain(swap.target);
  expect(run.urls).toEqual([]);
  await expect(access(join(out, 'report.json'))).rejects.toThrow();
  expect((await readFile(join(data, swap.target))).length).toBeGreaterThan(0);
});

// Kills bench per-file fence deletion (`await fence?.check(file.path, bytes);` in bench.ts).
test('F2 (bench per-file fence): a split file rewritten in place after SyntheticOnlyFence.open is refused in readSplit', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bench-fence-callsite-'));
  directories.push(root);
  const data = join(root, 'data');
  expect(
    await runResearch(
      ['generate', '--size', '15', '--seed', 'bench', '--out', data],
      makeIo(root).io
    )
  ).toBe(0);
  const manifest = JSON.parse(
    await readFile(join(data, 'manifest.json'), 'utf8')
  ) as { files: { split: string; path: string }[] };
  const devCount = manifest.files.filter((f) => f.split === 'dev').length;
  expect(devCount).toBeGreaterThan(0);

  const benchProfile = {
    ...profile,
    models: [
      {
        modelId: 'qwen3-32b',
        purpose: 'extract',
        kind: 'our-gpu-node',
        host: 'gpu-01',
      },
    ],
  };
  const profilePath = join(root, 'profile.json');
  await writeFile(profilePath, JSON.stringify(benchProfile), { mode: 0o600 });
  const benchConfigPath = join(root, 'bench.json');
  await writeFile(
    benchConfigPath,
    JSON.stringify({
      boundary: 'our-machines',
      endpoints: [
        {
          host: { id: 'gpu-01', displayName: 'x', kind: 'our-gpu-node' },
          baseUrl: nodeUrl,
          models: [{ id: 'qwen3-32b', openness: 'open' }],
        },
      ],
    }),
    { mode: 0o600 }
  );
  const out = join(root, 'bench-out');
  const run = makeIo(root);
  swap.benchTarget = 'x'.repeat(devCount);
  swap.benchArmed = true;
  const code = await runResearch(
    [
      'bench',
      'run',
      '--data',
      data,
      '--split',
      'dev',
      '--config',
      benchConfigPath,
      '--profile-config',
      profilePath,
      '--out',
      out,
    ],
    run.io
  );
  expect(swap.benchDone).toBe(true);
  expect(code).toBe(1);
  expect(run.err.join('')).toContain(realDataRefusal());
  expect(run.urls).toEqual([]);
  await expect(access(join(out, 'report.json'))).rejects.toThrow();
});
