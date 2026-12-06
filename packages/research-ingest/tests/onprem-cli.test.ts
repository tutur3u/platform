import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { runResearch, type CliIo } from '../src/cli/commands';

const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(
    directories.splice(0).map((d) => rm(d, { recursive: true, force: true }))
  );
});

async function temp(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'research-onprem-cli-'));
  directories.push(directory);
  return directory;
}

async function readWithMode(
  path: string
): Promise<{ mode: number; text: string }> {
  const handle = await open(path, 'r');
  try {
    const info = await handle.stat();
    const text = await handle.readFile('utf8');
    return { mode: info.mode & 0o777, text };
  } finally {
    await handle.close();
  }
}

const secret = 'sentinel-secret-value-7f3a';

function io(cwd: string) {
  const out: string[] = [];
  const err: string[] = [];
  const request = vi.fn(async () => new Response('{}'));
  return {
    out,
    err,
    request,
    io: {
      stdout: (text: string) => out.push(text),
      stderr: (text: string) => err.push(text),
      cwd,
      env: {
        RESEARCH_S3_SECRET_ACCESS_KEY: secret,
        RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET: secret,
      },
      now: () => 1_000,
      request,
    } satisfies CliIo,
  };
}

const node = {
  id: 'gpu-01',
  name: 'Lab GPU 01',
  tunnelHostname: 'gpu-01.research.example.com',
  server: 'vllm',
  accessClientIdEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID',
  accessClientSecretEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
};
const onprem = {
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
  services: { postgres: true },
  nodes: [node],
  models: [
    {
      modelId: 'BAAI/bge-m3',
      purpose: 'embed',
      kind: 'our-gpu-node',
      host: 'gpu-01',
    },
  ],
};

async function configFile(
  dir: string,
  value: unknown = onprem,
  name = 'research.json'
) {
  const path = join(dir, name);
  await writeFile(path, JSON.stringify(value), { mode: 0o600 });
  return path;
}

test('up validates the config and prints the plan without starting or calling anything', async () => {
  const dir = await temp();
  await configFile(dir);
  const run = io(dir);
  expect(
    await runResearch(
      ['up', '--profile', 'onprem', '--config', 'research.json'],
      run.io
    )
  ).toBe(0);
  const plan = JSON.parse(run.out.join(''));
  expect(plan).toMatchObject({
    profile: 'onprem',
    writes: 'none',
    starts: expect.stringMatching(/^nothing/),
  });
  expect(plan.modelHosts[0].host).toBe(
    'Lab GPU 01, our GPU node at gpu-01.research.example.com (Cloudflare Tunnel)'
  );
  expect(plan.credentials).toContain('RESEARCH_S3_SECRET_ACCESS_KEY');
  expect(run.out.join('') + run.err.join('')).not.toContain(secret);
  expect(run.request).not.toHaveBeenCalled();
  expect(await readdir(dir)).toEqual(['research.json']);
});

test('up --write emits the manifests as 0600 files into an empty directory', async () => {
  const dir = await temp();
  await configFile(dir);
  const run = io(dir);
  expect(
    await runResearch(
      [
        'up',
        '--profile',
        'onprem',
        '--config',
        'research.json',
        '--write',
        'deploy',
      ],
      run.io
    )
  ).toBe(0);
  expect((await readdir(join(dir, 'deploy'))).sort()).toEqual([
    'compose.yaml',
    'research.env.example',
  ]);
  const compose = await readWithMode(join(dir, 'deploy', 'compose.yaml'));
  expect(compose.mode).toBe(0o600);
  expect(compose.text).toContain('127.0.0.1:5432:5432');
  expect(
    await runResearch(
      [
        'up',
        '--profile',
        'onprem',
        '--config',
        'research.json',
        '--write',
        'deploy',
      ],
      io(dir).io
    )
  ).toBe(1);
});

test('up refuses a profile mismatch, a missing config and an unbound model host', async () => {
  const dir = await temp();
  await configFile(dir);
  const mismatch = io(dir);
  expect(
    await runResearch(
      ['up', '--profile', 'demo', '--config', 'research.json'],
      mismatch.io
    )
  ).toBe(1);
  expect(mismatch.err.join('')).toContain('does not match');
  expect(await runResearch(['up', '--profile', 'onprem'], io(dir).io)).toBe(2);
  await configFile(dir, { ...onprem, nodes: [] }, 'unbound.json');
  const unbound = io(dir);
  expect(
    await runResearch(
      ['up', '--profile', 'onprem', '--config', 'unbound.json'],
      unbound.io
    )
  ).toBe(1);
  expect(unbound.err.join('')).toContain('not registered');
  const example = io(dir);
  expect(
    await runResearch(['up', '--profile', 'gpu-node', '--example'], example.io)
  ).toBe(0);
  expect(JSON.parse(example.out.join(''))).toMatchObject({
    profile: 'gpu-node',
  });
});

