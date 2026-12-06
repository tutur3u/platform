import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatasetManifest } from '@tuturuuu/research-generator';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runResearch, type CliIo } from '../src/cli/commands';

const directories: string[] = [];
let defaultCwd = '';
beforeEach(async () => {
  defaultCwd = await mkdtemp(join(tmpdir(), 'research-bench-'));
  directories.push(defaultCwd);
});
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  );
});

async function temp(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'research-bench-cli-'));
  directories.push(directory);
  return directory;
}

function io(overrides: Partial<CliIo> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  let time = 0;
  return {
    out,
    err,
    io: {
      cwd: defaultCwd,
      stdout: (text: string) => out.push(text),
      stderr: (text: string) => err.push(text),
      env: {},
      now: () => (time += 1_000),
      ...overrides,
    } satisfies CliIo,
  };
}

const machine = {
  id: 'this-machine',
  displayName: 'This machine',
  kind: 'our-gpu-node',
};

async function dataset(root: string): Promise<string> {
  const data = join(root, 'data');
  const run = io();
  expect(
    await runResearch(
      ['generate', '--size', '15', '--seed', 'bench', '--out', data],
      run.io
    )
  ).toBe(0);
  return data;
}

async function config(root: string, value: unknown): Promise<string> {
  const path = join(root, 'models.json');
  await writeFile(path, JSON.stringify(value), { mode: 0o600 });
  return path;
}

test('bench run scores the dev split locally and export writes JSON and safe CSV', async () => {
  const root = await temp();
  const data = await dataset(root);
  const models = await config(root, {
    boundary: 'our-machines',
    endpoints: [{ host: machine, baseline: true }],
  });
  // Dev never opens held-out files or the held-out truth.
  const manifest = JSON.parse(
    await readFile(join(data, 'manifest.json'), 'utf8')
  ) as DatasetManifest;
  const heldOut = manifest.files.filter((file) => file.split === 'held-out');
  expect(heldOut.length).toBeGreaterThan(0);
  for (const file of heldOut) await chmod(join(data, file.path), 0o000);
  await chmod(join(data, 'truth', 'held-out.json'), 0o000);

  // Relative paths resolve from the caller's directory, not the checkout's.
  const run = io({ cwd: root });
  const out = join(root, 'out');
  const code = await runResearch(
    [
      'bench',
      'run',
      '--data',
      'data',
      '--split',
      'dev',
      '--config',
      'models.json',
      '--out',
      'out',
    ],
    run.io
  );
  expect(run.err.join('')).toBe('');
  expect(code).toBe(0);
  const text = run.out.join('');
  expect(text).toMatch(
    /lumen-lexical-baseline@this-machine on This machine: score \d+\/100/
  );
  expect(text).toMatch(
    /Struggles with \S+ .*ttr research generate --scenario compliance-finance --size 200/
  );
  const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
  expect(report.split).toBe('dev');
  expect(report.results[0].operations.modelExtractCalls).toBeGreaterThan(0);

  const exported = io();
  expect(
    await runResearch(
      [
        'export',
        '--from',
        join(out, 'report.json'),
        '--out',
        join(root, 'export'),
      ],
      exported.io
    )
  ).toBe(0);
  const csv = await readFile(join(root, 'export', 'results.csv'), 'utf8');
  expect(csv.split('\r\n')[1]).toMatch(
    /^dev,lumen-lexical-baseline@this-machine,lumen-lexical-baseline,this-machine,This machine,our-gpu-node,completed,/
  );
  expect(await readFile(join(root, 'export', 'facts.csv'), 'utf8')).toMatch(
    /^split,config,document,outcome/
  );
  expect(
    JSON.parse(await readFile(join(root, 'export', 'results.json'), 'utf8'))
      .headline
  ).toHaveLength(1);
});

