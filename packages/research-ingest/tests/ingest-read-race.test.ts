import { execFileSync } from 'node:child_process';
import { appendFileSync, closeSync, constants, openSync } from 'node:fs';
import {
  access,
  link,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { runResearch } from '../src/cli/commands';
import {
  IngestFileLimitError,
  readOptionalManifest,
  readWalkedIngestFile,
} from '../src/cli/dataset-files';
import { walkFiles } from '../src/node';
import { defaultIngestLimits } from '../src/types';

const hooks = vi.hoisted(() => ({
  beforeOpen: undefined as undefined | ((path: string) => Promise<void>),
  afterHandleStat: undefined as undefined | ((path: string) => Promise<void>),
  afterRealpath: undefined as undefined | ((path: string) => Promise<void>),
  beforePathRead: undefined as undefined | ((path: string) => Promise<void>),
  fakeStatSizePath: undefined as undefined | string,
  fakeStatSize: undefined as undefined | number,
  openCalls: [] as string[],
  pathReadCalls: [] as string[],
  handleReadCalls: 0,
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const open: typeof actual.open = async (path, ...rest) => {
    hooks.openCalls.push(String(path));
    await hooks.beforeOpen?.(String(path));
    const handle = await actual.open(path, ...rest);
    const origStat = handle.stat.bind(handle);
    handle.stat = (async (...args: unknown[]) => {
      const info = (await (origStat as (...a: unknown[]) => unknown)(
        ...args
      )) as Awaited<ReturnType<typeof handle.stat>>;
      await hooks.afterHandleStat?.(String(path));
      if (
        hooks.fakeStatSizePath === String(path) &&
        hooks.fakeStatSize !== undefined
      ) {
        return Object.assign(Object.create(Object.getPrototypeOf(info)), info, {
          size: hooks.fakeStatSize,
        });
      }
      return info;
    }) as typeof handle.stat;
    const origRead = handle.read.bind(handle);
    handle.read = (async (...args: unknown[]) => {
      hooks.handleReadCalls += 1;
      return await (origRead as (...a: unknown[]) => unknown)(...args);
    }) as typeof handle.read;
    return handle;
  };
  const realpath: typeof actual.realpath = (async (
    path: Parameters<typeof actual.realpath>[0],
    ...rest: unknown[]
  ) => {
    const resolved = await (actual.realpath as (...args: unknown[]) => unknown)(
      path,
      ...rest
    );
    await hooks.afterRealpath?.(String(path));
    return resolved;
  }) as typeof actual.realpath;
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
  const mocked = { ...actual, open, realpath, readFile: mockedReadFile };
  return { ...mocked, default: mocked };
});

const directories: string[] = [];

afterEach(async () => {
  hooks.beforeOpen =
    hooks.afterHandleStat =
    hooks.afterRealpath =
    hooks.beforePathRead =
      undefined;
  hooks.fakeStatSizePath = undefined;
  hooks.fakeStatSize = undefined;
  hooks.openCalls.length = 0;
  hooks.pathReadCalls.length = 0;
  hooks.handleReadCalls = 0;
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
  // Must refuse via fstat().size with byteSize === 25 and zero handle.read() calls (kills J2).
  appendFileSync(target, 'x'.repeat(20));
  hooks.handleReadCalls = 0;
  const oversizeErr = await readWalkedIngestFile(root, entry!, 10).then(
    () => null,
    (err: unknown) => err
  );
  expect(oversizeErr).toBeInstanceOf(IngestFileLimitError);
  expect((oversizeErr as IngestFileLimitError).byteSize).toBe(25);
  expect(hooks.handleReadCalls).toBe(0);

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

test('J3: post-open containment refuses a parent directory swapped to outside during open()', async () => {
  const { root, outside } = await setup();
  const { files } = await walkFiles(root, 100);
  const entry = files.find((f) => f.name === 'files/a.txt')!;
  const filesDir = join(root, 'files');
  const movedDir = join(outside, 'moved-files');

  // Swap files/ -> outside/moved-files AFTER pre-open containment check, right before open().
  // Because moved-files/a.txt has identical dev/ino and nlink=1, only post-open containment catches it.
  hooks.beforeOpen = async (path) => {
    if (path !== entry.path) return;
    hooks.beforeOpen = undefined;
    await rename(filesDir, movedDir);
    await symlink(movedDir, filesDir);
  };

  await expect(readWalkedIngestFile(root, entry, 1024)).rejects.toThrow(
    /escapes the input root/
  );
});

test('M-2: readWalkedIngestFile refuses symlink planted between realpath and lstat (PROBE 4)', async () => {
  const { root, outside, target } = await setup();
  const { files } = await walkFiles(root, 100);
  const entry = files.find((f) => f.name === 'files/a.txt')!;
  const movedFile = join(outside, 'same-inode.txt');
  let opened = false;
  hooks.afterHandleStat = async (path) => {
    if (path === target) opened = true;
  };
  hooks.afterRealpath = async (path) => {
    if (!opened || path !== target) return;
    hooks.afterRealpath = undefined;
    await rename(target, movedFile);
    await symlink(movedFile, target);
  };

  await expect(readWalkedIngestFile(root, entry, 1024)).rejects.toThrow(
    /escapes the input root/
  );
});

test('J6: runIngest converts IngestFileLimitError into rejected report entry and exit code 3', async () => {
  const { root, out, target } = await setup();
  hooks.fakeStatSizePath = target;
  hooks.fakeStatSize = defaultIngestLimits.maxFileBytes + 1;

  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runResearch(['ingest', root, '--out', out], {
    cwd: root,
    env: {},
    now: () => 1_700_000_000_000,
    stdout: (chunk) => stdout.push(chunk),
    stderr: (chunk) => stderr.push(chunk),
  });

  expect(code).toBe(3);
  const report = JSON.parse(
    await readFile(join(out, 'report.json'), 'utf8')
  ) as {
    summary: { rejected: number };
    files: Array<{
      path: string;
      status: string;
      byteSize: number;
      warnings: string[];
    }>;
  };
  expect(report.summary.rejected).toBe(1);
  expect(report.files).toEqual([
    expect.objectContaining({
      path: 'files/a.txt',
      status: 'rejected',
      byteSize: defaultIngestLimits.maxFileBytes + 1,
      warnings: ['limit:maxFileBytes'],
    }),
  ]);
});

test('M-1: loadManifest refuses symlink (PROBE 5), FIFO, oversize file, and hard link without path leaks', async () => {
  const runIo = (cwd: string) => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    return {
      stdout,
      stderr,
      io: {
        cwd,
        env: {},
        now: () => 1_700_000_000_000,
        stdout: (c: string) => stdout.push(c),
        stderr: (c: string) => stderr.push(c),
      },
    };
  };

  // 1. Symlink to outside manifest (PROBE 5)
  {
    const { base, root, outside, out } = await setup();
    const evil = join(outside, 'evil-manifest.json');
    await writeFile(
      evil,
      JSON.stringify({ files: [{ path: 'files/a.txt', split: 'held-out' }] })
    );
    await symlink(evil, join(root, 'manifest.json'));
    const { stderr, io } = runIo(root);
    const code = await runResearch(['ingest', root, '--out', out], io);
    expect(code).toBe(1);
    expect(stderr.join('')).toMatch(/not a regular file/);
    expect(stderr.join('')).not.toContain(base);
    await expect(access(join(out, 'documents.json'))).rejects.toThrow();
  }

  // 2. FIFO at manifest.json must fail promptly without blocking
  {
    const { base, root, out } = await setup();
    const fifoPath = join(root, 'manifest.json');
    execFileSync('mkfifo', [fifoPath]);
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<number>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        resolve(-1);
      }, 500);
    });
    const { stderr, io } = runIo(root);
    try {
      const code = await Promise.race([
        runResearch(['ingest', root, '--out', out], io),
        timeout,
      ]);
      expect(timedOut).toBe(false);
      expect(code).toBe(1);
      expect(stderr.join('')).toMatch(/not a regular file/);
      expect(stderr.join('')).not.toContain(base);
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
  }

  // 3. Oversize manifest.json refused via bounded reader and via runResearch
  {
    const { base, root, out } = await setup();
    const manifestPath = join(root, 'manifest.json');
    await writeFile(manifestPath, JSON.stringify({ files: [] }));
    await expect(readOptionalManifest(root, 4)).rejects.toThrow(
      IngestFileLimitError
    );

    hooks.fakeStatSizePath = manifestPath;
    hooks.fakeStatSize = defaultIngestLimits.maxFileBytes + 1;
    const { stderr, io } = runIo(root);
    const code = await runResearch(['ingest', root, '--out', out], io);
    expect(code).toBe(1);
    expect(stderr.join('')).toMatch(/exceeds read limit/);
    expect(stderr.join('')).not.toContain(base);
    hooks.fakeStatSizePath = undefined;
    hooks.fakeStatSize = undefined;
  }

  // 4. Hard link at manifest.json refused
  {
    const { base, root, outside, out } = await setup();
    const evil = join(outside, 'hard-manifest.json');
    await writeFile(
      evil,
      JSON.stringify({ files: [{ path: 'files/a.txt', split: 'held-out' }] })
    );
    await link(evil, join(root, 'manifest.json'));
    const { stderr, io } = runIo(root);
    const code = await runResearch(['ingest', root, '--out', out], io);
    expect(code).toBe(1);
    expect(stderr.join('')).toMatch(/hard links are refused/);
    expect(stderr.join('')).not.toContain(base);
  }
});

