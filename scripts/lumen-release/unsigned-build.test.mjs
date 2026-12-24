import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BUILT_FILES } from './own-mac.mjs';
import { JOBS, UNSIGNED } from './publish.mjs';
import { STANDALONE_FILES } from './standalone.mjs';

const read = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const split = (workflow) =>
  Object.fromEntries(
    workflow
      .split('\njobs:\n')[1]
      .split(/^ {2}(?=[\w-]+:$)/mu)
      .filter(Boolean)
      .map((job) => [job.slice(0, job.indexOf(':')), job.trimEnd()])
  );
const workflow = await read(UNSIGNED);
const mac = await read('.github/workflows/lumen-release.yaml');
const jobs = split(workflow);
const first = jobs['build-1'];
const second = jobs['build-2'];
const { test: tests, checks, attest } = jobs;

test('only a chosen commit on main is built, by hand', () => {
  const on = workflow.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.deepEqual(Object.keys(jobs), [
    'build-1',
    'build-2',
    'test',
    'checks',
    'attest',
  ]);
  const wanted =
    "github.repository == 'tutur3u/platform' && github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && github.sha == inputs.expected_sha";
  const needed = ['build-1', 'build-2', 'test', 'checks'];
  for (const [name, job] of Object.entries(jobs))
    assert.equal(
      job.match(/^ {4}if: (.+)$/mu)[1],
      [
        wanted,
        ...(name === 'attest'
          ? needed.map((from) => `needs.${from}.result == 'success'`)
          : []),
      ].join(' && ')
    );
  assert.equal(attest.match(/^ {4}needs: \[(.+)\]$/mu)[1], needed.join(', '));
  assert.equal(workflow.match(/^ {4}needs:/gmu).length, 1);
  assert.doesNotMatch(workflow, /continue-on-error/u);
  // Each job has a machine of its own at GitHub, and none of them is a Mac.
  assert.deepEqual(
    workflow.match(/runs-on: .+/gu),
    Array(5).fill('runs-on: ubuntu-latest')
  );
});

test('no job holds credentials, and only the last one may sign a statement', () => {
  assert.doesNotMatch(workflow, /secrets|vars\.|environment:/u);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/mu);
  assert.equal(workflow.match(/permissions:/gu).length, 3);
  assert.match(
    checks,
    /^ {4}permissions:\n {6}actions: read\n {6}contents: read\n {4}steps:$/mu
  );
  assert.match(
    attest,
    /^ {4}permissions:\n {6}id-token: write\n {6}attestations: write\n {4}steps:$/mu
  );
  assert.equal(workflow.match(/: write/gu).length, 2);
  // It takes no code of the repository and starts nothing that was built.
  assert.doesNotMatch(attest, /actions\/checkout|chmod|subprocess|os\.exec/u);
  assert.equal(attest.match(/^ {8}run:/gmu).length, 1);
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  assert.equal(
    workflow.split('persist-credentials: false').length,
    workflow.split('actions/checkout@').length
  );
  for (const block of workflow.matchAll(
    /^( +)(?:- )?run: (.*(?:\n(?:\1 .*|(?=\n)))*)/gmu
  ))
    assert.doesNotMatch(block[2], /\$\{\{/u);
});

test('both builds are the same steps, and nothing is stored after a program ran', () => {
  const [name, rest] = first.split(' (1 of 2)\n');
  assert.equal(
    second,
    `${name.replace('build-1:', 'build-2:')} (2 of 2)\n${rest}`
  );
  // Checks that read workflows do not follow anchors.
  assert.doesNotMatch(workflow, /^ *(?:- )?(?:[\w-]+: )?[&*]\w/mu);
  const steps = first.split('\n      - ').slice(1);
  const at = (text) => {
    const found = steps.flatMap((step, index) =>
      step.includes(text) ? [index] : []
    );
    assert.equal(found.length, 1, text);
    return found[0];
  };
  const order = [
    'linux-release.mjs" place ',
    'bun release/build.ts\n',
    'release/package-mac.mjs ',
    'name: lumen-unsigned-macos-${{ github.job }}\n',
    'name: lumen-unsigned-standalone-${{ github.job }}\n',
    'release/smoke.py ',
  ].map(at);
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b)
  );
  assert.equal(order.at(-1), steps.length - 1);
  // The pinned files are the ones of the release on Macs and of the tests.
  for (const [text, pattern] of [
    [mac, /[0-9a-f]{64} {2}electron\.zip/u],
    [mac, /electron\/releases\/download\/\S+/u],
    [tests, /[0-9a-f]{64} {2}bun\.zip/u],
  ])
    assert.ok(first.includes(text.match(pattern)[0]));
});