test('the held-out run reads only held-out data and prints no tuning actions', async () => {
  const root = await temp();
  const data = await dataset(root);
  const manifest = JSON.parse(
    await readFile(join(data, 'manifest.json'), 'utf8')
  ) as DatasetManifest;
  for (const file of manifest.files.filter(
    (entry) => entry.split !== 'held-out'
  ))
    await chmod(join(data, file.path), 0o000);
  await chmod(join(data, 'truth', 'tuning.json'), 0o000);
  const models = await config(root, {
    boundary: 'our-machines',
    endpoints: [{ host: machine, baseline: true }],
  });
  const run = io();
  expect(
    await runResearch(
      [
        'bench',
        'run',
        '--data',
        data,
        '--split',
        'held-out',
        '--config',
        models,
        '--out',
        join(root, 'out'),
      ],
      run.io
    )
  ).toBe(0);
  expect(run.out.join('')).not.toMatch(/Struggles/);
});

test('an operator STOP file halts model calls before the first one', async () => {
  const root = await temp();
  const data = await dataset(root);
  const models = await config(root, {
    boundary: 'our-machines',
    endpoints: [{ host: machine, baseline: true }],
  });
  const out = join(root, 'out');
  await mkdir(out, { recursive: true, mode: 0o700 });
  await writeFile(join(out, 'STOP'), '');
  const run = io();
  expect(
    await runResearch(
      [
        'bench',
        'run',
        '--data',
        data,
        '--split',
        'dev',
        '--config',
        models,
        '--out',
        out,
      ],
      run.io
    )
  ).toBe(3);
  const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
  expect(report.results[0].operations.modelExtractCalls).toBe(0);
  expect(report.results[0].stopReason).toBe('fence-closed');
});

test('a remote model is called on its pinned host with the retry cap, and nothing is allowed by default', async () => {
  const root = await temp();
  const data = await dataset(root);
  const gpu = {
    id: 'lab-gpu-1',
    displayName: 'Lab GPU 1, client machine at 127.0.0.1:8000',
    kind: 'client-machines',
  };
  const profilePath = join(root, 'profile.json');
  await writeFile(
    profilePath,
    JSON.stringify({
      version: 1,
      profile: 'demo',
      boundary: 'client-machines',
      clientEndpoints: [
        {
          id: 'lab-gpu-1',
          name: 'Lab GPU 1',
          baseUrl: 'http://127.0.0.1:8000/v1',
          headersFromEnv: { authorization: 'RESEARCH_CLIENT_LAB_TOKEN' },
        },
      ],
      models: [
        {
          modelId: 'qwen3-32b',
          purpose: 'extract',
          kind: 'client-machines',
          host: 'lab-gpu-1',
        },
      ],
    }),
    { mode: 0o600 }
  );
  const urls: string[] = [];
  const run = io({
    env: { RESEARCH_CLIENT_LAB_TOKEN: 'token-value' },
    request: async (url, init) => {
      urls.push(url);
      expect((init.headers as Record<string, string>).authorization).toBe(
        'token-value'
      );
      return new Response('{}', { status: 500 });
    },
  });
  const models = await config(root, {
    boundary: 'client-machines',
    endpoints: [
      {
        host: gpu,
        baseUrl: 'http://127.0.0.1:8000/v1',
        models: [
          { id: 'qwen3-32b', openness: 'open' },
          { id: 'closed-model', openness: 'closed' },
        ],
      },
    ],
  });
  const out = join(root, 'out');
  expect(
    await runResearch(
      [
        'bench',
        'run',
        '--data',
        data,
        '--split',
        'dev',
        '--config',
        models,
        '--profile-config',
        profilePath,
        '--models',
        'qwen3-32b',
        '--out',
        out,
      ],
      run.io
    )
  ).toBe(0);
  const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
  const readable = report.results[0].documents.filter(
    (doc: { outcome: string }) => doc.outcome === 'failed'
  ).length;
  expect(readable).toBeGreaterThan(0);
  expect(urls).toHaveLength(readable * 2);
  expect(new Set(urls)).toEqual(
    new Set(['http://127.0.0.1:8000/v1/chat/completions'])
  );

  // A closed model is never benched.
  const closed = io();
  expect(
    await runResearch(
      [
        'bench',
        'run',
        '--data',
        data,
        '--split',
        'dev',
        '--config',
        models,
        '--profile-config',
        profilePath,
        '--models',
        'closed-model',
        '--out',
        join(root, 'c'),
      ],
      closed.io
    )
  ).toBe(1);
  expect(closed.err.join('')).toMatch(/not an open model/);
});

