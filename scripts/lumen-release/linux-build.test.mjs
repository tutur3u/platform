import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { desktopTests } from './desktop-tests.mjs';
import { makeReceipt } from './own-build.mjs';
import { CHECKS, parseReceipt } from './receipt.mjs';
import { checkRuntimes, placeRuntimes, runtimeFile } from './runtimes.mjs';
import { MAC_PROGRAM, STANDALONE_FILES } from './standalone.mjs';
import { requestRelease } from './start.mjs';
import {
  ALLOWED_SKIPS,
  countTests,
  MAC_TESTS,
  testMac,
  testPart,
} from './suite.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const pins = JSON.parse(
  await readFile(new URL('runtimes.json', import.meta.url), 'utf8')
);
const commit = 'a'.repeat(40);
const other = 'c'.repeat(40);
const head = (sha) => `${sha}\trefs/heads/main\n`;

async function folder(t) {
  const directory = await mkdtemp(join(tmpdir(), 'lumen-linux-build-'));
  t.after(() => rm(directory, { recursive: true }));
  return directory;
}

/** One build's folder. Every file holds its own name unless told otherwise. */
async function programs(directory, changed = {}) {
  await mkdir(directory, { recursive: true });
  const files = {
    ...Object.fromEntries(STANDALONE_FILES.map((name) => [name, name])),
    VERSION: '0.6.2\n',
    ...changed,
  };
  const list = STANDALONE_FILES.map(
    (name) => `${sha256(files[name])}  ${name}\n`
  ).join('');
  for (const [name, text] of Object.entries(files))
    await writeFile(join(directory, name), text);
  await writeFile(join(directory, 'SHA256SUMS'), list);
  return sha256(list);
}

const receipt = (changed) =>
  JSON.stringify({
    commit,
    version: '0.6.2',
    sums: 'b'.repeat(64),
    passed: 3000,
    skipped: 5,
    checks: CHECKS,
    made: '2026-12-24T03:00:00.000Z',
    ...changed,
  });
const NOT_A_RECEIPT = [
  undefined,
  '',
  'null',
  '[]',
  'b'.repeat(64),
  JSON.stringify('b'.repeat(64)),
  '{}',
  receipt({ commit: commit.slice(1) }),
  receipt({ sums: '' }),
  receipt({ sums: 'B'.repeat(64) }),
  receipt({ sums: undefined }),
  receipt({ version: 'next' }),
  receipt({ passed: 0 }),
  receipt({ skipped: -1 }),
  receipt({ checks: CHECKS.slice(1) }),
  receipt({ made: 'today' }),
  receipt({ more: true }),
];

/**
 * Runs one command as the workflow does: as a process of its own. The programs
 * in `tools` stand in for the real ones; each is the body of a shell script.
 */
async function command(t, args, { env = {}, tools = {}, cwd } = {}) {
  const bin = await folder(t);
  for (const [name, body] of Object.entries(tools))
    await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const file = new URL('linux-release.mjs', import.meta.url).pathname;
  return spawnSync(process.execPath, [file, ...args], {
    cwd,
    encoding: 'utf8',
    env: { PATH: [bin, '/usr/bin', '/bin'].join(delimiter), ...env },
  });
}
const passes = (done) => assert.equal(done.status, 0, done.stderr);
function fails(done, reason) {
  assert.notEqual(done.status, 0);
  assert.match(done.stderr, reason);
}

test('only the receipt of our own build and tests is taken for one', () => {
  assert.equal(parseReceipt(receipt()).commit, commit);
  for (const text of NOT_A_RECEIPT)
    assert.throws(() => parseReceipt(text), /Pass the receipt/u, text);
});

test('a command that is unknown or incomplete fails', async (t) => {
  for (const args of [[], ['accepted'], ['constructor'], ['']])
    fails(await command(t, args), /Usage: linux-release\.mjs/u);
  for (const args of [
    ['accept'],
    ['accept', ''],
    ['check', 'x'],
    ['start', 'x'],
  ])
    fails(await command(t, args), /takes \d arguments/u);
});

