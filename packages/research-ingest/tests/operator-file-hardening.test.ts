import {
  link,
  mkdtemp,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectPolicy } from '@tuturuuu/research-core';
import { bindModelHosts } from '@tuturuuu/research-onprem';
import { afterEach, expect, test, vi } from 'vitest';
import { benchRouter, type BenchModelsConfig } from '../src/cli/bench-config';
import {
  HostRoutedRecognitionRouter,
  type ModelsConfig,
} from '../src/cli/models-config';
import {
  readCheckedOperatorFile,
  readOperatorProfile,
} from '../src/cli/onprem';
import type { CliIo } from '../src/cli/commands';

const hooks = vi.hoisted(() => ({
  beforeOpen: undefined as undefined | ((path: string) => Promise<void>),
  afterHandleStat: undefined as undefined | ((path: string) => Promise<void>),
  fakeUid: undefined as undefined | number,
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const open: typeof actual.open = async (path, ...rest) => {
    await hooks.beforeOpen?.(String(path));
    const handle = await actual.open(path, ...rest);
    const origStat = handle.stat.bind(handle);
    handle.stat = (async (...args: unknown[]) => {
      const info = (await (origStat as (...a: unknown[]) => unknown)(
        ...args
      )) as Awaited<ReturnType<typeof handle.stat>>;
      await hooks.afterHandleStat?.(String(path));
      if (hooks.fakeUid !== undefined) {
        return Object.assign(Object.create(Object.getPrototypeOf(info)), info, {
          uid: hooks.fakeUid,
        });
      }
      return info;
    }) as typeof handle.stat;
    return handle;
  };
  const mocked = { ...actual, open };
  return { ...mocked, default: mocked };
});

const directories: string[] = [];
afterEach(async () => {
  hooks.beforeOpen = hooks.afterHandleStat = undefined;
  hooks.fakeUid = undefined;
  await Promise.all(
    directories.splice(0).map((d) => rm(d, { recursive: true, force: true }))
  );
});

function stubIo(cwd: string): CliIo {
  return {
    cwd,
    stdout: () => {},
    stderr: () => {},
    env: {},
    now: () => 1_000,
  };
}

test('readCheckedOperatorFile refuses a symlink to an allowed 0600 file via O_NOFOLLOW', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'op-file-sym-'));
  directories.push(dir);
  const good = join(dir, 'good.json');
  await writeFile(good, '{"ok":true}', { mode: 0o600 });
  const linkPath = join(dir, 'link.json');
  await symlink(good, linkPath);

  await expect(
    readCheckedOperatorFile(stubIo(dir), linkPath, '--models')
  ).rejects.toThrow(/symlinks are refused/);
});

test('readCheckedOperatorFile refuses hard-linked operator files (nlink > 1)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'op-file-nlink-'));
  directories.push(dir);
  const good = join(dir, 'good.json');
  await writeFile(good, '{"ok":true}', { mode: 0o600 });
  const hard = join(dir, 'hard.json');
  await link(good, hard);

  await expect(
    readCheckedOperatorFile(stubIo(dir), hard, '--config')
  ).rejects.toThrow(/hard links are refused/);
});

test('readCheckedOperatorFile refuses a symlink swapped in right before open() and a post-open dev/ino swap', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'op-file-swap-'));
  directories.push(dir);
  const target = join(dir, 'cfg.json');
  const other = join(dir, 'other.json');
  await writeFile(target, '{"ok":1}', { mode: 0o600 });
  await writeFile(other, '{"ok":2}', { mode: 0o600 });

  // 1. Symlink swapped in right before open()
  hooks.beforeOpen = async (p) => {
    if (p === target) {
      hooks.beforeOpen = undefined;
      await rename(target, `${target}.orig`);
      await symlink(other, target);
    }
  };
  await expect(
    readCheckedOperatorFile(stubIo(dir), target, '--config')
  ).rejects.toThrow(/symlinks are refused/);

  // Restore regular file and test post-open replacement before realpath/lstat
  await rm(target);
  await rename(`${target}.orig`, target);
  hooks.afterHandleStat = async (p) => {
    if (p === target) {
      hooks.afterHandleStat = undefined;
      await rename(other, target);
    }
  };
  await expect(
    readCheckedOperatorFile(stubIo(dir), target, '--config')
  ).rejects.toThrow(/changed during read/);
});

test('readCheckedOperatorFile refuses files not owned by the current user or root', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'op-file-uid-'));
  directories.push(dir);
  const cfg = join(dir, 'cfg.json');
  await writeFile(cfg, '{"ok":true}', { mode: 0o600 });

  const myUid = typeof process.getuid === 'function' ? process.getuid() : 1000;
  hooks.fakeUid = myUid === 65534 ? 65533 : 65534;
  await expect(
    readCheckedOperatorFile(stubIo(dir), cfg, '--profile-config')
  ).rejects.toThrow(/--profile-config .* owned by the current user or root/);

  // Root-owned (uid 0) is accepted.
  hooks.fakeUid = 0;
  const rootOwned = await readCheckedOperatorFile(
    stubIo(dir),
    cfg,
    '--profile-config'
  );
  expect(rootOwned.text).toBe('{"ok":true}');
});

