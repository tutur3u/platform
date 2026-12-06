import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  generateDataset,
  generatorVersion,
  type DatasetManifest,
} from '@tuturuuu/research-generator';
import { runResearch, type CliIo } from '../src/cli/commands';
import { ocrModel } from './helpers';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  );
});

async function temp(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'research-cli-'));
  directories.push(directory);
  return directory;
}

function io(overrides: Partial<CliIo> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (text: string) => out.push(text),
      stderr: (text: string) => err.push(text),
      cwd: process.cwd(),
      env: {},
      now: () => 1_000,
      ...overrides,
    } satisfies CliIo,
  };
}

test('generate writes deterministic files, a manifest and split-separated truth', async () => {
  const root = await temp();
  const first = io();
  expect(
    await runResearch(
      [
        'generate',
        '--scenario',
        'compliance-finance',
        '--size',
        '10',
        '--seed',
        '7',
        '--out',
        join(root, 'a'),
      ],
      first.io
    )
  ).toBe(0);
  expect(
    await runResearch(
      ['generate', '--size=10', '--seed=7', `--out=${join(root, 'b')}`],
      io().io
    )
  ).toBe(0);
  const manifestA = JSON.parse(
    await readFile(join(root, 'a', 'manifest.json'), 'utf8')
  ) as DatasetManifest;
  const manifestB = JSON.parse(
    await readFile(join(root, 'b', 'manifest.json'), 'utf8')
  ) as DatasetManifest;
  expect(manifestA).toEqual(manifestB);
  expect(manifestA.version).toBe(generatorVersion);
  const expected = await generateDataset({ size: 10, seed: '7' });
  expect(manifestA).toEqual(expected.manifest);
  for (const file of expected.files)
    expect(new Uint8Array(await readFile(join(root, 'a', file.path)))).toEqual(
      file.bytes
    );
  const tuning = JSON.parse(
    await readFile(join(root, 'a', 'truth', 'tuning.json'), 'utf8')
  ) as { cases: { split: string }[] };
  const heldOut = JSON.parse(
    await readFile(join(root, 'a', 'truth', 'held-out.json'), 'utf8')
  ) as { cases: { split: string }[] };
  expect(tuning.cases.every((entry) => entry.split !== 'held-out')).toBe(true);
  expect(heldOut.cases.every((entry) => entry.split === 'held-out')).toBe(true);
  expect(first.out.join('')).toContain('Generated 10 files');

  const refused = io();
  expect(
    await runResearch(
      ['generate', '--size', '10', '--out', join(root, 'a')],
      refused.io
    )
  ).toBe(1);
  expect(refused.err.join('')).toContain('not empty');
});

test('ingest reads a generated folder into local adapters, applies manifest splits and keeps everything', async () => {
  const root = await temp();
  await runResearch(
    ['generate', '--size', '10', '--seed', 'cli', '--out', join(root, 'data')],
    io().io
  );
  const run = io();
  expect(
    await runResearch(
      ['ingest', join(root, 'data'), '--out', join(root, 'out')],
      run.io
    )
  ).toBe(0);
  const report = JSON.parse(
    await readFile(join(root, 'out', 'report.json'), 'utf8')
  ) as { summary: Record<string, number>; files: { path: string }[] };
  expect(report.summary.rejected).toBe(0);
  expect(report.summary.unreadable).toBe(0);
  expect(report.summary.stored).toBe(report.summary.files);
  expect(
    report.files
      .map((file) => file.path)
      .every((path) => path.startsWith('files/'))
  ).toBe(true);
  const manifest = JSON.parse(
    await readFile(join(root, 'data', 'manifest.json'), 'utf8')
  ) as DatasetManifest;
  const documents = JSON.parse(
    await readFile(join(root, 'out', 'documents.json'), 'utf8')
  ) as { name: string; split?: string; blobKey: string }[];
  for (const file of manifest.files)
    expect(
      documents.find((document) => document.name === file.path)?.split
    ).toBe(file.split);
  const blobs = await readdir(join(root, 'out', 'blobs', 'local', 'files'));
  expect(blobs.length).toBeGreaterThan(0);
  expect(run.out.join('')).toContain('need a model');
});