test('up never takes a config from generated or ingested content, its data or output, or a shared-writable file', async () => {
  const dir = await temp();
  const dataset = join(dir, 'dataset');
  await mkdir(join(dataset, 'truth'), { recursive: true });
  await writeFile(join(dataset, 'manifest.json'), '{}');
  await configFile(join(dataset, 'truth'), onprem, 'planted.json');
  const ingest = join(dir, 'ingest-out');
  await mkdir(join(ingest, 'blobs'), { recursive: true });
  await writeFile(join(ingest, 'report.json'), '{}');
  await writeFile(join(ingest, 'documents.json'), '[]');
  await configFile(join(ingest, 'blobs'), onprem, 'planted.json');
  await mkdir(join(dir, 'research-data'));
  await configFile(
    join(dir, 'research-data'),
    { ...onprem, paths: { data: '.', out: 'out' } },
    'inside.json'
  );
  await symlink(join(dataset, 'truth', 'planted.json'), join(dir, 'link.json'));
  for (const config of [
    'dataset/truth/planted.json',
    'ingest-out/blobs/planted.json',
    'research-data/inside.json',
    'link.json',
  ]) {
    const run = io(dir);
    expect(
      await runResearch(
        ['up', '--profile', 'onprem', '--config', config],
        run.io
      ),
      config
    ).toBe(1);
    expect(run.err.join(''), config).toMatch(
      /--config must be an operator file/
    );
  }
  const shared = await configFile(dir, onprem, 'shared.json');
  await chmod(shared, 0o666);
  const run = io(dir);
  expect(
    await runResearch(
      ['up', '--profile', 'onprem', '--config', 'shared.json'],
      run.io
    )
  ).toBe(1);
  expect(run.err.join('')).toContain('writable by other users');
  const subdir = join(dir, 'not-a-file');
  await mkdir(subdir);
  const dirRun = io(dir);
  expect(
    await runResearch(
      ['up', '--profile', 'onprem', '--config', 'not-a-file'],
      dirRun.io
    )
  ).toBe(1);
  expect(dirRun.err.join('')).toContain('--config must be a regular file');
});

test('node add prints the provider packet as a dry run and refuses any execute flag', async () => {
  const dir = await temp();
  const args = [
    'node',
    'add',
    '--id',
    'gpu-02',
    '--name',
    'Lab GPU 02',
    '--hostname',
    'gpu-02.research.example.com',
    '--server',
    'ollama',
    '--rotation-owner',
    'ops-oncall@tuturuuu.com',
  ];
  const network = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', network);
  const dry = io(dir);
  expect(await runResearch(args, dry.io)).toBe(0);
  expect(dry.out.join('')).toContain(
    '# Provider packet: register Research GPU node `gpu-02`'
  );
  expect(dry.err.join('')).toContain('no provider call');
  expect(dry.request).not.toHaveBeenCalled();
  expect(await readdir(dir)).toEqual([]);
  for (const refused of [
    '--apply',
    '--execute',
    '--yes',
    '--create',
    '--login',
    '--token',
  ]) {
    const run = io(dir);
    expect(await runResearch([...args, refused], run.io), refused).toBe(2);
    expect(run.err.join('')).toContain('dry-run only');
  }
  const out = io(dir);
  expect(await runResearch([...args, '--out', 'packet'], out.io)).toBe(0);
  expect((await readdir(join(dir, 'packet'))).sort()).toEqual([
    'PACKET.md',
    'SHA256SUMS',
    'payloads',
  ]);
  expect(JSON.parse(out.out.join('')).provider).toMatch(/^no call made/);
  expect(network).not.toHaveBeenCalled();

  const missingOwner = io(dir);
  expect(await runResearch(args.slice(0, -2), missingOwner.io)).toBe(1);
  expect(missingOwner.err.join('')).toContain('rotation-owner');

  const overCap = io(dir);
  expect(
    await runResearch([...args, '--token-duration-hours', '8760'], overCap.io)
  ).toBe(1);
  expect(overCap.err.join('')).toContain('2160');

  for (const hours of ['0x870', '2.16e3', ' 2160', '2160h', '+720', '0720']) {
    const loose = io(dir);
    expect(
      await runResearch([...args, `--token-duration-hours=${hours}`], loose.io),
      hours
    ).toBe(1);
    expect(loose.err.join(''), hours).toContain('whole number of hours');
  }
  const truncated = io(dir);
  expect(
    await runResearch(
      [...args.slice(0, -2), '--rotation-owner=ops-oncall@tuturuuu.com=x'],
      truncated.io
    )
  ).toBe(1);
  expect(truncated.err.join('')).toContain('rotation-owner');
  for (const owner of ['Owner', 'ops', 'someone', 'me']) {
    const placeholder = io(dir);
    expect(
      await runResearch(
        [...args.slice(0, -2), '--rotation-owner', owner],
        placeholder.io
      ),
      owner
    ).toBe(1);
  }
});

test('node add --register adds the node to an operator config once, as a local 0600 write', async () => {
  const dir = await temp();
  const config = await configFile(dir, { ...onprem, nodes: [], models: [] });
  const args = [
    'node',
    'add',
    '--id',
    'gpu-01',
    '--name',
    'Lab GPU 01',
    '--hostname',
    'gpu-01.research.example.com',
    '--server',
    'vllm',
    '--rotation-owner',
    'ops-oncall@tuturuuu.com',
    '--register',
    'research.json',
  ];
  expect(await runResearch(args, io(dir).io)).toBe(0);
  const first = await readWithMode(config);
  expect(JSON.parse(first.text).nodes).toEqual([node]);
  expect(first.mode).toBe(0o600);
  expect(await runResearch(args, io(dir).io)).toBe(0);
  const second = await readWithMode(config);
  expect(JSON.parse(second.text).nodes).toHaveLength(1);
  expect(second.mode).toBe(0o600);
  const changed = io(dir);
  expect(
    await runResearch(
      [
        ...args.slice(0, 9),
        'ollama',
        '--rotation-owner',
        'ops-oncall@tuturuuu.com',
        '--register',
        'research.json',
      ],
      changed.io
    )
  ).toBe(1);
  expect(changed.err.join('')).toContain('already registered');
});