test('L-2: Unix domain socket in readWalkedIngestFile maps to redacted not-regular error', async () => {
  const { base, root } = await setup();
  const sockPath = join(root, 'files', 's.sock');
  const server = createServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(sockPath, resolveListen);
  });
  try {
    const err = await readWalkedIngestFile(
      root,
      { path: sockPath, name: 'files/s.sock', dev: 0, ino: 0 },
      1024
    ).then(
      () => null,
      (e: unknown) => e
    );
    expect(err).toBeInstanceOf(TypeError);
    expect((err as Error).message).toMatch(/not a regular file/);
    expect((err as Error).message).not.toContain(base);
  } finally {
    await new Promise<void>((resolveClose) =>
      server.close(() => resolveClose())
    );
  }
});

test('F-1: readWalkedIngestFile and readOptionalManifest reject hard links created after handle.stat()', async () => {
  const { root, outside } = await setup();
  const walked = (await walkFiles(root, 100)).files.find(
    (entry) => entry.name === 'files/a.txt'
  );
  expect(walked).toBeDefined();
  hooks.afterHandleStat = async () => {
    await link(walked!.path, join(outside, 'walked-hard.txt'));
  };
  await expect(readWalkedIngestFile(root, walked!, 1024)).rejects.toThrow(
    /escapes the input root/
  );
  hooks.afterHandleStat = undefined;

  const manifestPath = join(root, 'manifest.json');
  await writeFile(manifestPath, JSON.stringify({ files: [] }));
  hooks.afterHandleStat = async () => {
    await link(manifestPath, join(outside, 'manifest-hard.json'));
  };
  await expect(readOptionalManifest(root, 1024)).rejects.toThrow(
    /escapes the input root/
  );
});

