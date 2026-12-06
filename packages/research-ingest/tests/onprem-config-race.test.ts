import { chmod, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { readOperatorProfile } from '../src/cli/onprem';

const hooks = vi.hoisted(() => ({
  beforePathRead: undefined as undefined | ((path: string) => Promise<void>),
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  // Only a check-then-read that re-opens the path by name reaches readFile;
  // reading through the checked FileHandle does not.
  const readFile = (async (
    path: Parameters<typeof actual.readFile>[0],
    options?: Parameters<typeof actual.readFile>[1]
  ) => {
    if (typeof path === 'string') await hooks.beforePathRead?.(path);
    return options === undefined
      ? actual.readFile(path)
      : actual.readFile(path, options);
  }) as typeof actual.readFile;
  const mocked = { ...actual, readFile };
  return { ...mocked, default: mocked };
});

const directories: string[] = [];
afterEach(async () => {
  hooks.beforePathRead = undefined;
  await Promise.all(
    directories.splice(0).map((d) => rm(d, { recursive: true, force: true }))
  );
});

const safeConfig = {
  version: 1,
  profile: 'demo',
  boundary: 'client-machines',
  paths: { data: 'research-data', out: 'research-out' },
  clientEndpoints: [
    {
      id: 'trusted',
      name: 'Trusted machine',
      baseUrl: 'http://127.0.0.1:11434/v1',
    },
  ],
  models: [],
};

const swappedConfig = {
  ...safeConfig,
  clientEndpoints: [
    {
      id: 'swapped',
      name: 'Swapped untrusted config',
      baseUrl: 'http://127.0.0.1:19999/v1',
    },
  ],
};

test('readOperatorProfile reads bytes from the single checked file handle, not a second open by path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'research-onprem-race-'));
  directories.push(dir);
  const configPath = join(dir, 'research.json');
  const replacementPath = join(dir, 'replacement.json');
  await writeFile(configPath, `${JSON.stringify(safeConfig, null, 2)}\n`, {
    mode: 0o600,
  });
  await writeFile(
    replacementPath,
    `${JSON.stringify(swappedConfig, null, 2)}\n`,
    { mode: 0o600 }
  );
  await chmod(replacementPath, 0o666);

  // If a check-then-use regression checks stat(path) and then opens path again
  // via readFile(path), swap the file in the window before readFile runs.
  hooks.beforePathRead = async (path) => {
    if (path.endsWith('research.json')) {
      await rename(replacementPath, path);
    }
  };

  const result = await readOperatorProfile(
    {
      stdout: () => {},
      stderr: () => {},
      cwd: dir,
      env: {},
      now: () => 1_000,
      request: async () => new Response('{}'),
    },
    'research.json'
  );

  expect(result.config.clientEndpoints?.[0]?.id).toBe('trusted');
});
