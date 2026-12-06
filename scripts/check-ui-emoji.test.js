const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  checkBaseline,
  findEmojiLiterals,
  findEmojiMessages,
  literalCounts,
  readBaselines,
  scanUiEmoji,
} = require('./check-ui-emoji.js');
const {
  messageLocale,
  readWorkingText,
  sourceRoot,
  uiPackageRoots,
  uiSourceMatcher,
  uiSourceTree,
} = require('./check-ui-emoji/scope.js');

const root = path.resolve(__dirname, '..');
const baselinePath = 'scripts/check-ui-emoji-baseline.json';
const probeFile = 'apps/fixture/src/page.tsx';
const probeSource = 'export const Page = () => <p>Launch 🚀</p>;\n';
const match = (source, file) =>
  findEmojiLiterals(source, file).map(({ emoji }) => emoji);

test('reports JSX text and every JSX string attribute', () => {
  assert.deepEqual(
    match(
      '<Empty title="Launch 🚀" icon="📭" subtitle="Hi 👋" data-testid="🧪">🧭</Empty>'
    ),
    ['🚀', '📭', '👋', '🧪', '🧭']
  );
});

test('reports detached, mapped, spread, state and toast copy', () => {
  const source = [
    'const items = [{label: "Launch 🚀"}];',
    'const ui = <ul>{items.map((i) => <li>{i.label}</li>)}</ul>;',
    'const copy = <div {...{title:"Hello 👋"}} />;',
    'setState("Published ✅");',
    'toast.success("Saved 🎉");',
    'const unused = "Unused 🌋";',
  ].join('\n');
  assert.deepEqual(match(source), ['🚀', '👋', '✅', '🎉', '🌋']);
});

test('only direct logger arguments are exempt', () => {
  const source = [
    'console.warn("Diagnostic 🚀");',
    'logger.error(`Failure 💥`);',
    'log("Message 👋");',
    'console.log(decorate("Nested 🎉"));',
    'logger.info({message: "Object 🌋"});',
    'const value = "Assigned 🗺️"; console.error(value);',
  ].join('\n');
  assert.deepEqual(match(source), ['🎉', '🌋', '🗺️']);
});

test('reports ordinary, tagged and escaped template or string literals', () => {
  const source = [
    'const label = `step ${count} 🎉`;',
    'const raw = String.raw`🎁`;',
    'const escaped = "\\u{1F680}";',
    'const escapedTemplate = `ready \\u{1F525}`;',
  ].join('\n');
  assert.deepEqual(match(source), ['🎉', '🎁', '🚀', '🔥']);
});

test('honors standardized text variation for text-default symbols only', () => {
  assert.deepEqual(match('<p>♥︎ ☀︎ Acme© ™ ✓ ♥</p>'), []);
  assert.deepEqual(match('<p>⌚︎</p>'), ['⌚︎']);
  assert.deepEqual(match('<p>🚀︎</p>'), ['🚀︎']);
  assert.deepEqual(match('<p>🔥︎</p>'), ['🔥︎']);
});

test('flags a lone regional indicator as well as RGI flags and modifiers', () => {
  assert.deepEqual(match('<p>🇻 x</p>'), ['🇻']);
  assert.deepEqual(match('<p>🇻🇳</p>'), ['🇻🇳']);
  assert.deepEqual(match('<p>👩🏽‍💻</p>'), ['👩🏽‍💻']);
});

test('flags an unqualified pictographic ZWJ sequence', () => {
  assert.deepEqual(match('<p>👁‍🗨</p>'), ['👁‍🗨']);
});

test('detects qualified and unqualified keycaps', () => {
  assert.deepEqual(match('<p>1️⃣</p>'), ['1️⃣']);
  assert.deepEqual(match('<p>#⃣</p>'), ['#⃣']);
});

test('decodes named and numeric JSX entities separately from literal text', () => {
  assert.deepEqual(match('<p>&hearts;\uFE0F</p>'), ['♥️']);
  assert.deepEqual(match('<span title="&#x1f680;">&#127881;</span>'), [
    '🚀',
    '🎉',
  ]);
  assert.deepEqual(match('<p>{"&hearts;&#xFE0F;"}</p>'), []);
});