test('a run starts only for the head of main with its receipt', async (t) => {
  const good = {
    LUMEN_EXPECTED_SHA: commit,
    GITHUB_SHA: commit,
    LUMEN_RECEIPT: receipt(),
  };
  const start = (env, main = head(commit)) =>
    command(t, ['start'], {
      env: { ...good, ...env },
      tools: { git: `printf '%s' '${main}'` },
    });
  passes(await start({}));
  for (const main of [head(other), `${commit}\trefs/heads/other\n`, ''])
    fails(await start({}, main), /not the head of main/u);
  fails(await start({ GITHUB_SHA: other }), /The run has another commit/u);
  for (const sha of ['', 'main', commit.slice(0, 7), `${commit}\n`])
    fails(await start({ LUMEN_EXPECTED_SHA: sha }), /Pass the full SHA/u);
  for (const text of ['', 'b'.repeat(64), receipt({ checks: [] })])
    fails(await start({ LUMEN_RECEIPT: text }), /Pass the receipt/u);
  fails(
    await start({ LUMEN_RECEIPT: receipt({ commit: other }) }),
    /The receipt is for another commit/u
  );
});

test('a release is requested with a receipt for the head of main, or not at all', async (t) => {
  const file = join(await folder(t), 'receipt.json');
  const calls = [];
  const run = (...call) => calls.push(call);
  await assert.rejects(requestRelease(file, head(commit), run), /ENOENT/u);
  await writeFile(file, 'b'.repeat(64));
  await assert.rejects(
    requestRelease(file, head(commit), run),
    /Pass the receipt/u
  );
  await writeFile(file, `${receipt()}\n`);
  await assert.rejects(
    requestRelease(file, head(other), run),
    /not the head of main/u
  );
  assert.deepEqual(calls, []);
  await requestRelease(file, head(commit), run);
  assert.equal(calls.length, 1);
  const [[tool, args]] = calls;
  assert.equal(
    [tool, ...args].join(' '),
    `gh workflow run lumen-linux-release.yaml --ref main --repo tutur3u/platform -f expected_sha=${commit} -f receipt=${receipt()}`
  );
});

test('the programs of the receipt are reported and accepted', async (t) => {
  const directory = join(await folder(t), 'programs');
  const output = join(await folder(t), 'output');
  const sums = await programs(directory);
  const env = { LUMEN_RECEIPT: receipt({ sums }), GITHUB_OUTPUT: output };
  passes(await command(t, ['report', directory], { env }));
  assert.equal(await readFile(output, 'utf8'), `sums=${sums}\nversion=0.6.2\n`);
  const good = { ...env, LUMEN_STANDALONE_SUMS: sums, LUMEN_VERSION: '0.6.2' };
  passes(await command(t, ['accept', directory], { env: good }));
  for (const change of [
    { LUMEN_STANDALONE_SUMS: '' },
    { LUMEN_STANDALONE_SUMS: 'b'.repeat(64) },
    { LUMEN_VERSION: '' },
    { LUMEN_VERSION: '0.6.1' },
  ])
    fails(
      await command(t, ['accept', directory], { env: { ...good, ...change } }),
      /differ from the build job/u
    );
});