test('tests and checks are the ones of the release on Macs', () => {
  const other = split(mac);
  assert.equal(tests, other.test);
  assert.equal(checks, other.checks);
  const names = Object.values(jobs).flatMap((job) => {
    const name = job.match(/^ {4}name: (.+)$/mu)[1];
    const parts = job.match(/^ {8}part: \[(.+)\]$/mu)?.[1].split(', ');
    return (
      parts?.map((part) => name.replace('${{ matrix.part }}', part)) ?? name
    );
  });
  assert.deepEqual(names.toSorted(), JOBS[UNSIGNED].toSorted());
});

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const comparison = attest
  .split('\n        shell: python3 -I {0}\n        run: |\n')[1]
  .split(/\n(?! {10}|\n)/u)[0]
  .replaceAll(/^ {10}/gmu, '');
/** Writes an archive from a list of [name, type, mode, text or target]. */
const PACK = `
import io, json, sys, tarfile
with tarfile.open(sys.argv[1], 'w') as archive:
    for name, kind, mode, text in json.load(sys.stdin):
        part = tarfile.TarInfo(name)
        part.mode = mode
        part.type = {'file': tarfile.REGTYPE, 'folder': tarfile.DIRTYPE, 'link': tarfile.SYMTYPE, 'hard': tarfile.LNKTYPE}[kind]
        if kind in ('link', 'hard'):
            part.linkname = text
            archive.addfile(part)
        else:
            data = text.encode()
            part.size = len(data)
            archive.addfile(part, io.BytesIO(data))
`;
const python = (...args) =>
  spawnSync('python3', ['-I', '-c', ...args.slice(0, -1)], {
    encoding: 'utf8',
    ...args.at(-1),
  });
const PROGRAM = 'Lumen.app/Contents/Resources/app/lumen-darwin-arm64';
const parts = () => [
  ['Lumen.app', 'folder', 0o755, ''],
  [PROGRAM, 'file', 0o755, 'lumen-darwin-arm64'],
  ['Lumen.app/Current', 'link', 0o777, 'Contents'],
  ...Array.from({ length: 100 }, (_, at) => [
    `Lumen.app/${at}`,
    'file',
    0o644,
    `text ${at}`,
  ]),
];

/** Runs the comparison of the workflow on two builds, one or both of them changed. */
async function compare(t, { app, programs, extra, env, both } = {}) {
  const temp = await mkdtemp(join(tmpdir(), 'lumen-compare-'));
  t.after(() => rm(temp, { recursive: true }));
  const given = { RUNNER_TEMP: temp };
  for (const copy of ['1', '2']) {
    const changed = both || copy === '2';
    const folder = join(temp, `app-${copy}`);
    await mkdir(folder);
    const file = join(folder, 'Lumen-macos-unsigned.tar');
    const list = (changed && app?.(parts())) || parts();
    const made = python(PACK, file, { input: JSON.stringify(list) });
    assert.equal(made.status, 0, made.stderr);
    given[`SHA256_${copy}`] = sha256(await readFile(file));
    const files = Object.fromEntries(
      STANDALONE_FILES.map((name) => [name, name])
    );
    if (changed) Object.assign(files, programs);
    const text = STANDALONE_FILES.map(
      (name) => `${sha256(files[name])}  ${name}\n`
    ).join('');
    const place = join(temp, `programs-${copy}`);
    await mkdir(place);
    for (const [name, content] of Object.entries(files))
      await writeFile(join(place, name), content);
    await writeFile(join(place, 'SHA256SUMS'), text);
    given[`SUMS_${copy}`] = sha256(text);
  }
  for (const [name, content] of Object.entries(extra ?? {}))
    await writeFile(join(temp, name), content);
  const { status, stdout, stderr } = python(comparison, {
    env: { PATH: process.env.PATH, ...given, ...env },
  });
  const stored = (await readdir(temp)).includes('PROGRAMS.sha256')
    ? await readFile(join(temp, 'PROGRAMS.sha256'), 'utf8')
    : undefined;
  return { status, stored, said: `${stdout}${stderr}` };
}