test('parses authored TS assertions outside TSX and JSX in JS', () => {
  assert.deepEqual(match('const text = <string>"Launch 🚀";', 'copy.ts'), [
    '🚀',
  ]);
  assert.deepEqual(match('const ui = <div>Launch 🚀</div>;', 'ui.js'), ['🚀']);
});

test('derives UI package scope from React dependencies and app imports', () => {
  const scopes = uiPackageRoots([
    ['apps/fixture/package.json', { dependencies: { '@ui/outer': '*' } }],
    ['apps/backend/package.json', { dependencies: { '@ui/paused': '*' } }],
    [
      'packages/outer/package.json',
      { name: '@ui/outer', dependencies: { '@ui/inner': '*' } },
    ],
    ['packages/inner/package.json', { name: '@ui/inner' }],
    [
      'packages/emails/package.json',
      { name: '@ui/emails', peerDependencies: { react: '*' } },
    ],
    ['packages/paused/package.json', { name: '@ui/paused' }],
    ['packages/unrelated/package.json', { name: '@ui/unrelated' }],
  ]);
  assert.deepEqual(
    scopes,
    new Set(['packages/outer', 'packages/inner', 'packages/emails'])
  );
});

test('covers every active app and every package with authored JSX', () => {
  const tree = uiSourceTree(root);
  const coveredFiles = new Map();
  for (const file of tree.files) {
    const app = /^(apps\/[^/]+)\/src\/.+\.[jt]sx?$/.exec(file);
    const pkg = /^(packages\/[^/]+)\/src\/.+\.[jt]sx$/.exec(file);
    const excluded =
      /(?:\/(?:__tests__|__fixtures__|__mocks__|__generated__|tests?|fixtures|mocks|e2e|stories|generated|vendor|vendored|node_modules|dist)\/|\.(?:test|spec|e2e|story|stories|mock|generated|gen)\.[jt]sx?$|-mock\.[jt]sx?$)/.test(
        file
      );
    const folder = (app ?? pkg)?.[1];
    if (
      folder &&
      !excluded &&
      !['apps/backend', 'apps/tanstack-web'].includes(folder) &&
      !coveredFiles.has(folder)
    ) {
      coveredFiles.set(folder, file);
    }
  }
  assert.ok(
    [...coveredFiles.keys()].filter((file) => file.startsWith('apps/')).length >
      25
  );
  for (const name of [
    'meet-core',
    'tasks-ui',
    'hive-ui',
    'satellite',
    'mind-ui',
    'roadmap-core',
    'users-ui',
  ]) {
    assert.ok(coveredFiles.has(`packages/${name}`), name);
  }
  for (const file of [
    ...coveredFiles.values(),
    'apps/contacts/cloudflare/start/start.ts',
    'apps/web/cloudflare/start/legal-page.tsx',
    'apps/marketing/roadmap/routes.tsx',
    'packages/transactional/emails/deadline-reminder.tsx',
    'packages/transactional/emails/workspace-invite.tsx',
    'packages/transactional/emails/notification-digest.tsx',
  ]) {
    assert.ok(tree.files.includes(file), file);
    assert.equal(tree.includes(file), true, file);
  }
  for (const file of [
    'apps/backend/src/worker.ts',
    'apps/tanstack-web/src/screen.tsx',
    'apps/web/src/__fixtures__/screen.tsx',
    'apps/web/src/screen.e2e.tsx',
    'apps/web/src/screen.stories.tsx',
    'apps/web/src/screen.test.tsx',
    'apps/web/src/screen-mock.tsx',
    'apps/web/src/generated/screen.tsx',
    'apps/web/src/vendor/screen.tsx',
  ])
    assert.equal(tree.includes(file), false, file);
});

test('the planner schedules candidate source when package metadata is unavailable', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-emoji-no-git-'));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  for (const matcher of [
    uiSourceMatcher(undefined),
    uiSourceMatcher(directory, 'a'.repeat(40)),
  ]) {
    assert.equal(matcher('packages/tasks-ui/src/card.tsx'), true);
    assert.equal(matcher('packages/tasks-ui/src/card.test.tsx'), false);
  }
});