test('bench config refusals: no config, plain http off loopback, undeclared openness, non-RESEARCH env', async () => {
  const root = await temp();
  const data = await dataset(root);
  const gpu = {
    id: 'lab-gpu-1',
    displayName: 'Our GPU node lab-gpu-1',
    kind: 'our-gpu-node',
  };
  const cases: [unknown, RegExp][] = [
    [
      {
        boundary: 'our-machines',
        endpoints: [
          {
            host: gpu,
            baseUrl: 'http://10.0.0.5:8000/v1',
            models: [{ id: 'm', openness: 'open' }],
          },
        ],
      },
      /https, or http on loopback/,
    ],
    [
      {
        boundary: 'our-machines',
        endpoints: [
          {
            host: gpu,
            baseUrl: 'https://gpu.example/v1',
            models: [{ id: 'm' }],
          },
        ],
      },
      /explicit openness/,
    ],
    [
      {
        boundary: 'our-machines',
        endpoints: [
          {
            host: gpu,
            baseUrl: 'https://gpu.example/v1',
            headersFromEnv: { authorization: 'HOME' },
            models: [{ id: 'm', openness: 'open' }],
          },
        ],
      },
      /RESEARCH_/,
    ],
    [
      {
        boundary: 'cloudflare-test',
        endpoints: [
          {
            host: { ...machine, kind: 'gateway-routed-third-party' },
            baseline: true,
          },
        ],
      },
      /never on a gateway host/,
    ],
    [
      {
        boundary: 'our-machines',
        endpoints: [
          { host: { id: 'x', kind: 'our-gpu-node' }, baseline: true },
        ],
      },
      /serving host/,
    ],
  ];
  for (const [value, message] of cases) {
    const run = io();
    const models = await config(root, value);
    expect(
      await runResearch(
        [
          'bench',
          'run',
          '--data',
          data,
          '--split',
          'dev',
          '--config',
          models,
          '--out',
          join(root, 'refused'),
        ],
        run.io
      )
    ).toBe(1);
    expect(run.err.join(''), JSON.stringify(value)).toMatch(message);
  }
  const missing = io();
  expect(
    await runResearch(
      ['bench', 'run', '--data', data, '--split', 'dev'],
      missing.io
    )
  ).toBe(1);
  expect(missing.err.join('')).toMatch(/--config <file> is required/);
  const badSplit = io();
  expect(
    await runResearch(
      ['bench', 'run', '--data', data, '--split', 'train', '--config', 'x'],
      badSplit.io
    )
  ).toBe(1);
  expect(badSplit.err.join('')).toMatch(/dev or held-out/);
});

test('generate --focus writes only files that match the weak spot', async () => {
  const root = await temp();
  const run = io();
  const out = join(root, 'focus');
  expect(
    await runResearch(
      [
        'generate',
        '--size',
        '4',
        '--seed',
        'f',
        '--focus',
        'format=xlsx,format=csv',
        '--out',
        out,
      ],
      run.io
    )
  ).toBe(0);
  expect(run.out.join('')).toMatch(/focus format=csv,format=xlsx/);
  const manifest = JSON.parse(
    await readFile(join(out, 'manifest.json'), 'utf8')
  ) as DatasetManifest;
  expect(manifest.files).toHaveLength(4);
  expect(manifest.files.every((file) => /\.(csv|xlsx)$/.test(file.path))).toBe(
    true
  );
});
