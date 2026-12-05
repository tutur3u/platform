import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { runResearch, type CliIo } from '../src/cli/commands';
import {
  datasetMetadata,
  isDatasetMember,
  isHeldOutTruth,
} from '../src/cli/dataset-files';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

/** Writes `files` under a fresh input directory and ingests `target` inside it. */
async function ingest(files: Record<string, string>, target = '') {
  const base = await mkdtemp(join(tmpdir(), 'research-ingest-metadata-'));
  directories.push(base);
  const input = join(base, 'input');
  await mkdir(input, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(input, name)), { recursive: true });
    await writeFile(join(input, name), text);
  }
  if (target === 'link-to-truth')
    await symlink(join(input, 'data', 'Truth'), join(input, target));
  const out = join(base, 'out');
  const err: string[] = [];
  let time = 0;
  const io: CliIo = {
    cwd: base,
    stdout: () => undefined,
    stderr: (text) => err.push(text),
    env: {},
    now: () => (time += 1_000),
  };
  const code = await runResearch(
    ['ingest', join(input, target), '--out', out],
    io
  );
  const report = JSON.parse(
    await readFile(join(out, 'report.json'), 'utf8').catch(
      () => '{"files":[],"skipped":[]}'
    )
  ) as { files: { path: string }[]; skipped: string[] };
  return {
    code,
    err: err.join(''),
    ingested: report.files.map((file) => file.path).sort(),
    skipped: report.skipped,
  };
}

test('the input root manifest and truth/ are skipped silently even without a dataset beside them', async () => {
  const cases: Record<string, string>[] = [
    { 'manifest.json': '{"files":[]}', 'notes.txt': 'Notes.' },
    { 'truth/tuning.json': '{"facts":[]}', 'notes.txt': 'Notes.' },
    { 'truth/held-out.json': '{"facts":[]}', 'notes.txt': 'Notes.' },
  ];
  for (const files of cases) {
    const run = await ingest(files);
    expect(run.code, Object.keys(files)[0]).toBe(0);
    expect(run.ingested, Object.keys(files)[0]).toEqual(['notes.txt']);
    expect(run.skipped, Object.keys(files)[0]).toEqual([]);
  }
});

test('truth folders and held-out files match in any letter case', async () => {
  const run = await ingest({
    'notes.txt': 'Notes.',
    'Manifest.json': '{"files":[]}',
    'TRUTH/tuning.json': '{}',
    'one/manifest.json': '{"files":[]}',
    'one/Truth/tuning.json': '{}',
    'two/MANIFEST.JSON': '{"files":[]}',
    'two/tRuTh/Held-Out.json': '{}',
    'loose/TRUTH/HELD-OUT.JSON': '{}',
    'loose2/truth/Held-Out.json': '{}',
  });
  expect(run.code).toBe(0);
  expect(run.ingested).toEqual(['notes.txt']);
  expect([...run.skipped].sort()).toEqual(
    [
      'loose/TRUTH/HELD-OUT.JSON',
      'loose2/truth/Held-Out.json',
      'one/Truth/tuning.json',
      'one/manifest.json',
      'two/MANIFEST.JSON',
      'two/tRuTh/Held-Out.json',
    ].map((name) => `${name} (dataset truth or manifest, not ingested)`)
  );
});

test('a held-out file or truth directory input is refused in any letter case', async () => {
  const files = {
    'data/manifest.json': '{"files":[]}',
    'data/Truth/HELD-OUT.JSON': '{}',
    'data/Truth/tuning.json': '{}',
  };
  for (const target of ['data/Truth/HELD-OUT.JSON', 'data/TRUTH/Held-Out.json'])
    expect((await ingest(files, target)).err, target).toContain(
      'Held-out truth is never ingested'
    );
  for (const target of [
    'data/Truth',
    'data/tRuTh',
    'data/TRUTH/tuning.json',
    'link-to-truth',
  ]) {
    const run = await ingest(files, target);
    expect(run.code, target).toBe(1);
    expect(run.err, target).toContain('Dataset truth is never ingested');
  }
  for (const path of [
    'x/truth/held-out.json',
    'x\\Truth\\Held-Out.json',
    'TRUTH/HELD-OUT.JSON',
    'x/tRuTh/held-OUT.json',
  ])
    expect(isHeldOutTruth(path), path).toBe(true);
});

test('dataset members and metadata ignore letter case for truth', () => {
  for (const path of [
    'files/truth/held-out.json',
    'files/Truth/held-out.json',
    'files/TRUTH/a.pdf',
    'files/a/tRuTh/b.pdf',
  ])
    expect(isDatasetMember(path), path).toBe(false);
  expect(
    [
      ...datasetMetadata([
        'A/Manifest.json',
        'A/TRUTH/tuning.json',
        'A/files/x.pdf',
        'b/truth/HELD-OUT.JSON',
      ]),
    ].sort()
  ).toEqual([
    'A/Manifest.json',
    'A/TRUTH/tuning.json',
    'b/truth/HELD-OUT.JSON',
  ]);
});