test('ingest with a models config calls only the registered loopback host and halts on the STOP file', async () => {
  const root = await temp();
  const data = join(root, 'scans');
  expect(
    await runResearch(
      [
        'generate',
        '--size',
        '3',
        '--seed',
        'stop',
        '--focus',
        'format=png-scan',
        '--out',
        data,
      ],
      io().io
    )
  ).toBe(0);
  const host = {
    id: 'this-machine',
    displayName: 'This machine',
    kind: 'client-machines' as const,
  };
  const profile = join(root, 'profile.json');
  await writeFile(
    profile,
    JSON.stringify({
      version: 1,
      profile: 'demo',
      boundary: 'client-machines',
      clientEndpoints: [
        {
          id: host.id,
          name: host.displayName,
          baseUrl: 'http://127.0.0.1:8100/v1',
        },
      ],
      models: [
        {
          modelId: ocrModel.id,
          purpose: 'ocr',
          kind: 'client-machines',
          host: host.id,
        },
      ],
    }),
    { mode: 0o600 }
  );
  const config = join(root, 'models.json');
  await writeFile(
    config,
    JSON.stringify({
      boundary: 'client-machines',
      endpoints: [
        {
          host,
          baseUrl: 'http://127.0.0.1:8100/v1',
          models: [{ id: ocrModel.id, purpose: 'ocr' }],
        },
      ],
      ocr: { modelId: ocrModel.id, hostId: host.id },
    })
  );
  const out = join(root, 'out');
  const urls: string[] = [];
  const request = async (url: string) => {
    urls.push(url);
    if (urls.length === 1) await writeFile(join(out, 'STOP'), '');
    return Response.json({
      choices: [
        { message: { content: '{"lines":[{"text":"ACCOUNT OPENING FORM"}]}' } },
      ],
    });
  };
  const run = io({ request });
  expect(
    await runResearch(
      ['ingest', data, '--out', out, '--models', config, '--config', profile],
      run.io
    )
  ).toBe(0);
  expect(urls).toEqual(['http://127.0.0.1:8100/v1/chat/completions']);
  const report = JSON.parse(
    await readFile(join(out, 'report.json'), 'utf8')
  ) as { summary: Record<string, number>; usage: { modelCalls: number } };
  expect(report.usage.modelCalls).toBe(1);
  expect(report.summary.read).toBe(1);
  expect(report.summary['needs-model']).toBe(2);
});

test('the Cloudflare target is config only, and up and node need their required flags', async () => {
  const plan = io();
  expect(
    await runResearch(
      ['ingest', '/nonexistent', '--target', 'cloudflare'],
      plan.io
    )
  ).toBe(0);
  expect(JSON.parse(plan.out.join(''))).toMatchObject({
    target: 'cloudflare',
    writes: 'none',
  });
  const up = io();
  expect(await runResearch(['up'], up.io)).toBe(2);
  expect(up.err.join('')).toContain('--profile demo|onprem|gpu-node');
  const node = io();
  expect(await runResearch(['node'], node.io)).toBe(2);
  expect(node.err.join('')).toContain('node add --id <id>');
  const help = io();
  expect(await runResearch(['--help'], help.io)).toBe(0);
  expect(help.out.join('')).toContain('generate --scenario <pack> --size <n>');
  const bad = io();
  expect(
    await runResearch(
      ['generate', '--scenario', 'other', '--size', '2'],
      bad.io
    )
  ).toBe(1);
  expect(bad.err.join('')).toContain('Unknown scenario');
});

test('relative path arguments resolve from the caller directory, not the process directory', async () => {
  const root = await temp();
  const caller = join(root, 'caller');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(caller);
  expect(
    await runResearch(
      ['generate', '--size', '2', '--seed', 'rel', '--out', 'data'],
      io({ cwd: caller }).io
    )
  ).toBe(0);
  expect(
    await runResearch(
      ['ingest', 'data', '--out', 'out'],
      io({ cwd: caller }).io
    )
  ).toBe(0);
  expect(await readdir(join(caller, 'data'))).toContain('manifest.json');
  expect(await readdir(join(caller, 'out'))).toContain('report.json');
});
