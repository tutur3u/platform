import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { signingInputs } from '../desktop-nightly-release/signing-inputs.mjs';
import { approvalOf, CHANNELS, missingIn } from './approve.mjs';
import { APPROVED } from './approved.mjs';
import { toolsCheck } from './tools.mjs';

const SIGNING = CHANNELS.nightly.signing;
const OFFERING = CHANNELS.nightly.offering;
const STANDING = 'scripts/desktop-nightly-release/standing.json';
const { also } = CHANNELS.nightly;
const PACKAGING = 'apps/desktop/app/packaging';
const commit = 'a'.repeat(40);

/** A small repository in which every way to use a file comes up once. */
const made = {
  [SIGNING]: `jobs:
  build:
    steps:
      - run: |
          node --test \\
            tools/scripts/a/one.test.mjs \\
            tools/scripts/b/two.test.mjs
  sign:
    steps:
      - with:
          sparse-checkout: |
            ${PACKAGING}
      - run: bash scripts/a/three.sh
      - run: node scripts/a/one.mjs
`,
  'scripts/a/one.mjs': "import { two } from '../b/two.mjs';",
  'scripts/a/one.test.mjs': "import './one.mjs';",
  'scripts/b/two.test.mjs': '',
  'scripts/a/key.agepub': 'age1',
  'scripts/a/three.sh': 'python3 "$here/four.py"',
  'scripts/a/four.py': 'pass',
  'scripts/b/two.mjs':
    "await import('../a/one.mjs'); new URL('./list.json', import.meta.url)",
  'scripts/b/list.json': '{}',
  ...Object.fromEntries(also.map((path) => [path, '{}'])),
  [`${PACKAGING}/entitlements.plist`]: '<plist/>',
  [OFFERING]: `jobs:
  check:
    uses: ./.github/workflows/check.yaml
  publish:
    steps:
      - run: node scripts/c/offer.mjs
`,
  '.github/workflows/check.yaml': 'run: node scripts/c/check.mjs',
  'scripts/c/offer.mjs': "import './send.mjs';",
  'scripts/c/send.mjs': '',
  'scripts/c/check.mjs': "join(import.meta.dirname, 'hands.swift')",
  'scripts/c/hands.swift': '',
};
const unused = {
  'scripts/d/other.mjs': '',
  'scripts/a/new.test.mjs': '',
  'scripts/c/check.test.mjs': '',
  'README.md': 'scripts/d/other.mjs',
};
const inTree = (files) => [(path) => files[path], Object.keys(files)];
const approvedFor = (files) => approvalOf('nightly', ...inTree(files));

/** All that is checked out now, where these two workflows take files from. */
function treeHere() {
  const root = new URL('../../', import.meta.url);
  const folders = ['.github', 'scripts', 'apps/desktop/app/packaging'];
  const all = [...folders, 'apps/desktop/app/src/main/engine'].flatMap(
    (folder) =>
      readdirSync(new URL(`${folder}/`, root), {
        recursive: true,
        withFileTypes: true,
      })
        .filter((entry) => entry.isFile())
        .map(({ parentPath, name }) =>
          relative(fileURLToPath(root), join(parentPath, name))
        )
  );
  all.push('.gitattributes');
  return { all, read: (path) => readFileSync(new URL(path, root), 'utf8') };
}

test('the lists have all that signs, and all that checks and offers', () => {
  const approved = approvedFor({ ...made, ...unused });
  const isOffering = (path) =>
    /^scripts\/c\/|check\.yaml$|promotion\.yaml$/u.test(path);
  const all = Object.keys(made).sort();
  assert.deepEqual(
    Object.keys(approved.files).sort(),
    all.filter((path) => !isOffering(path))
  );
  assert.deepEqual(
    Object.keys(approved.offering).sort(),
    all.filter(isOffering)
  );
});

