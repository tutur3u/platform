const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  checkBaseline,
  findEmojiLiterals,
  literalCounts,
} = require('./check-ui-emoji.js');
const {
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
  ].join('\n');
  assert.deepEqual(match(source), ['🎉', '🎁', '🚀']);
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
  const appRoots = new Set();
  const packageRoots = new Set();
  for (const file of tree.files) {
    const appMatch = /^(apps\/[^/]+)\/src\/.+\.[jt]sx?$/.exec(file);
    if (
      appMatch &&
      !['apps/backend', 'apps/tanstack-web'].includes(appMatch[1])
    )
      appRoots.add(appMatch[1]);
    const packageMatch = /^(packages\/[^/]+)\/src\/.+\.[jt]sx$/.exec(file);
    const fixture =
      /(?:\/(?:__tests__|__fixtures__|tests?|fixtures|mocks|e2e|stories)\/|[.-](?:test|spec|e2e|story|stories|mock)\.[jt]sx$)/.test(
        file
      );
    if (packageMatch && !fixture) packageRoots.add(packageMatch[1]);
  }
  assert.ok(appRoots.size > 25);
  for (const name of [
    'meet-core',
    'tasks-ui',
    'hive-ui',
    'satellite',
    'mind-ui',
    'roadmap-core',
    'users-ui',
    'transactional',
  ])
    packageRoots.add(`packages/${name}`);
  for (const folder of [...appRoots, ...packageRoots]) {
    for (const extension of ['ts', 'tsx', 'js', 'jsx'])
      assert.equal(
        tree.includes(`${folder}/src/widget.${extension}`),
        true,
        folder
      );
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
  if (previousBaseline) write(baselinePath, '{}\n');
  else write(probeFile, probeSource);
  git('add', '--', previousBaseline ? baselinePath : probeFile);
  git('commit', '-qm', 'test: establish emoji baseline control');
  if (originMain) git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { directory, git, write };
}

function runWithoutBase(directory) {
  return spawnSync(
    process.execPath,
    [
      '-e',
      'process.exitCode = require(process.argv[1]).main([], process.argv[2]);',
      path.join(root, 'scripts/check-ui-emoji.js'),
      directory,
    ],
    { encoding: 'utf8', env: { ...process.env, CI: 'true' } }
  );
}

test('validation without --base refuses matching baseline growth', (t) => {
  const { directory, git, write } = createRepo(t, { originMain: true });
  write(probeFile, probeSource);
  write(
    baselinePath,
    JSON.stringify({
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
    JSON.stringify({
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