test('the baseline rejects new and unused occurrences', () => {
  const hits = { [probeFile]: findEmojiLiterals(probeSource) };
  const current = { [probeFile]: literalCounts(hits[probeFile]) };
  assert.match(
    checkBaseline(hits, current, {})[0],
    /adds to the emoji baseline/
  );
  assert.match(
    checkBaseline({}, current, current)[0],
    /unused emoji baseline entry/
  );
  assert.match(checkBaseline(hits, {}, current)[0], /uses emoji/);
  assert.deepEqual(checkBaseline(hits, current, current), []);
});

function baselineText(files = {}) {
  return JSON.stringify({ $scope: 2, ...files });
}

function createRepo(t, { originMain, previousBaseline = true }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-emoji-base-'));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        ...args,
      ],
      { cwd: directory, stdio: 'ignore' }
    );
  const write = (file, text) => {
    const target = path.join(directory, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  };
  git('init', '-q', '-b', 'main');
  if (previousBaseline) write(baselinePath, baselineText());
  else write(probeFile, probeSource);
  git('add', '--', previousBaseline ? baselinePath : probeFile);
  git('commit', '-qm', 'test: establish emoji baseline control');
  if (originMain) git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { directory, git, write };
}

function runWithoutBase(directory, env = { CI: 'true' }) {
  return spawnSync(
    process.execPath,
    [
      '-e',
      'process.exitCode = require(process.argv[1]).main([], process.argv[2]);',
      path.join(root, 'scripts/check-ui-emoji.js'),
      directory,
    ],
    { encoding: 'utf8', env: { ...process.env, ...env } }
  );
}

test('validation without --base refuses matching baseline growth', (t) => {
  const { directory, git, write } = createRepo(t, { originMain: true });
  write(probeFile, probeSource);
  write(
    baselinePath,
    baselineText({
      [probeFile]: literalCounts(findEmojiLiterals(probeSource)),
    })
  );
  const workingTree = runWithoutBase(directory);
  assert.equal(workingTree.status, 1, workingTree.stderr);
  assert.match(workingTree.stderr, /adds to the emoji baseline/);

  git('add', '--', probeFile, baselinePath);
  git('commit', '-qm', 'test: pair a new emoji with a baseline entry');
  const committed = runWithoutBase(directory);
  assert.equal(committed.status, 1, committed.stderr);
  assert.match(committed.stderr, /adds to the emoji baseline/);
});

test('initial baseline can grandfather only emoji already in the base tree', (t) => {
  const { directory, write } = createRepo(t, {
    originMain: true,
    previousBaseline: false,
  });
  write(
    baselinePath,
    baselineText({
      [probeFile]: literalCounts(findEmojiLiterals(probeSource)),
    })
  );
  const result = runWithoutBase(directory);
  assert.equal(result.status, 0, result.stderr);
});

test('validation without an origin/main merge base fails closed in CI', (t) => {
  const { directory } = createRepo(t, { originMain: false });
  const result = runWithoutBase(directory);
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /Cannot compute the emoji baseline base for HEAD/
  );
});

test('an initial baseline cannot grandfather an occurrence absent from the base tree', (t) => {
  const { directory, write } = createRepo(t, {
    originMain: true,
    previousBaseline: false,
  });
  const extra = 'apps/fixture/src/other.tsx';
  write(extra, probeSource);
  const counts = literalCounts(findEmojiLiterals(probeSource));
  write(baselinePath, baselineText({ [probeFile]: counts, [extra]: counts }));
  const result = runWithoutBase(directory);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /other\.tsx adds to the emoji baseline/);
});

test('expanding an existing baseline admits only previous occurrences in the new scope', (t) => {
  const { directory, git, write } = createRepo(t, { originMain: true });
  const oldScope = 'apps/fixture/cloudflare/start/existing.tsx';
  const newFile = 'apps/fixture/cloudflare/start/new.tsx';
  write(baselinePath, '{}');
  write(oldScope, probeSource);
  git('add', '--', baselinePath, oldScope);
  git(
    'commit',
    '-qm',
    'test: commit the old baseline and newly covered source'
  );
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const counts = literalCounts(findEmojiLiterals(probeSource));
  write(baselinePath, baselineText({ [oldScope]: counts }));
  const grandfathered = runWithoutBase(directory);
  assert.equal(grandfathered.status, 0, grandfathered.stderr);

  write(newFile, probeSource);
  write(baselinePath, baselineText({ [oldScope]: counts, [newFile]: counts }));
  const enlarged = runWithoutBase(directory);
  assert.equal(enlarged.status, 1, enlarged.stderr);
  assert.match(enlarged.stderr, /new\.tsx adds to the emoji baseline/);
});