test('a commit passes only if every listed file is as it was read', async () => {
  const approved = approvedFor(made);
  const check = (part, files = made, list = approved) =>
    toolsCheck(list, { part, readAt: async (_, path) => files[path] })({
      tools: commit,
    });
  for (const part of ['files', 'offering']) {
    await check(part);
    for (const path of Object.keys(approved[part]))
      await assert.rejects(
        check(part, { ...made, [path]: 'else' }),
        /other-tools/u,
        path
      );
    for (const none of [null, {}, { [part]: {} }])
      await assert.rejects(check(part, made, none), /not-approved/u);
  }
  // One list says nothing about the other.
  await assert.rejects(
    check('offering', made, { files: approved.files }),
    /not-approved/u
  );
});

test('a yes is remembered for its commit alone, and a no never', async () => {
  const approved = approvedFor(made);
  let asked = 0;
  let files = { ...made, [STANDING]: 'else' };
  const check = toolsCheck(approved, {
    readAt: async (_, path) => {
      asked++;
      return files[path];
    },
  });
  await assert.rejects(check({ tools: commit }), /other-tools/u);
  await assert.rejects(check({ tools: commit }), /other-tools/u);
  files = made;
  await check({ tools: commit });
  const before = asked;
  await check({ tools: commit });
  assert.equal(asked, before);
  files = { ...made, [STANDING]: 'else' };
  await assert.rejects(check({ tools: 'b'.repeat(40) }), /other-tools/u);
});

test('a file that is used and not on the list is named', () => {
  const approved = approvedFor(made);
  const missing = (files) => missingIn(approved, 'nightly', ...inTree(files));
  assert.deepEqual(missing(made), []);
  for (const [user, text] of [
    ['scripts/b/two.mjs', "import '../d/other.mjs';"],
    ['scripts/c/send.mjs', "import '../d/other.mjs';"],
    ['.github/workflows/check.yaml', 'run: node scripts/d/other.mjs'],
  ])
    assert.deepEqual(
      missing({ ...made, ...unused, [user]: text }),
      ['scripts/d/other.mjs'],
      user
    );
  const more = `${PACKAGING}/more.plist`;
  assert.deepEqual(missing({ ...made, [more]: '' }), [more]);
  // A workflow that names a file which is not there is no list at all.
  const lost = { ...made, [OFFERING]: 'run: node scripts/c/gone.mjs' };
  assert.throws(() => approvedFor(lost), /missing scripts\/c\/gone/u);
});

test('no workflow on a list runs a file that it does not name', () => {
  for (const run of [
    'node --test tools/scripts/a/*.test.mjs',
    'node --test tools/scripts/a/',
    'node --test tools/scripts/a',
    'node --test',
    'node --no-warnings --test tools/scripts/a',
    'node --test \\\n  scripts/a/one.test.mjs \\\n  scripts/a/*.test.mjs',
    'for one in scripts/a/*.mjs; do node "$one"; done',
  ])
    for (const path of [SIGNING, OFFERING, '.github/workflows/check.yaml'])
      assert.throws(
        () => approvedFor({ ...made, [path]: `${made[path]}\n# x\n${run}\n` }),
        /names no (?:single file|test)/u,
        `${path}: ${run}`
      );
});

test('this commit uses no file that the lists leave out', () => {
  const { read, all } = treeHere();
  const now = approvalOf('nightly', read, all);
  const signed = signingInputs(read(SIGNING), read, (folder) =>
    all
      .filter((path) => path.startsWith(`${folder}/`))
      .map((path) => path.slice(folder.length + 1))
  );
  for (const path of [
    ...signed,
    STANDING,
    'scripts/desktop-canary/signing.agepub',
    'scripts/desktop-canary/return.agepub',
    'scripts/desktop-nightly-release/nightly.test.mjs',
  ])
    assert.ok(Object.hasOwn(now.files, path), path);
  for (const path of [
    '.github/workflows/desktop-nightly-chat.yaml',
    '.github/workflows/desktop-nightly-share.yaml',
    '.github/workflows/desktop-nightly-installed-update.yaml',
    'scripts/desktop-nightly/hands.swift',
    'scripts/desktop-nightly-share/stage.m',
    'scripts/desktop-nightly/installed-update.mjs',
    'scripts/desktop-nightly-gateway/client.mjs',
  ])
    assert.ok(Object.hasOwn(now.offering, path), path);
  if (APPROVED) assert.deepEqual(missingIn(APPROVED, 'nightly', read, all), []);
});