test('no program or installer may differ from the receipt', async (t) => {
  const sums = await programs(join(await folder(t), 'own'));
  const run = (name, directory, text) =>
    command(t, [name, directory], {
      env: {
        LUMEN_RECEIPT: text ?? receipt({ sums }),
        GITHUB_OUTPUT: '/dev/null',
      },
    });
  for (const file of STANDALONE_FILES) {
    const directory = join(await folder(t), 'programs');
    await programs(directory, { [file]: '0.6.3\n' });
    for (const name of ['report', 'accept'])
      fails(await run(name, directory), /differ from the receipt/u);
    await writeFile(join(directory, file), 'changed');
    fails(await run('accept', directory), /differ from SHA256SUMS/u);
  }
  const directory = join(await folder(t), 'programs');
  await programs(directory);
  for (const text of ['', sums, receipt({ sums, version: '0.6.3' })])
    fails(await run('accept', directory, text), /receipt/u);
  await writeFile(join(directory, 'extra.dylib'), 'extra');
  fails(await run('accept', directory), /Unexpected set of programs/u);
  await rm(join(directory, 'extra.dylib'));
  await rm(join(directory, 'install.sh'));
  fails(await run('accept', directory), /Unexpected set of programs/u);
  await writeFile(join(directory, '../install.sh'), 'install.sh');
  await symlink('../install.sh', join(directory, 'install.sh'));
  fails(await run('accept', directory), /not a regular file/u);
});

/** A cache with small stand-ins, and the pins that belong to them. */
async function cache(t) {
  const directory = await folder(t);
  const files = {};
  for (const name of Object.keys(pins.files)) {
    await writeFile(join(directory, runtimeFile(name)), name);
    files[name] = { program: sha256(name) };
  }
  await mkdir(join(directory, 'bun-types@1.4.5@@@1'));
  return { directory, own: { ...pins, files } };
}

test('only the pinned Bun runtimes may be in the cache, and none beside the app', async (t) => {
  const { directory, own } = await cache(t);
  const app = await folder(t);
  await checkRuntimes(directory, app, own);
  fails(
    await command(t, ['check', directory, app]),
    /Another bun-darwin-aarch64/u
  );
  const mac = join(directory, runtimeFile('bun-darwin-aarch64'));
  await writeFile(mac, 'changed');
  await assert.rejects(checkRuntimes(directory, app, own), /Another bun-darw/u);
  await rm(mac);
  await assert.rejects(checkRuntimes(directory, app, own), /Unexpected set/u);
  await writeFile(mac, 'bun-darwin-aarch64');
  const extra = 'bun-darwin-aarch64-v1.4.5';
  await writeFile(join(directory, extra), 'x');
  await assert.rejects(checkRuntimes(directory, app, own), /Unexpected set/u);
  await rm(join(directory, extra));
  await writeFile(join(app, runtimeFile('bun-linux-aarch64')), 'x');
  await assert.rejects(checkRuntimes(directory, app, own), /beside the app/u);
});

test('a fetched runtime with another digest is never unpacked', async (t) => {
  const directory = await folder(t);
  const commands = [];
  const run = (name, args) => {
    commands.push(name);
    if (name === 'curl') writeFileSync(args[args.indexOf('-o') + 1], 'other');
  };
  await assert.rejects(
    placeRuntimes(join(directory, 'cache'), join(directory, 'temp'), run),
    /Another bun-darwin-aarch64\.zip/u
  );
  assert.deepEqual(commands, ['curl']);
});

/** The end of Bun's report, after the tests that it named one by one. */
function report(skipped, { passed = 5, count = skipped.length } = {}) {
  const lines = skipped.map((name) => `(skip) ${name}`);
  return [
    '(pass) one [0.10ms]',
    ...lines,
    '',
    `${count} tests skipped:`,
    ...lines,
    '',
    ` ${passed} pass`,
    ` ${count} skip`,
    ' 0 fail',
    `Ran ${passed + count} tests across 2 files. [1.00s]\n`,
  ].join('\n');
}

