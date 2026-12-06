import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { operatorConfigPath } from '../src/cli/bench-paths';
import { runResearch, type CliIo } from '../src/cli/commands';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  );
});

const config = JSON.stringify({
  boundary: 'our-machines',
  endpoints: [
    {
      host: { id: 'lab-gpu-1', displayName: 'Lab GPU', kind: 'our-gpu-node' },
      baseUrl: 'https://gpu.example/v1',
      headersFromEnv: { authorization: 'RESEARCH_LAB_TOKEN' },
      models: [{ id: 'qwen3-32b', openness: 'open' }],
    },
  ],
});

async function privateCwd(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'research-bench-'));
  directories.push(dir);
  return dir;
}

async function layout() {
  const root = await mkdtemp(join(tmpdir(), 'research-bench-paths-'));
  directories.push(root);
  const data = join(root, 'data');
  const out = join(root, 'out');
  const operator = join(root, 'operator');
  await mkdir(join(data, 'truth'), { recursive: true });
  await mkdir(out);
  await mkdir(operator);
  return { root, data, out, operator };
}

async function bench(args: string[], cwd: string) {
  const err: string[] = [];
  const io: CliIo = {
    cwd,
    stdout: () => undefined,
    stderr: (text) => err.push(text),
    env: { RESEARCH_LAB_TOKEN: 'lab' },
    now: () => 1_000,
  };
  const code = await runResearch(
    ['bench', 'run', '--split', 'dev', ...args],
    io
  );
  return { code, err: err.join('') };
}

test('bench run refuses a --config file inside the dataset or output directory', async () => {
  const { root, data, out, operator } = await layout();
  const cwd = await privateCwd();
  const outside = join(operator, 'models.json');
  await writeFile(outside, config);
  const planted = [
    join(data, 'models.json'),
    join(data, 'truth', 'models.json'),
    join(out, 'models.json'),
  ];
  for (const path of planted) await writeFile(path, config);
  const linkedIn = join(operator, 'linked-in.json');
  await symlink(join(data, 'models.json'), linkedIn);
  const linkedOut = join(data, 'linked-out.json');
  await symlink(outside, linkedOut);
  for (const path of [...planted, linkedIn, linkedOut]) {
    const run = await bench(
      ['--data', data, '--out', out, '--config', path],
      cwd
    );
    expect(run.code, path).toBe(1);
    expect(run.err, path).toMatch(/--config must be an operator file outside/);
    expect(run.err, path).not.toMatch(/Invalid manifest|ENOENT/);
  }
  const relative = await bench(
    ['--data', 'data', '--config', 'data/models.json'],
    root
  );
  expect(relative.code).toBe(1);
  expect(relative.err).toMatch(/--config must be an operator file outside/);
  const defaultOut = await bench(
    ['--data', data, '--config', join('research-out', 'models.json')],
    root
  );
  expect(defaultOut.code).toBe(1);
});

test('a --config file is refused when --data or --out is given through a symlink', async () => {
  const { root, data, out, operator } = await layout();
  await writeFile(join(data, 'models.json'), config);
  await writeFile(join(out, 'models.json'), config);
  const dataLink = join(operator, 'data-link');
  const outLink = join(operator, 'out-link');
  await symlink(data, dataLink);
  await symlink(out, outLink);
  const cases = [
    ['--data', dataLink, '--config', join(data, 'models.json')],
    ['--data', data, '--out', outLink, '--config', join(out, 'models.json')],
  ];
  for (const args of cases) {
    const run = await bench(args, root);
    expect(run.code, args.join(' ')).toBe(1);
    expect(run.err, args.join(' ')).toMatch(
      /--config must be an operator file outside/
    );
  }
});

test('an operator --config outside both directories is read through its real path', async () => {
  const { data, out, operator } = await layout();
  const cwd = await privateCwd();
  const outside = join(operator, 'models.json');
  await writeFile(outside, config);
  const linked = join(operator, 'current.json');
  await symlink(outside, linked);
  const notYet = join(out, 'later');
  expect(await operatorConfigPath(linked, { data, out: notYet })).toBe(
    await realpath(outside)
  );
  const run = await bench(
    ['--data', data, '--out', notYet, '--config', outside],
    cwd
  );
  expect(run.err).not.toMatch(/--config must be an operator file/);
});

