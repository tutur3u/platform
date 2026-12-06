import { appendFileSync } from 'node:fs';
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { runResearch } from '../src/cli/commands';
import {
  IngestFileLimitError,
  readWalkedIngestFile,
} from '../src/cli/dataset-files';
import { walkFiles } from '../src/node';

const hooks = vi.hoisted(() => ({
  beforeOpen: undefined as undefined | ((path: string) => Promise<void>),
  afterHandleStat: undefined as undefined | ((path: string) => Promise<void>),
  beforePathRead: undefined as undefined | ((path: string) => Promise<void>),
  openCalls: [] as string[],
  pathReadCalls: [] as string[],
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const open: typeof actual.open = async (path, ...rest) => {
    hooks.openCalls.push(String(path));
    await hooks.beforeOpen?.(String(path));
    const handle = await actual.open(path, ...rest);
    const origStat = handle.stat.bind(handle);
    handle.stat = (async (...args: unknown[]) => {
      const info = await (origStat as (...a: unknown[]) => unknown)(...args);
      await hooks.afterHandleStat?.(String(path));
      return info;
    }) as typeof handle.stat;
    return handle;
  };
  const mockedReadFile = (async (
    path: Parameters<typeof actual.readFile>[0],
    ...rest: unknown[]
  ) => {
    if (typeof path === 'string') {
      hooks.pathReadCalls.push(path);
      await hooks.beforePathRead?.(path);
    }
    return (actual.readFile as (...args: unknown[]) => unknown)(path, ...rest);
  }) as typeof actual.readFile;
  const mocked = { ...actual, open, readFile: mockedReadFile };
  return { ...mocked, default: mocked };
});

const directories: string[] = [];

afterEach(async () => {
  hooks.beforeOpen = hooks.afterHandleStat = hooks.beforePathRead = undefined;
  hooks.openCalls.length = 0;
  hooks.pathReadCalls.length = 0;
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

async function setup() {
  const base = await mkdtemp(join(tmpdir(), 'research-ingest-race-'));
  directories.push(base);
  const root = join(base, 'drop');
  await mkdir(join(root, 'files'), { recursive: true });
  await mkdir(join(root, 'truth'), { recursive: true });
  await writeFile(join(root, 'files', 'a.txt'), 'clean');
  await writeFile(join(root, 'truth', 'held-out.json'), '{"secret":"truth"}');
  const outside = join(base, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'secret.txt'), 'outside-secret');
  const out = join(base, 'out');
  return {
    base,
    root,
    outside,
    out,
    target: join(root, 'files', 'a.txt'),
    truth: join(root, 'truth', 'held-out.json'),
  };
}

test('ingest reads walked files through one checked handle, never re-reading by path', async () => {
  const { root, out, target, truth } = await setup();
  hooks.beforePathRead = async (path) => {
    if (path !== target) return;
    await rm(target);
    await symlink(truth, target);
  };
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runResearch(['ingest', root, '--out', out], {
    cwd: root,
    env: {},
    now: () => 1_700_000_000_000,
    stdout: (chunk) => stdout.push(chunk),
    stderr: (chunk) => stderr.push(chunk),
  });
  expect(code).toBe(0);
  expect(hooks.pathReadCalls).not.toContain(target);
  const docs = JSON.parse(
    await readFile(join(out, 'documents.json'), 'utf8')
  ) as Array<{ name: string }>;
  expect(docs.map((d) => d.name)).toEqual(['files/a.txt']);
});

test('an ingest file swapped to a symlink after the walk is refused without following it', async () => {
  const { root, outside, target } = await setup();
  const { files } = await walkFiles(root, 100);
  const entry = files.find((f) => f.name === 'files/a.txt');
  expect(entry).toBeDefined();

  await rm(target);
  await symlink(join(outside, 'secret.txt'), target);

  await expect(readWalkedIngestFile(root, entry!, 1024)).rejects.toThrow(
    /not a regular file \(symlinks are refused\)/
  );
});

test('an ingest file replaced by another regular file after the walk is refused by dev/inode mismatch', async () => {
  const { root, target } = await setup();
  const { files } = await walkFiles(root, 100);
  const entry = files.find((f) => f.name === 'files/a.txt');
  expect(entry).toBeDefined();

  const replacement = `${target}.new`;
  await writeFile(replacement, 'swapped-content');
  await rename(replacement, target);

  await expect(readWalkedIngestFile(root, entry!, 1024)).rejects.toThrow(
    /changed after directory walk/
  );
});

test('a file that grows past maxFileBytes after the walk or after fstat is refused', async () => {
  const { root, target } = await setup();
  const { files } = await walkFiles(root, 100);
  const entry = files.find((f) => f.name === 'files/a.txt');
  expect(entry).toBeDefined();
  expect(entry!.size).toBe(5);

  // Case 1: grows in-place between walkFiles (lstat saw 5 bytes) and handle.stat() (fstat).
  appendFileSync(target, 'x'.repeat(20));
  await expect(readWalkedIngestFile(root, entry!, 10)).rejects.toThrow(
    IngestFileLimitError
  );

  // Case 2: grows in-place after handle.stat() (fstat saw <= 10 bytes) before handle.read().
  await writeFile(target, 'small');
  const walked2 = await walkFiles(root, 100);
  const entry2 = walked2.files.find((f) => f.name === 'files/a.txt')!;
  hooks.afterHandleStat = async (path) => {
    if (path === target) {
      appendFileSync(target, 'y'.repeat(64));
      hooks.afterHandleStat = undefined;
    }
  };
  await expect(readWalkedIngestFile(root, entry2, 10)).rejects.toThrow(
    IngestFileLimitError
  );
});

test('a hard-linked ingest file is refused', async () => {
  const { root, outside } = await setup();
  const hardPath = join(root, 'files', 'hard.txt');
  await link(join(outside, 'secret.txt'), hardPath);
  const { files } = await walkFiles(root, 100);
  const entry = files.find((f) => f.name === 'files/hard.txt');
  expect(entry).toBeDefined();

  await expect(readWalkedIngestFile(root, entry!, 1024)).rejects.toThrow(
    /hard links are refused/
  );
});

test('an ingest parent directory swapped to a symlink outside root is refused before open()', async () => {
  const { root, outside } = await setup();
  const { files } = await walkFiles(root, 100);
  const entry = files.find((f) => f.name === 'files/a.txt')!;
  const filesDir = join(root, 'files');
  await rename(filesDir, `${filesDir}.orig`);
  await symlink(outside, filesDir);
  hooks.openCalls.length = 0;

  await expect(readWalkedIngestFile(root, entry, 1024)).rejects.toThrow(
    /escapes the input root/
  );
  expect(hooks.openCalls).toEqual([]);
});

test('single-file ingest root reads cleanly through the checked handle', async () => {
  const { target } = await setup();
  const { files } = await walkFiles(target, 100);
  expect(files).toHaveLength(1);
  const bytes = await readWalkedIngestFile(target, files[0]!, 1024);
  expect(Buffer.from(bytes).toString()).toBe('clean');
});