test('a local checkout without a merge base warns about the skipped growth check', (t) => {
  const { directory } = createRepo(t, { originMain: false });
  const result = runWithoutBase(directory, {
    CI: 'false',
    GITHUB_ACTIONS: 'false',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Skipping the baseline growth check/);
});

test('scans decoded message values while ignoring JSON keys', () => {
  const text = String.raw`{
  "👋": "Welcome",
  "group": {"count": "{count, plural, one {one} other {many}} \ud83d\ude80"},
  "array": ["Saved 🎉"]
}`;
  assert.deepEqual(
    findEmojiMessages(text).map(({ emoji, line }) => [emoji, line]),
    [
      ['🚀', 3],
      ['🎉', 4],
    ]
  );
});

test('grandfathers only message values present before the locale baseline exists', (t) => {
  const { directory, git, write } = createRepo(t, { originMain: true });
  const catalog = 'apps/fixture/messages/vi.json';
  const baseline = 'scripts/check-ui-emoji/messages-vi-baseline.json';
  const existing = '{"copy": "Chào 👋"}';
  const added = '{"copy": "Chào 👋", "another": "Lưu 🎉"}';
  write(catalog, existing);
  git('add', '--', catalog);
  git('commit', '-qm', 'test: existing locale copy');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const entries = (text) =>
    JSON.stringify({ [catalog]: literalCounts(findEmojiMessages(text)) });
  write(baseline, entries(existing));
  const before = runWithoutBase(directory);
  assert.equal(before.status, 0, before.stderr);

  write(catalog, added);
  const missing = runWithoutBase(directory);
  assert.equal(missing.status, 1, missing.stderr);
  assert.match(missing.stderr, /vi\.json:1 uses emoji/);

  write(baseline, entries(added));
  const grown = runWithoutBase(directory);
  assert.equal(grown.status, 1, grown.stderr);
  assert.match(grown.stderr, /vi\.json adds to the emoji baseline/);

  write(catalog, '{"copy": "Chào"}');
  write(baseline, '{}');
  git('add', '--', catalog, baseline);
  git('commit', '-qm', 'test: remove an existing message emoji');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  write(catalog, existing);
  write(baseline, entries(existing));
  const restored = runWithoutBase(directory);
  assert.equal(restored.status, 1, restored.stderr);
  assert.match(restored.stderr, /vi\.json adds to the emoji baseline/);
});

// Hosted enforcement: CI Root (turbo-unit-tests.yaml, root-script-tests) runs this
// against the checked-out repository. Growth against the base stays with
// check:changed and bun validate, which know the merge base.
test('the repository stays within the emoji baselines', () => {
  const commit = process.env.TUTURUUU_CHECK_COMMITTED_TREE;
  const snapshot = commit
    ? require('./check-changed/committed-tree.js').readGitTree(root, commit)
    : undefined;
  const readText =
    snapshot?.readText ?? ((file) => readWorkingText(root, file));
  assert.deepEqual(
    checkBaseline(scanUiEmoji(root, snapshot), readBaselines(readText)),
    []
  );
});

test('route folders named test or tests are scanned like any other page', () => {
  for (const file of [
    'apps/fixture/src/app/[locale]/courses/[courseId]/tests/[testId]/page.tsx',
    'apps/fixture/src/app/[locale]/tests/tests/page.tsx',
    'apps/fixture/src/app/test/page.tsx',
    'apps/fixture/src/app/admin/test/route.ts',
  ]) {
    assert.equal(sourceRoot(file), 'apps/fixture', file);
  }
  for (const file of [
    'apps/fixture/src/app/__tests__/page.tsx',
    'apps/fixture/src/app/tests/page.test.tsx',
    'apps/fixture/src/app/tests/fixtures/page.tsx',
    'apps/fixture/src/app/fixtures/page.tsx',
    'apps/fixture/src/test/page.tsx',
    'apps/fixture/tests/app/page.tsx',
  ]) {
    assert.equal(sourceRoot(file), undefined, file);
  }
});

test('scans every app, shell and package message catalog form, but not test catalogs', () => {
  for (const [file, locale] of [
    ['apps/fixture/messages/en.json', 'en'],
    ['apps/fixture/src/portable/messages/vi.json', 'vi'],
    ['packages/fixture/src/messages/en.json', 'en'],
    ['packages/fixture/messages/vi.json', 'vi'],
    ['packages/fixture/messages/edufest-2026.en.json', 'en'],
    ['apps/fixture/src/i18n/shell-messages/en.common-1.json', 'en'],
    ['apps/fixture/src/i18n/shell-messages/vi.mobile_dock.json', 'vi'],
    ['apps/fixture/src/i18n/shell-messages/en.version-badge.json', 'en'],
  ]) {
    assert.equal(messageLocale(file), locale, file);
    assert.equal(sourceRoot(file), file.split('/').slice(0, 2).join('/'), file);
  }
  for (const file of [
    'packages/fixture/src/test/messages/en.json',
    'apps/fixture/src/test/shell-messages/en.common-1.json',
    'apps/tanstack-web/src/messages/en.json',
    'apps/fixture/shell-messages/en.common-1.json',
  ]) {
    assert.equal(messageLocale(file), undefined, file);
    assert.equal(sourceRoot(file), undefined, file);
  }
});

// Canary over the real tree, with no hard-coded file names: any English or
// Vietnamese catalog that ships from an active app or package must be scanned.
// A failure names a catalog form scope.js does not recognize yet.
test('every shipped message catalog in the repository is scanned', () => {
  const tree = uiSourceTree(root);
  const candidates = tree.files.filter(
    (file) =>
      /\/[\w-]*messages\/[^/]+\.json$/.test(file) &&
      /(?:^|[./])(?:en|vi)(?:\.[\w-]+)?\.json$/.test(file.split('/').at(-1)) &&
      !/^apps\/(?:backend|tanstack-web)\//.test(file) &&
      !/\/(?:__tests__|tests?|fixtures)\//.test(file)
  );
  assert.ok(candidates.length >= 80, `found ${candidates.length} catalogs`);
  const unscanned = candidates.filter(
    (file) =>
      !['en', 'vi'].includes(messageLocale(file)) || !tree.includes(file)
  );
  assert.deepEqual(unscanned, []);
});

test('every scanned root accepts each JS and TS extension', () => {
  for (const base of [
    'apps/fixture/src/screen',
    'packages/fixture/src/screen',
    'apps/fixture/cloudflare/start/screen',
    'apps/marketing/roadmap/screen',
    'packages/transactional/emails/screen',
  ]) {
    for (const extension of ['ts', 'tsx', 'js', 'jsx']) {
      assert.ok(sourceRoot(`${base}.${extension}`), `${base}.${extension}`);
    }
  }
});

test('baseline loading names a missing file and rejects misplaced entries', () => {
  const files = {
    'scripts/check-ui-emoji-baseline.json': '{"$scope":2}',
    'scripts/check-ui-emoji/messages-en-baseline.json': '{}',
    'scripts/check-ui-emoji/messages-vi-baseline.json': '{}',
  };
  const reader = (overrides) => (file) =>
    ({ ...files, ...overrides })[file] ?? null;
  assert.deepEqual(readBaselines(reader({})), {});
  assert.throws(
    () =>
      readBaselines(reader({ 'scripts/check-ui-emoji-baseline.json': null })),
    /^Error: Missing baseline scripts\/check-ui-emoji-baseline\.json$/
  );
  assert.throws(
    () =>
      readBaselines(
        reader({
          'scripts/check-ui-emoji-baseline.json':
            '{"$scope":2,"apps/fixture/messages/en.json":{}}',
        })
      ),
    /Catalog entries belong in their locale baselines/
  );
  assert.throws(
    () =>
      readBaselines(
        reader({
          'scripts/check-ui-emoji/messages-en-baseline.json':
            '{"apps/fixture/messages/vi.json":{}}',
        })
      ),
    /Unexpected file in the en message baseline/
  );
});