async function ingest(args: string[], cwd: string) {
  const err: string[] = [];
  const requests: string[] = [];
  const io: CliIo = {
    cwd,
    stdout: () => undefined,
    stderr: (text) => err.push(text),
    env: { RESEARCH_LAB_TOKEN: 'lab' },
    now: () => 1_000,
    request: async (url: string) => {
      requests.push(url);
      return Response.json({});
    },
  };
  const code = await runResearch(['ingest', ...args], io);
  return { code, err: err.join(''), requests };
}

const recognitionConfig = JSON.stringify({
  boundary: 'our-machines',
  endpoints: [
    {
      host: { id: 'lab-gpu-1', displayName: 'Lab GPU', kind: 'our-gpu-node' },
      baseUrl: 'http://127.0.0.1:8100/v1',
      headersFromEnv: { authorization: 'RESEARCH_LAB_TOKEN' },
      models: [{ id: 'ocr-model', purpose: 'ocr' }],
    },
  ],
  ocr: { modelId: 'ocr-model', hostId: 'lab-gpu-1' },
});

test('ingest refuses a --models file inside the ingested path or output directory', async () => {
  const { root, data, out, operator } = await layout();
  const cwd = await privateCwd();
  const outside = join(operator, 'models.json');
  await writeFile(outside, recognitionConfig);
  const planted = [
    join(data, 'models.json'),
    join(data, 'truth', 'models.json'),
    join(out, 'models.json'),
  ];
  for (const path of planted) await writeFile(path, recognitionConfig);
  const linkedIn = join(operator, 'linked-in.json');
  await symlink(join(data, 'models.json'), linkedIn);
  for (const path of [...planted, linkedIn]) {
    const run = await ingest([data, '--out', out, '--models', path], cwd);
    expect(run.code, path).toBe(1);
    expect(run.err, path).toMatch(/--models must be an operator file outside/);
    expect(run.requests, path).toEqual([]);
  }
  const relative = await ingest(
    ['data', '--out', 'out', '--models', 'data/models.json'],
    root
  );
  expect(relative.code).toBe(1);
  expect(relative.err).toMatch(/--models must be an operator file outside/);
  const accepted = await ingest(
    [data, '--out', join(root, 'later'), '--models', outside],
    cwd
  );
  // The path check passes; the run then stops at the profile binding, which
  // ingest-models-binding.test.ts covers, before any request.
  expect(accepted.err).not.toMatch(/--models must be an operator file/);
  expect(accepted.err).toMatch(/--models needs --config/);
  expect(accepted.requests).toEqual([]);
});

test('a --models file beside a single ingested file is refused', async () => {
  const { root, data, out, operator } = await layout();
  const cwd = await privateCwd();
  const input = join(data, 'scan.txt');
  await writeFile(input, 'North owns South.');
  const beside = join(data, 'models.json');
  await writeFile(beside, recognitionConfig);
  const besideRun = await ingest(
    [input, '--out', out, '--models', beside],
    cwd
  );
  expect(besideRun.code).toBe(1);
  expect(besideRun.err).toMatch(/--models must be an operator file outside/);
  expect(besideRun.requests).toEqual([]);

  // A single input given through a link is contained by its real directory too.
  await mkdir(join(root, 'links'));
  const link = join(root, 'links', 'scan.txt');
  await symlink(input, link);
  const linked = await ingest(
    [link, '--out', join(root, 'linked-out'), '--models', beside],
    cwd
  );
  expect(linked.code).toBe(1);
  expect(linked.err).toMatch(/--models must be an operator file outside/);

  const outside = join(operator, 'models.json');
  await writeFile(outside, recognitionConfig);
  const accepted = await ingest(
    [input, '--out', join(root, 'later'), '--models', outside],
    cwd
  );
  // The path check passes; the run then stops at the profile binding, which
  // ingest-models-binding.test.ts covers, before any request.
  expect(accepted.err).not.toMatch(/--models must be an operator file/);
  expect(accepted.err).toMatch(/--models needs --config/);
  expect(accepted.requests).toEqual([]);
});