test('F-2: post-open realRoot stability rejects a root swap before open() in manifest and walked reads', async () => {
  {
    const { root, outside } = await setup();
    await writeFile(join(root, 'manifest.json'), JSON.stringify({ files: [] }));
    await writeFile(
      join(outside, 'manifest.json'),
      JSON.stringify({ files: [{ path: 'files/a.txt', split: 'held-out' }] })
    );
    hooks.beforeOpen = async () => {
      await rename(root, `${root}.orig`);
      await symlink(outside, root);
    };
    await expect(readOptionalManifest(root, 1024)).rejects.toThrow(
      /escapes the input root/
    );
    hooks.beforeOpen = undefined;
  }

  {
    const { root, outside } = await setup();
    const walked = (await walkFiles(root, 100)).files.find(
      (entry) => entry.name === 'files/a.txt'
    );
    expect(walked).toBeDefined();
    await mkdir(join(outside, 'files'), { recursive: true });
    await rename(walked!.path, join(outside, 'files', 'a.txt'));
    hooks.beforeOpen = async () => {
      await rename(root, `${root}.orig`);
      await symlink(outside, root);
    };
    await expect(readWalkedIngestFile(root, walked!, 1024)).rejects.toThrow(
      /escapes the input root/
    );
  }
});

test('F-4: readOptionalManifest refuses symlink planted between realpath and lstat (PROBE 4)', async () => {
  const { root, outside } = await setup();
  const manifestPath = join(root, 'manifest.json');
  await writeFile(manifestPath, JSON.stringify({ files: [] }));
  let statDone = false;
  hooks.afterHandleStat = async () => {
    statDone = true;
  };
  hooks.afterRealpath = async (path) => {
    if (!statDone || path !== manifestPath) return;
    hooks.afterRealpath = undefined;
    const moved = join(outside, 'kept-manifest.json');
    await rename(manifestPath, moved);
    await symlink(moved, manifestPath);
  };
  await expect(readOptionalManifest(root, 1024)).rejects.toThrow(
    /escapes the input root/
  );
});