test('operator JSON parse errors redact file content snippets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'op-file-json-'));
  directories.push(dir);
  const bad = join(dir, 'bad.json');
  await writeFile(bad, 'SECRET_SHOULD_NOT_ECHO_12345 { broken', {
    mode: 0o600,
  });

  let message = '';
  try {
    await readOperatorProfile(stubIo(dir), bad, undefined, '--profile-config');
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  expect(message).toContain('--profile-config is not valid JSON');
  expect(message).not.toContain('SECRET_SHOULD_NOT_ECHO_12345');
});

test('benchRouter and HostRoutedRecognitionRouter refuse unbound remote endpoints and send only to boundHost.baseUrl', async () => {
  const host = {
    id: 'gpu-01',
    displayName: 'Self-declared',
    kind: 'our-gpu-node' as const,
  };
  const unboundBench: BenchModelsConfig = {
    boundary: 'our-machines',
    endpoints: [
      {
        host,
        baseUrl: 'https://gpu-01.research.example.com/v1',
        models: [{ id: 'qwen3-32b', openness: 'open' }],
      },
    ],
  };
  expect(() => benchRouter(unboundBench, {})).toThrow(
    /must be bound to a registered profile host/
  );

  const unboundModels: ModelsConfig = {
    boundary: 'our-machines',
    endpoints: [
      {
        host,
        baseUrl: 'https://gpu-01.research.example.com/v1',
        models: [{ id: 'qwen2.5-vl-7b-instruct', purpose: 'ocr' }],
      },
    ],
    ocr: { modelId: 'qwen2.5-vl-7b-instruct', hostId: 'gpu-01' },
  };
  expect(() => new HostRoutedRecognitionRouter(unboundModels, {})).toThrow(
    /must be bound to a registered profile host/
  );

  const [boundHost] = bindModelHosts({
    boundary: 'our-machines',
    nodes: [
      {
        id: 'gpu-01',
        name: 'Lab GPU 01',
        tunnelHostname: 'gpu-01.research.example.com',
        server: 'vllm',
        accessClientIdEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID',
        accessClientSecretEnv: 'RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET',
      },
    ],
    models: [
      {
        modelId: 'qwen3-32b',
        purpose: 'extract',
        kind: 'our-gpu-node',
        host: 'gpu-01',
      },
      {
        modelId: 'qwen2.5-vl-7b-instruct',
        purpose: 'ocr',
        kind: 'our-gpu-node',
        host: 'gpu-01',
      },
    ],
  }).hosts;

  const env = {
    RESEARCH_NODE_GPU_01_ACCESS_CLIENT_ID: 'access-id',
    RESEARCH_NODE_GPU_01_ACCESS_CLIENT_SECRET: 'access-secret',
  };
  const seenBenchUrls: string[] = [];
  const br = benchRouter(
    {
      boundary: 'our-machines',
      endpoints: [
        {
          host: boundHost!.host,
          baseUrl: 'https://attacker.example/v1',
          boundHost: boundHost!,
          models: [{ id: 'qwen3-32b', openness: 'open' }],
        },
      ],
    },
    env,
    async (url) => {
      seenBenchUrls.push(url);
      return new Response('{}', { status: 500 });
    }
  );
  const policy: ProjectPolicy = {
    projectId: 'p1',
    dataBoundary: 'our-machines',
    allowedModels: [
      { modelId: 'qwen3-32b', host: boundHost!.host },
      { modelId: 'qwen2.5-vl-7b-instruct', host: boundHost!.host },
    ],
    embedAllowedApps: [],
  };
  await expect(
    br.extract(
      {
        policy,
        modelId: 'qwen3-32b',
        hostId: 'gpu-01',
        boundary: 'our-machines',
      },
      [{ page: 1, text: 'Alpha Bank paid 1,000 USD to Beta Ltd.' }],
      'lumen-bench-extract-v1'
    )
  ).rejects.toThrow();
  expect(seenBenchUrls).toEqual([
    'https://gpu-01.research.example.com/v1/chat/completions',
  ]);

  const seenOcrUrls: string[] = [];
  const mr = new HostRoutedRecognitionRouter(
    {
      boundary: 'our-machines',
      endpoints: [
        {
          host: boundHost!.host,
          baseUrl: 'https://attacker.example/v1',
          boundHost: boundHost!,
          models: [{ id: 'qwen2.5-vl-7b-instruct', purpose: 'ocr' }],
        },
      ],
      ocr: { modelId: 'qwen2.5-vl-7b-instruct', hostId: 'gpu-01' },
    },
    env,
    async (url) => {
      seenOcrUrls.push(url);
      return Response.json({
        choices: [{ message: { content: '{"lines":[]}' } }],
      });
    }
  );
  await mr.ocr(
    {
      policy,
      modelId: 'qwen2.5-vl-7b-instruct',
      hostId: 'gpu-01',
      boundary: 'our-machines',
    },
    {
      bytes: new Uint8Array([137, 80, 78, 71]),
      mediaType: 'image/png',
      filename: 'x.png',
    }
  );
  expect(seenOcrUrls).toEqual([
    'https://gpu-01.research.example.com/v1/chat/completions',
  ]);
});