test('a test may be left out only when it is listed, and as often as it is listed', () => {
  const allowed = ['b > (unnamed)', 'a', 'b > (unnamed)'];
  assert.deepEqual(countTests(report(['a']), allowed).skipped, ['a']);
  assert.equal(countTests(report(allowed), allowed).passed, 5);
  for (const names of [['c'], ['a', 'a'], [...allowed, 'b > (unnamed)']])
    assert.throws(
      () => countTests(report(names), allowed),
      /Left out without being listed/u
    );
  assert.throws(
    () => countTests(report(['a'], { count: 2 }), allowed),
    /did not name every test/u
  );
  for (const text of ['', report([], { passed: 0 }), ' 5 pass\n'])
    assert.throws(() => countTests(text, allowed), /reported no tests/u);
});

test('a part fails with its tests and says how many were left out', async (t) => {
  const summary = join(await folder(t), 'summary');
  const [system, [known]] =
    process.platform === 'darwin'
      ? ['a Mac', ALLOWED_SKIPS.mac]
      : ['Linux', ALLOWED_SKIPS.linux];
  const part = (text, { number = '2', code = 0 } = {}) =>
    command(t, ['test', number], {
      env: { GITHUB_STEP_SUMMARY: summary, TEXT: text },
      tools: { bun: `echo "$@"; printf '%s' "$TEXT" >&2; exit ${code}` },
    });
  const done = await part(report([known]));
  passes(done);
  assert.match(done.stdout, /^test --shard=2\/4 --timeout 60000 \.\/test$/mu);
  assert.ok(
    done.stdout.includes(`Part 2 of 4: 5 passed, 1 left out on ${system}`)
  );
  assert.ok((await readFile(summary, 'utf8')).includes(`- ${known}\n`));
  fails(await part(report([known]), { code: 1 }), /Tests failed/u);
  fails(await part(report(['a new one'])), /without being listed: a new one/u);
  for (const number of ['0', '5', '2/4'])
    fails(await part(report([]), { number }), /Pass the part/u);
});

test('a Mac may leave out only its own list, which is shorter', async (t) => {
  const bin = await folder(t);
  await writeFile(join(bin, 'bun'), '#!/bin/sh\nprintf %s "$TEXT"\n', {
    mode: 0o755,
  });
  const only = ALLOWED_SKIPS.linux.find(
    (name) => !ALLOWED_SKIPS.mac.includes(name)
  );
  const env = { PATH: bin, TEXT: report([only]) };
  await testPart('1', env, 'linux');
  await assert.rejects(testPart('1', env, 'darwin'), /without being listed/u);
});

test('the tests that need a Mac run only there, and exactly the listed ones are left out', async (t) => {
  const bin = await folder(t);
  const [asked, summary] = [join(bin, 'asked'), join(bin, 'summary')];
  await writeFile(
    join(bin, 'bun'),
    '#!/bin/sh\necho "$@" > "$ASKED"\nprintf %s "$TEXT"\nexit "$CODE"\n',
    { mode: 0o755 }
  );
  const run = (skipped, { code = 0, platform = 'darwin' } = {}) =>
    testMac(
      {
        PATH: bin,
        ASKED: asked,
        CODE: String(code),
        TEXT: report(skipped),
        GITHUB_STEP_SUMMARY: summary,
      },
      platform
    );
  await assert.rejects(run([], { platform: 'linux' }), /need a Mac/u);
  assert.ok(!existsSync(asked));
  const { linuxLeavesOut, onBothSystems, leftOut } = MAC_TESTS;
  await run(leftOut);
  const files = [...linuxLeavesOut, ...onBothSystems].map((n) => `./test/${n}`);
  assert.equal(
    await readFile(asked, 'utf8'),
    `test --timeout 60000 ${files.join(' ')}\n`
  );
  assert.equal(
    await readFile(summary, 'utf8'),
    `Tests that need a Mac: 5 passed, 1 left out on a Mac\n\n- ${leftOut[0]}\n\n`
  );
  await assert.rejects(run([]), /Not exactly the listed tests/u);
  await assert.rejects(run(['a new one']), /without being listed: a new one/u);
  await assert.rejects(run(leftOut, { code: 1 }), /Tests failed/u);
});

