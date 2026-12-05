import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { runResearch, type CliIo } from '../src/cli/commands';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

/** Writes `files` under a fresh input directory and ingests it. */
async function ingest(files: Record<string, string>) {
  const base = await mkdtemp(join(tmpdir(), 'research-ingest-metadata-'));
  directories.push(base);
  const input = join(base, 'input');
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(input, name)), { recursive: true });
    await writeFile(join(input, name), text);
  }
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
  const code = await runResearch(['ingest', input, '--out', out], io);
  const report = JSON.parse(
    await readFile(join(out, 'report.json'), 'utf8')
  ) as { files: { path: string }[]; skipped: string[] };
  return {
    code,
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
