import {
  chmod,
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
import type { DatasetManifest } from '@tuturuuu/research-generator';
import { afterEach, expect, test } from 'vitest';
import { runResearch, type CliIo } from '../src/cli/commands';
import { datasetMetadata, isDatasetMember } from '../src/cli/dataset-files';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await chmod(join(directory, 'data', 'truth', 'held-out.json'), 0o600).catch(
      () => undefined
    );
    await rm(directory, { recursive: true, force: true });
  }
});

function io(cwd: string) {
  const out: string[] = [];
  const err: string[] = [];
  let time = 0;
  return {
    out,
    err,
    io: {
      cwd,
      stdout: (text: string) => out.push(text),
      stderr: (text: string) => err.push(text),
      env: {},
      now: () => (time += 1_000),
    } satisfies CliIo,
  };
}

/** A generated dataset at <root>/data and a baseline config outside it. */
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'research-dataset-reads-'));
  directories.push(root);
  const data = join(root, 'data');
  expect(
    await runResearch(
      ['generate', '--size', '15', '--seed', 'reads', '--out', data],
      io(root).io
    )
  ).toBe(0);
  const config = join(root, 'models.json');
  await writeFile(
    config,
    JSON.stringify({
      boundary: 'our-machines',
      endpoints: [
        {
          host: {
            id: 'this-machine',
            displayName: 'This machine',
            kind: 'our-gpu-node',
          },
          baseline: true,
        },
      ],
    })
  );
  return { root, data, config };
}

async function bench(
  root: string,
  data: string,
  config: string,
  split = 'dev'
) {
  const run = io(root);
  const code = await runResearch(
    [
      'bench',
      'run',
      '--data',
      data,
      '--split',
      split,
      '--config',
      config,
      '--out',
      join(root, `out-${Math.random().toString(36).slice(2)}`),
    ],
    run.io
  );
  return { code, err: run.err.join(''), out: run.out.join('') };
}

async function manifestOf(data: string): Promise<DatasetManifest> {
  return JSON.parse(
    await readFile(join(data, 'manifest.json'), 'utf8')
  ) as DatasetManifest;
}

test('bench run refuses a dataset parent before opening any truth file', async () => {
  const { root, data, config } = await setup();
  const parent = join(root, 'datasets');
  await mkdir(parent);
  await rename(data, join(parent, 'one'));
  // Held-out truth is unreadable: any attempt to open it would surface EACCES.
  await chmod(join(parent, 'one', 'truth', 'held-out.json'), 0o000);
  for (const split of ['dev', 'held-out']) {
    const run = await bench(root, parent, config, split);
    expect(run.code, split).toBe(1);
    expect(run.err, split).toMatch(/one dataset directory .* not its parent/);
  }
  await chmod(join(parent, 'one', 'truth', 'held-out.json'), 0o600);
  const ok = await bench(root, join(parent, 'one'), config);
  expect(ok.err).toBe('');
  expect(ok.code).toBe(0);
});

test('a manifest entry outside files/ is refused, so a dev run cannot read held-out truth', async () => {
  const { root, data, config } = await setup();
  const manifest = await manifestOf(data);
  const dev = manifest.files.find((file) => file.split === 'dev')!;
  for (const path of [
    'truth/held-out.json',
    'manifest.json',
    'files/../truth/held-out.json',
    '../outside.txt',
    'files/..\\truth\\held-out.json',
    'files\\..\\truth\\held-out.json',
    'files/sub\\..\\..\\truth/held-out.json',
    'files/TRUTH/held-out.json',
  ]) {
    await writeFile(
      join(data, 'manifest.json'),
      JSON.stringify({
        ...manifest,
        files: [...manifest.files, { ...dev, path }],
      })
    );
    const run = await bench(root, data, config);
    expect(run.code, path).toBe(1);
    expect(run.err, path).toMatch(/not a dataset file under files\//);
  }
});

test('a symlinked split file, truth file or manifest pointing outside the dataset is refused', async () => {
  const { root, data, config } = await setup();
  const manifest = await manifestOf(data);
  const dev = manifest.files.find((file) => file.split === 'dev')!;
  const secret = join(root, 'secret.txt');
  await writeFile(secret, 'Outside the dataset.');

  await rm(join(data, dev.path));
  await symlink(secret, join(data, dev.path));
  const member = await bench(root, data, config);
  expect(member.code).toBe(1);
  expect(member.err).toMatch(/not a regular file \(symlinks are refused\)/);

  // The member files are real files, but their directory is a link out.
  await rm(join(data, dev.path));
  await writeFile(join(data, dev.path), 'Restored.');
  await rename(join(data, 'files'), join(root, 'elsewhere'));
  await symlink(join(root, 'elsewhere'), join(data, 'files'));
  const directory = await bench(root, data, config);
  expect(directory.code).toBe(1);
  expect(directory.err).toMatch(/escapes the dataset/);
  await rm(join(data, 'files'));
  await rename(join(root, 'elsewhere'), join(data, 'files'));

  const tuning = join(data, 'truth', 'tuning.json');
  await rename(tuning, join(root, 'tuning.json'));
  await symlink(join(root, 'tuning.json'), tuning);
  const truth = await bench(root, data, config);
  expect(truth.code).toBe(1);
  expect(truth.err).toMatch(/truth\/tuning\.json/);
});

test('ingest never reads dataset truth or manifests below its root', async () => {
  const { root, data } = await setup();
  const parent = join(root, 'datasets');
  await mkdir(parent);
  await rename(data, join(parent, 'one'));
  await mkdir(join(parent, 'loose', 'truth'), { recursive: true });
  await writeFile(join(parent, 'loose', 'truth', 'held-out.json'), '{}');
  const out = join(root, 'out');
  const run = io(root);
  expect(await runResearch(['ingest', parent, '--out', out], run.io)).toBe(0);
  const report = JSON.parse(
    await readFile(join(out, 'report.json'), 'utf8')
  ) as { files: { path: string }[]; skipped: string[] };
  const ingested = report.files.map((file) => file.path);
  expect(
    ingested.some((path) =>
      /^(?:[^/]+\/)*(?:truth\/.*|manifest\.json)$/.test(path)
    )
  ).toBe(false);
  expect(ingested.some((path) => path.startsWith('one/files/'))).toBe(true);
  expect(report.skipped).toEqual(
    expect.arrayContaining([
      'one/manifest.json (dataset truth or manifest, not ingested)',
      'one/truth/held-out.json (dataset truth or manifest, not ingested)',
      'loose/truth/held-out.json (dataset truth or manifest, not ingested)',
    ])
  );
  const direct = io(root);
  expect(
    await runResearch(
      ['ingest', join(parent, 'one', 'truth', 'held-out.json'), '--out', out],
      direct.io
    )
  ).toBe(1);
  expect(direct.err.join('')).toContain('Held-out truth is never ingested');
});

test('dataset member and metadata rules', () => {
  expect(isDatasetMember('files/a.pdf')).toBe(true);
  for (const path of [
    'truth/held-out.json',
    'manifest.json',
    'files',
    'files/../x',
    'files//x',
  ])
    expect(isDatasetMember(path), path).toBe(false);
  expect(
    [
      ...datasetMetadata([
        'manifest.json',
        'truth/tuning.json',
        'a/manifest.json',
        'a/truth/held-out.json',
        'a/files/x.pdf',
        'b/manifest.json',
        'c/truth/held-out.json',
      ]),
    ].sort()
  ).toEqual([
    'a/manifest.json',
    'a/truth/held-out.json',
    'c/truth/held-out.json',
    'manifest.json',
    'truth/tuning.json',
  ]);
});