test('what Linux leaves out runs on our own Mac, apart from tests that need more than the source', () => {
  const both = ALLOWED_SKIPS.mac.filter((name) =>
    ALLOWED_SKIPS.linux.includes(name)
  );
  assert.deepEqual(both, ALLOWED_SKIPS.mac);
  assert.equal(both.length, 5);
});

test('every desktop test runs by itself, on Linux without those that start the Mac program', async (t) => {
  const app = await folder(t);
  await mkdir(join(app, 'desktop'));
  const names = [...MAC_TESTS.desktop, 'a.test.cjs', 'z.test.cjs'];
  for (const name of [...names, 'main.cjs', 'latest.cjs', 'a.test.cjs.map'])
    await writeFile(join(app, 'desktop', name), '');
  const paths = (list) =>
    list.toSorted().map((name) => join(app, 'desktop', name));
  assert.deepEqual(await desktopTests(app, 'darwin'), paths(names));
  assert.deepEqual(
    await desktopTests(app, 'linux'),
    paths(['a.test.cjs', 'z.test.cjs'])
  );
});

test('a desktop test that fails or is left out stops the release, and so does a file without tests', async (t) => {
  const good = "test('one', () => {});";
  const inside = (options, text = '') =>
    `test('outer', async (t) => { await t.test('inner', ${options}() => {${text}}); });`;
  // Not `test.cjs`, which Linux leaves out.
  const cases = [
    [{ 'a.test.cjs': good, 'b.test.cjs': `${good} ${inside('')}` }],
    [
      { 'a.test.cjs': good, 'b.test.cjs': '' },
      /no test passed in b\.test\.cjs/u,
    ],
    [
      {
        'b.test.cjs': `${good} test('two', () => { throw new Error('no'); });`,
      },
      /failed: two/u,
    ],
    [
      { 'b.test.cjs': `${good} ${inside('', 'throw new Error();')}` },
      /failed: inner/u,
    ],
    [{ 'b.test.cjs': `${good} test.skip('two', () => {});` }, /left out: two/u],
    [{ 'b.test.cjs': `${good} test.todo('two', () => {});` }, /left out: two/u],
    [{ 'b.test.cjs': inside('{ skip: true }, ') }, /left out: inner/u],
    [
      { 'b.test.cjs': `${good} test('two', (t) => t.skip('later'));` },
      /left out: two/u,
    ],
    [
      { 'b.test.cjs': "test.describe('none', () => {});" },
      /no test passed in b\.test\.cjs/u,
    ],
    [{ 'b.test.cjs': `${good} process.exitCode = 3;` }, /failed: /u],
    [{ 'main.cjs': '' }, /There are no desktop tests/u],
  ];
  for (const [files, reason] of cases) {
    const app = await folder(t);
    await mkdir(join(app, 'desktop'));
    for (const [name, text] of Object.entries(files))
      await writeFile(
        join(app, 'desktop', name),
        `const { test } = require('node:test');\n${text}\n`
      );
    const done = await command(t, ['desktop'], { cwd: app });
    if (reason) fails(done, reason);
    else passes(done);
    const all = /^Desktop tests: 4 passed, 0 left out on /mu.test(done.stdout);
    assert.equal(all, reason === undefined);
  }
});

