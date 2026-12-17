/**
 * Every roadmap test file is listed once, under the runner it is written for.
 * The lists are written by hand in the package script, vitest.config.ts and
 * the suites that import other suites, so a file in none of them would be
 * skipped without a failure. This reads the lists; it does not check skips
 * inside a test file.
 */
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import vitestConfig from '../vitest.config.ts';

const root = new URL('../../../', import.meta.url);
const APP = 'apps/roadmap/';
const CORE = 'packages/roadmap-core/src/';
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
/** The build workflow runs the sealing tests, before it builds the Worker. */
const WORKFLOW_ONLY = `${APP}scripts/seal-artifact.test.mjs`;

/** The Node test runner's flags that leave every test in. */
const HARMLESS_FLAG = /^--test-(concurrency|timeout)=\d+$/;

const read = (path) => readFileSync(new URL(path, root), 'utf8');
const withoutComments = (source) =>
  source
    .replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, '')
    .replace(/(^|[ \t])(\/\/|#).*$/gm, '');

/** Every test file of a workspace, with its source, in any source folder. */
const testFiles = (workspace, base = root) =>
  readdirSync(new URL(workspace, base), { withFileTypes: true })
    .filter(({ name }) => !/^(node_modules|dist|\..*)$/.test(name))
    .flatMap((entry) =>
      entry.isDirectory()
        ? readdirSync(new URL(`${workspace}${entry.name}/`, base), {
            recursive: true,
          }).map((name) => `${entry.name}/${name}`)
        : [entry.name]
    )
    .filter((name) => TEST_FILE.test(name))
    .map((name) => [
      `${workspace}${name}`,
      readFileSync(new URL(`${workspace}${name}`, base), 'utf8'),
    ]);

/** The test files one test file imports, which run along with it. */
const importedTests = (path, source) =>
  [
    ...withoutComments(source).matchAll(
      /^[ \t]*import\s+(?:[^'";]+\sfrom\s+)?['"]([^'"]+)['"]/gm
    ),
  ]
    .map(([, name]) =>
      name.startsWith('.')
        ? posix.join(posix.dirname(path), name)
        : name.replace('@tuturuuu/roadmap-core/', CORE)
    )
    .filter((name) => TEST_FILE.test(name));

/** The files a `node --test` command names. */
const listedFiles = (command) => {
  const names = command
    .trim()
    .split(/\s+/)
    .slice(2)
    .filter((arg) => !HARMLESS_FLAG.test(arg));
  assert.ok(
    command.startsWith('node --test ') &&
      names.every((name) => /^[\w./][\w./-]*$/.test(name)),
    `"node --test" may take files, --test-concurrency and --test-timeout; another flag can skip tests: ${command}`
  );
  return names;
};

/** Problems with one set of lists; every array is empty when all is well. */
function audit({ files, script, vitest, workflow }) {
  const [node = '', ...rest] = script.split(/\s*&&\s*/);
  const names = listedFiles(node);
  assert.equal(
    rest.join(' && '),
    'vitest run',
    'the test script must be "node --test <files> && vitest run"'
  );
  const { include, environment: _, ...other } = vitest;
  assert.deepEqual(
    Object.keys(other),
    [],
    'vitest.config.ts may only set include and environment: options such as exclude can skip listed files. Teach this check about a new option before adding it'
  );

  const runs = [];
  const run = (path, runner, from = []) => {
    if (from.includes(path)) return;
    runs.push({ path, runner });
    for (const name of importedTests(path, files.get(path) ?? ''))
      if (name.startsWith(APP) || name.startsWith(CORE))
        run(name, runner, [...from, path]);
  };
  for (const name of names) run(`${APP}${name}`, 'node');
  for (const name of include) run(posix.join(APP, name), 'vitest');

  const commands = withoutComments(workflow).match(/node --test .*/g) ?? [];
  for (const command of commands)
    if (command.includes(WORKFLOW_ONLY))
      for (const name of listedFiles(command))
        if (name === WORKFLOW_ONLY) run(name, 'node');

  const paths = runs.map(({ path }) => path);
  const uses = (path, name) =>
    new RegExp(`^[ \\t]*import[^;]*from ['"]${name}['"]`, 'm').test(
      withoutComments(files.get(path) ?? '')
    );
  return {
    skipped: [...files.keys()].filter((path) => !paths.includes(path)),
    repeated: paths.filter((path, at) => paths.indexOf(path) !== at),
    missing: paths.filter((path) => !files.has(path)),
    wrongRunner: runs
      .filter(
        ({ path, runner }) =>
          files.has(path) && uses(path, 'vitest') !== (runner === 'vitest')
      )
      .map(({ path }) => path),
  };
}

const current = {
  files: new Map([...testFiles(APP), ...testFiles('packages/roadmap-core/')]),
  script: JSON.parse(read(`${APP}package.json`)).scripts.test,
  vitest: vitestConfig.test,
  workflow: read('.github/workflows/roadmap-cloudflare.yaml'),
};
const none = { skipped: [], repeated: [], missing: [], wrongRunner: [] };

test('every roadmap test file is listed once', () => {
  assert.deepEqual(audit(current), none);
});

test('broken variants: each way to lose or repeat a test is reported', () => {
  const replace = (source, from, to) => {
    assert.match(source, from, 'this variant needs its list entry: update it');
    return source.replace(from, to);
  };
  const edit = (path, change) => {
    const files = new Map(current.files);
    files.set(path, change(files.get(path) ?? ''));
    return audit({ ...current, files });
  };
  const script = (from, to) => ({
    ...current,
    script: replace(current.script, from, to),
  });

  const added = `${CORE}live/nested/example.test.tsx`;
  assert.deepEqual(edit(added, () => '').skipped, [added]);

  // Files in a new folder are found too, and installed packages are not.
  const folder = mkdtempSync(join(tmpdir(), 'roadmap-tests-'));
  for (const name of ['tests/a', 'src/deep/b', 'node_modules/pkg/c']) {
    mkdirSync(join(folder, name, '..'), { recursive: true });
    writeFileSync(join(folder, `${name}.spec.ts`), '');
  }
  assert.deepEqual(
    testFiles('', pathToFileURL(`${folder}/`))
      .map(([path]) => path)
      .sort(),
    ['src/deep/b.spec.ts', 'tests/a.spec.ts']
  );
  rmSync(folder, { recursive: true });

  const data = `${APP}src/roadmap-data.test.ts`;
  const core = `${CORE}masonry.test.ts`;
  const masonry =
    /^[ \t]*import ['"]@tuturuuu\/roadmap-core\/masonry\.test\.ts['"];?$/m;
  for (const commented of ['// $&', '/*\n$&\n*/'])
    assert.deepEqual(
      edit(data, (source) => replace(source, masonry, commented)).skipped,
      [core]
    );
  for (const twice of [
    'import "@tuturuuu/roadmap-core/masonry.test.ts";',
    "  import '@tuturuuu/roadmap-core/masonry.test.ts';",
  ])
    assert.deepEqual(
      edit(`${APP}src/status-page.test.ts`, (source) => `${source}\n${twice}`)
        .repeated,
      [core]
    );

  const page = 'src/status-page.test.ts';
  const worker = 'src/worker.test.ts';
  const vitest = { ...current.vitest };
  vitest.include = vitest.include.map((name) =>
    name === worker ? page : name
  );
  assert.deepEqual(
    audit({ ...script(/src\/status-page\.test\.ts/, worker), vitest })
      .wrongRunner,
    [`${APP}${worker}`, `${APP}${page}`]
  );
  assert.throws(
    () =>
      audit({ ...current, vitest: { ...current.vitest, exclude: [worker] } }),
    /exclude/
  );
  assert.throws(() => audit(script(/ && vitest run/, '')), /test script/);
  const filter = '--test --test-name-pattern=x';
  assert.throws(() => audit(script(/--test/, filter)), /another flag/);
  const workflow = replace(current.workflow, /--test(?= )/, filter);
  assert.throws(() => audit({ ...current, workflow }), /another flag/);
  assert.deepEqual(
    audit(script(/--test/, '--test --test-concurrency=2')),
    none
  );
  assert.deepEqual(
    audit(script(/src\/status-page\.test\.ts/, 'src/gone.test.ts')).missing,
    [`${APP}src/gone.test.ts`]
  );

  const seal = 'scripts/seal-artifact.test.mjs';
  assert.deepEqual(
    audit(script(/src\/status-page\.test\.ts/, `$& ${seal}`)).repeated,
    [WORKFLOW_ONLY]
  );
  for (const [from, to] of [
    [/^.*node --test.*$/gm, '# $&'],
    [/apps\/roadmap\/scripts\/seal-artifact\.test\.mjs/, '# $&'],
  ])
    assert.deepEqual(
      audit({ ...current, workflow: replace(current.workflow, from, to) })
        .skipped,
      [WORKFLOW_ONLY]
    );
});
