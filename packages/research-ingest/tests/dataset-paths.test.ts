import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  isDatasetMember,
  readDatasetFile,
  readDatasetMember,
} from '../src/cli/dataset-files';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

/** A minimal dataset: one member, the manifest and held-out truth. */
async function dataset() {
  const root = await mkdtemp(join(tmpdir(), 'research-dataset-paths-'));
  directories.push(root);
  await mkdir(join(root, 'files'));
  await mkdir(join(root, 'truth'));
  await writeFile(join(root, 'files', 'a.txt'), 'member');
  await writeFile(join(root, 'manifest.json'), '{"files":[]}');
  await writeFile(join(root, 'truth', 'held-out.json'), 'held-out truth');
  return root;
}

const backslashPaths = [
  'files/..\\truth\\held-out.json',
  'files\\..\\truth\\held-out.json',
  'files/sub\\..\\..\\truth/held-out.json',
  'files/..\\truth/held-out.json',
  'files/../truth\\held-out.json',
  'files/a/..\\..\\truth\\held-out.json',
  'files\\a.txt',
  'files/a\\b.txt',
];

test('a backslash in any path part is not a dataset member', () => {
  // Windows path handling reads the backslash as a separator and escapes files/.
  expect(
    win32.relative(
      'C:\\data',
      win32.resolve('C:\\data', 'files', '..\\truth\\held-out.json')
    )
  ).toBe('truth\\held-out.json');
  expect(isDatasetMember('files/a.txt')).toBe(true);
  for (const path of backslashPaths)
    expect(isDatasetMember(path), path).toBe(false);
});

test('every accepted member stays under files/ by POSIX and Windows path rules alike', () => {
  // The rule is plain string parsing, so it holds on any host; check both path flavours here.
  const candidates = [
    ...backslashPaths,
    'files/a.txt',
    'files/sub/a.txt',
    'files/../truth/held-out.json',
    'files/./a.txt',
    'files//a.txt',
    'files/',
    'truth/held-out.json',
  ];
  const accepted = candidates.filter((path) => isDatasetMember(path));
  expect(accepted).toEqual(['files/a.txt', 'files/sub/a.txt']);
  for (const [flavour, root] of [
    [posix, '/data'],
    [win32, 'C:\\data'],
  ] as const) {
    const area = flavour.join(root, 'files');
    for (const path of candidates) {
      const rel = flavour.relative(
        area,
        flavour.resolve(root, ...path.split('/'))
      );
      const inside =
        rel !== '' && !flavour.isAbsolute(rel) && !rel.startsWith('..');
      // Accepted implies inside; every escaping variant is refused.
      if (isDatasetMember(path))
        expect(inside, `${flavour.sep} ${path}`).toBe(true);
    }
  }
  // Each backslash variant really leaves files/ under Windows rules.
  for (const path of backslashPaths.filter((p) => p.includes('..')))
    expect(
      win32
        .relative(
          'C:\\data\\files',
          win32.resolve('C:\\data', ...path.split('/'))
        )
        .startsWith('..'),
      path
    ).toBe(true);
});

test('reads refuse backslash paths even when a file carries that literal name', async () => {
  const root = await dataset();
  // On POSIX each of these is one plain file name, so only the part check refuses it.
  await writeFile(join(root, 'files', '..\\truth\\held-out.json'), 'planted');
  await writeFile(join(root, 'files\\..\\truth\\held-out.json'), 'planted');
  await writeFile(join(root, 'files', 'a\\b.txt'), 'planted');
  for (const path of [
    'files/..\\truth\\held-out.json',
    'files\\..\\truth\\held-out.json',
    'files/a\\b.txt',
  ]) {
    await expect(readDatasetFile(root, path), path).rejects.toThrow(
      /escapes the dataset/
    );
    await expect(readDatasetMember(root, path), path).rejects.toThrow(
      /not a dataset file under files\//
    );
  }
  for (const path of backslashPaths)
    await expect(readDatasetMember(root, path), path).rejects.toThrow(
      /not a dataset file under files\//
    );
  expect((await readDatasetMember(root, 'files/a.txt')).toString()).toBe(
    'member'
  );
});

test('a member read must resolve under files/, even through a link inside the dataset', async () => {
  const root = await dataset();
  await rm(join(root, 'files'), { recursive: true });
  // files/ points at truth/: inside the dataset, so only the files/ area check refuses it.
  await symlink(join(root, 'truth'), join(root, 'files'));
  await expect(readDatasetMember(root, 'files/held-out.json')).rejects.toThrow(
    /escapes the dataset/
  );
  expect((await readDatasetFile(root, 'truth/held-out.json')).toString()).toBe(
    'held-out truth'
  );
  await expect(
    readDatasetFile(root, 'truth/held-out.json', 'files')
  ).rejects.toThrow(/escapes the dataset/);
});

test('reads refuse empty, dot and dot-dot parts', async () => {
  const root = await dataset();
  for (const path of [
    'files/../truth/held-out.json',
    'files/./a.txt',
    'files//a.txt',
    '../outside.txt',
  ])
    await expect(readDatasetFile(root, path), path).rejects.toThrow(
      /escapes the dataset/
    );
});