test('two equal builds pass, also with their parts in another order', async (t) => {
  const wanted = BUILT_FILES.map((name) => `${sha256(name)}  ${name}\n`);
  for (const app of [undefined, (list) => list.toReversed()]) {
    const { status, stored, said } = await compare(t, { app });
    assert.equal(status, 0, said);
    assert.match(said, /^103 parts, 0 different$/mu);
    assert.equal(stored, wanted.join(''));
  }
});

test('any difference between the builds stops the run', async (t) => {
  const change = (at, field, value) => (list) =>
    list.with(at, list[at].with(field, value));
  const none = '0'.repeat(64);
  for (const [reason, changed] of [
    [/1 different\nLumen\.app\/2$/mu, { app: change(5, 3, 'text X') }],
    [/1 different/u, { app: change(5, 2, 0o755) }],
    [/1 different/u, { app: change(2, 3, 'Elsewhere') }],
    [/1 different/u, { app: (list) => list.slice(0, -1) }],
    [
      /1 different/u,
      { app: (list) => [...list, ['Lumen.app/more', 'file', 0o644, '']] },
    ],
    [/Not allowed in the app/u, { app: (list) => [...list, list[5]] }],
    [
      /Not allowed in the app/u,
      { app: (list) => [...list, ['Lumen.app/more', 'hard', 0o644, PROGRAM]] },
    ],
    // Equal builds are not enough: an app without its parts, or with another program.
    [
      /^3 parts, 0 different$/mu,
      { both: true, app: (list) => list.slice(0, 3) },
    ],
    [
      /The app holds another program/u,
      { both: true, app: change(1, 3, 'other') },
    ],
    [/The programs differ/u, { programs: { 'lumen-linux-x64': 'other' } }],
    [/Unexpected set of programs/u, { programs: { more: '' } }],
    [/Unexpected set/u, { extra: { 'programs-1/more': '' } }],
    [/differs from SHA256SUMS/u, { extra: { 'programs-1/VERSION': 'x' } }],
    [/Expected only the unsigned app/u, { extra: { 'app-1/more': '' } }],
    [/Archive 1 is not/u, { env: { SHA256_1: none } }],
    [/Archive 2 is not/u, { env: { SHA256_2: none } }],
    [/Programs 1 are not/u, { env: { SUMS_1: none } }],
    [/Programs 2 are not/u, { env: { SUMS_2: '' } }],
  ]) {
    const { status, stored, said } = await compare(t, changed);
    assert.notEqual(status, 0, String(reason));
    assert.match(said, reason);
    assert.equal(stored, undefined);
  }
});

test('the statement covers the app of the first build, and the list is stored last', () => {
  const steps = attest.split('\n      - ').slice(1);
  assert.deepEqual(
    steps.map((step) => /actions\/([\w-]+)@/u.exec(step)?.[1] ?? 'compare'),
    [
      ...Array(4).fill('download-artifact'),
      'compare',
      'attest-build-provenance',
      'upload-artifact',
    ]
  );
  for (const step of steps) assert.doesNotMatch(step, /\n {8}if:/u);
  assert.match(
    steps.at(-2),
    /subject-path: \$\{\{ runner\.temp \}\}\/app-1\/Lumen-macos-unsigned\.tar(?:\n {6}# .+)*$/u
  );
  assert.match(
    steps.at(-1),
    /path: \$\{\{ runner\.temp \}\}\/PROGRAMS\.sha256\n {10}if-no-files-found: error\n {10}archive: false\n/u
  );
  for (const copy of ['1', '2'])
    for (const [name, output] of [
      ['SHA256', 'sha256'],
      ['SUMS', 'sums'],
    ])
      assert.ok(
        attest.includes(
          `${name}_${copy}: \${{ needs.build-${copy}.outputs.${output} }}\n`
        )
      );
});