/** A checkout and stand-ins for everything that the build on our own Mac starts. */
async function ownMac(t, { change = {}, dirty = '' } = {}) {
  const root = await folder(t);
  const app = join(root, 'apps/lumen/app');
  await mkdir(join(app, 'desktop'), { recursive: true });
  await writeFile(join(app, 'package.json'), '{"version":"0.6.2"}');
  const done = [];
  const options = {
    root,
    system: 'darwin arm64',
    place: async (cache) => {
      await mkdir(cache);
      await writeFile(join(cache, runtimeFile('bun-darwin-aarch64')), 'bun');
    },
    check: async () => done.push('check'),
    suite: async (_bun, args, { allowed }) => {
      assert.deepEqual(allowed, ALLOWED_SKIPS.mac);
      done.push(args.join(' '));
      return { passed: 3000, skipped: ['a'] };
    },
    run: (tool, args, { env } = {}) => {
      if (tool === 'git')
        return args.includes('rev-parse')
          ? `${done.includes('moved') ? other : commit}\n`
          : done.includes('changed')
            ? ' M package.json\n'
            : dirty;
      const own = tool.endsWith('/bin/bun') ? 'bun' : tool;
      const line = [own === process.execPath ? 'node' : own, ...args]
        .join(' ')
        .replaceAll(app, '.');
      done.push(line);
      assert.equal(env.PATH.split(delimiter)[1], dirname(process.execPath));
      if (line === 'bun release/build.ts')
        done.sums = programs(join(app, 'dist/v0.6.2'));
      if (line === DESKTOP)
        assert.equal(
          readFileSync(join(app, 'desktop', MAC_PROGRAM), 'utf8'),
          MAC_PROGRAM
        );
      change[line]?.({ app, done });
    },
    ...change.options,
  };
  // The stand-in for the build writes its files before anything reads them.
  const { check } = options;
  options.check = async (...args) => {
    await done.sums;
    return check(...args);
  };
  const file = join(root, 'receipt.json');
  return { app, done, file, make: () => makeReceipt(file, options) };
}
const DESKTOP = `node ${join(import.meta.dirname, 'linux-release.mjs')} desktop`;

test('our own Mac writes a receipt after every step has passed', async (t) => {
  const { done, file, make } = await ownMac(t);
  await make();
  assert.deepEqual(
    [...done],
    [
      'bun install --frozen-lockfile --ignore-scripts',
      'bun run typecheck',
      'test --timeout 60000 ./test',
      'bun release/build.ts',
      'check',
      `/usr/bin/python3 -I release/smoke.py ./dist/v0.6.2/${MAC_PROGRAM} 0.6.2`,
      DESKTOP,
    ]
  );
  const { made, ...written } = parseReceipt(await readFile(file, 'utf8'));
  assert.ok(Date.now() - Date.parse(made) < 60000);
  assert.deepEqual(written, {
    commit,
    version: '0.6.2',
    sums: await done.sums,
    passed: 3000,
    skipped: 1,
    checks: CHECKS,
  });
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  await assert.rejects(make(), /EEXIST/u);
});

test('without all of it there is no receipt', async (t) => {
  const stop = () => {
    throw new Error('stopped');
  };
  const steps = [
    'bun install --frozen-lockfile --ignore-scripts',
    'bun run typecheck',
    'bun release/build.ts',
    `/usr/bin/python3 -I release/smoke.py ./dist/v0.6.2/${MAC_PROGRAM} 0.6.2`,
    DESKTOP,
  ];
  const cases = [
    ...steps.map((step) => [{ change: { [step]: stop } }, /stopped/u]),
    ...['place', 'check', 'suite'].map((name) => [
      { change: { options: { [name]: async () => stop() } } },
      /stopped/u,
    ]),
    [{ change: { options: { system: 'linux x64' } } }, /Apple silicon/u],
    [{ dirty: '!! apps/lumen/app/.env\n' }, /fresh checkout/u],
    ...['moved', 'changed'].map((what) => [
      { change: { [DESKTOP]: ({ done }) => done.push(what) } },
      /The checkout changed/u,
    ]),
    [
      {
        change: {
          [DESKTOP]: ({ app }) =>
            writeFileSync(join(app, 'dist/v0.6.2', MAC_PROGRAM), 'x'),
        },
      },
      /differ from SHA256SUMS/u,
    ],
  ];
  for (const [options, reason] of cases) {
    const { file, make } = await ownMac(t, options);
    await assert.rejects(make(), reason);
    assert.equal(existsSync(file), false);
  }
});
