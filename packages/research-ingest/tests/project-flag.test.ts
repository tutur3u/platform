import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { runResearch, type CliIo } from '../src/cli/commands';
import { projectFlag } from '../src/cli/project-flag';
import { FileBlobStore } from '../src/node';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  );
});

async function temp(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'research-project-'));
  directories.push(directory);
  return directory;
}

function io(cwd: string) {
  const err: string[] = [];
  return {
    err,
    io: {
      stdout: () => {},
      stderr: (text: string) => err.push(text),
      cwd,
      env: {},
      now: () => 1_000,
    } satisfies CliIo,
  };
}

const hostile = [
  '..',
  '.',
  '../escape',
  '/tmp/abs',
  'a/b',
  'a\\b',
  '',
  '.hidden',
];

test('a project name is a plain name, never a path', () => {
  expect(projectFlag(undefined)).toBe('local');
  expect(projectFlag('lumen-2026.12_a')).toBe('lumen-2026.12_a');
  for (const name of [...hostile, 'x'.repeat(65)])
    expect(() => projectFlag(name), name).toThrow('--project');
});

test.each(hostile.filter(Boolean))(
  'ingest and bench refuse --project %s before writing under the output directory',
  async (name) => {
    const root = await temp();
    await writeFile(join(root, 'note.txt'), 'North owns South.');
    const out = join(root, 'out');
    const ingest = io(root);
    expect(
      await runResearch(
        ['ingest', 'note.txt', '--out', out, '--project', name],
        ingest.io
      )
    ).toBe(1);
    expect(ingest.err.join('')).toContain('--project');
    const bench = io(root);
    expect(
      await runResearch(
        [
          'bench',
          'run',
          '--data',
          root,
          '--split',
          'dev',
          '--config',
          join(root, 'missing.json'),
          '--out',
          out,
          '--project',
          name,
        ],
        bench.io
      )
    ).toBe(1);
    expect(bench.err.join('')).toContain('--project');
    expect(await readdir(root)).toEqual(['note.txt']);
  }
);

test('the local blob store keeps every write inside its project directory', async () => {
  const root = await temp();
  const store = new FileBlobStore(join(root, 'blobs'));
  for (const projectId of ['..', '.', '../x', '/abs'])
    await expect(
      store.put(projectId, 'files/a', new Uint8Array([1])),
      projectId
    ).rejects.toThrow('Invalid local blob key');
  await store.put('lumen', 'files/a', new Uint8Array([1]));
  expect(await readdir(join(root, 'blobs'))).toEqual(['lumen']);
});
