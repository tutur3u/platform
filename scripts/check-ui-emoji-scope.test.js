const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readGitTree } = require('./check-changed/committed-tree.js');
const {
  messageLocale,
  sourceRoot,
  uiSourceTree,
} = require('./check-ui-emoji/scope.js');

const root = path.resolve(__dirname, '..');
const LOCALES = new Set(['en', 'vi']);
const INACTIVE_ROOT = /^apps\/(?:backend|tanstack-web)\//;
const TEST_FOLDER =
  /(?:^|\/)(?:__tests__|__fixtures__|__mocks__|__snapshots__|tests?|fixtures|mocks|e2e|stories|node_modules|dist)\//;
const APP_ROUTES = '/src/app/';
// Files that have an en or vi part but hold no interface copy, which the
// canary's own selection would otherwise report. Citation Style Language
// locale data (locales-en-US.xml.json) holds vendored citation terms and sits
// outside scope.js's catalog folders. Package and TypeScript or JavaScript
// project files hold configuration; scope.js excludes them too.
const NON_UI_DATA = [
  /\/styles\/locales-[a-z]{2}-[A-Z]{2}\.xml\.json$/,
  /\/(?:package|[jt]sconfig(?:[._-][\w.-]*)?)\.json$/,
];

// The canary does not reuse scope.js. It lists the files itself and selects
// every JSON or ARB file in an active app or package that has an en or vi
// folder or file-name part (split at /, ., _ and -, in any letter case), so a
// catalog in a layout scope.js does not know is still found and reported as
// unscanned.
function localeParts(file) {
  return file
    .replace(/\.(?:json|arb)$/, '')
    .split('/')
    .slice(2)
    .flatMap((segment) => segment.toLowerCase().split(/[._-]/));
}

// Next.js route folders named test or tests under src/app are pages.
function testFolder(file) {
  const routes = file.indexOf(APP_ROUTES);
  if (routes === -1) return TEST_FOLDER.test(file);
  const route = file
    .slice(routes + APP_ROUTES.length)
    .split('/')
    .filter(
      (segment, index, all) =>
        index === all.length - 1 || !/^tests?$/.test(segment)
    )
    .join('/');
  return (
    TEST_FOLDER.test(file.slice(0, routes + APP_ROUTES.length)) ||
    TEST_FOLDER.test(route)
  );
}

// The canary lists the commit with its own git ls-tree, not the guard's
// committed-tree reader, so a file that reader drops is still a candidate.
function listFiles(directory, commit) {
  return execFileSync(
    'git',
    commit
      ? ['ls-tree', '-r', '-z', '--name-only', commit]
      : ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: directory, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  )
    .split('\0')
    .filter(Boolean);
}

function catalogCanary(
  directory,
  commit,
  { readTree = readGitTree, sourceTree = uiSourceTree } = {}
) {
  const snapshot = commit ? readTree(directory, commit) : undefined;
  const tree = sourceTree(directory, snapshot);
  const scanned = new Set(tree.files);
  const candidates = listFiles(directory, commit)
    .filter(
      (file) =>
        /^(?:apps|packages)\/[^/]+\/.+\.(?:json|arb)$/.test(file) &&
        !INACTIVE_ROOT.test(file) &&
        !testFolder(file) &&
        !NON_UI_DATA.some((pattern) => pattern.test(file)) &&
        localeParts(file).some((part) => LOCALES.has(part))
    )
    .sort();
  const unscanned = candidates.filter(
    (file) =>
      !LOCALES.has(messageLocale(file)) ||
      !tree.includes(file) ||
      !scanned.has(file)
  );
  return { candidates, unscanned };
}

// check:changed --committed and --hook name the commit being pushed here.
function catalogCanaryFromEnv(directory, env) {
  return catalogCanary(
    directory,
    env.TUTURUUU_CHECK_COMMITTED_TREE || undefined
  );
}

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

test('scans every app, shell, package, folder-locale and ARB catalog form, but not test catalogs', () => {
  for (const [file, locale] of [
    ['apps/fixture/messages/en.json', 'en'],
    ['apps/fixture/src/portable/messages/vi.json', 'vi'],
    ['packages/fixture/src/messages/en.json', 'en'],
    ['packages/fixture/messages/vi.json', 'vi'],
    ['packages/fixture/messages/edufest-2026.en.json', 'en'],
    ['apps/fixture/src/i18n/shell-messages/en.common-1.json', 'en'],
    ['apps/fixture/src/i18n/shell-messages/vi.mobile_dock.json', 'vi'],
    ['apps/fixture/src/i18n/shell-messages/en.version-badge.json', 'en'],
    ['apps/fixture/src/i18n/shell-messages/en.nav.dock.json', 'en'],
    ['packages/fixture/src/shell-messages/en.x.json', 'en'],
    ['apps/fixture/src/other/shell-messages/vi.x.json', 'vi'],
    ['apps/fixture/shell-messages/en.common-1.json', 'en'],
    ['apps/fixture/messages/en/common.json', 'en'],
    ['apps/fixture/src/i18n/translations/en.json', 'en'],
    ['packages/fixture/src/locales/vi/common.json', 'vi'],
    ['apps/fixture/lib/l10n/arb/app_en.arb', 'en'],
    ['apps/fixture/lib/l10n/app_vi.arb', 'vi'],
    ['apps/fixture/messages/common_en.json', 'en'],
    ['apps/fixture/messages/app_vi.json', 'vi'],
    ['apps/fixture/messages/en-US.json', 'en'],
    ['apps/fixture/messages/en.common.json', 'en'],
    ['apps/fixture/messages/en-US/common.json', 'en'],
    ['packages/fixture/src/locales/vi_VN/x.json', 'vi'],
    ['apps/fixture/lib/l10n/arb/app_EN.arb', 'en'],
    ['apps/fixture/src/i18n/VI/common.json', 'vi'],
    ['apps/fixture/src/app/tests/messages/en.json', 'en'],
    ['apps/fixture/messages/en/en.common.json', 'en'],
    // Names that only contain a project-file word are catalogs.
    ['apps/fixture/messages/en/tsconfig2.json', 'en'],
    ['apps/fixture/messages/en/my-package.json', 'en'],
    ['apps/fixture/messages/en-package.json', 'en'],
    ['apps/fixture/messages/package-en.json', 'en'],
    ['apps/fixture/messages/en/package.common.json', 'en'],
    ['apps/fixture/messages/en/packages.json', 'en'],
    ['apps/fixture/messages/en/my-tsconfig.json', 'en'],
    ['apps/fixture/messages/vi-jsconfig.json', 'vi'],
    ['apps/fixture/messages/en/my-jsconfig.json', 'en'],
    ['apps/fixture/messages/vi/jsconfig2.json', 'vi'],
    ['apps/fixture/messages/en/package.json.en.json', 'en'],
    ['apps/fixture/messages/tsconfig-docs/en.json', 'en'],
    ['apps/fixture/messages/jsconfig.d/vi.json', 'vi'],
    ['apps/fixture/messages/en/package.arb', 'en'],
    ['apps/fixture/messages/vi/Package.json', 'vi'],
    ['apps/fixture/messages/vi/TSConfig.json', 'vi'],
  ]) {
    assert.equal(messageLocale(file), locale, file);
    assert.equal(sourceRoot(file), file.split('/').slice(0, 2).join('/'), file);
  }
  for (const file of [
    'packages/fixture/src/test/messages/en.json',
    'apps/fixture/src/test/shell-messages/en.common-1.json',
    'apps/fixture/src/__tests__/l10n/app_en.arb',
    'apps/tanstack-web/src/messages/en.json',
    'apps/tanstack-web/lib/l10n/arb/app_en.arb',
    'apps/fixture/src/i18n/config.json',
    'apps/fixture/src/i18n/envelope.json',
    'apps/fixture/src/i18n/translations/fr.json',
    'apps/fixture/src/data/en.json',
    'apps/fixture/messages.json',
    'apps/fixture/messages/fr.json',
    'apps/fixture/messages/fr.common.json',
    'apps/fixture/src/environment/en.json',
    'apps/fixture/lib/en-messages.json',
    'apps/fixture/en/messages/common.json',
    'apps/fixture/src/messages-backup/en.json',
    'apps/fixture/src/app/tests/fixtures/messages/en.json',
    'apps/fixture/tests/src/app/messages/en.json',
    'apps/fixture/messages/en/package.json',
    'apps/fixture/messages/en/tsconfig.json',
    'apps/fixture/messages/vi/tsconfig.build.json',
    'apps/fixture/messages/en/tsconfig-app.json',
    'apps/fixture/messages/vi/jsconfig_node.json',
    'apps/fixture/messages/en/tsconfig.app.base.json',
    'apps/fixture/messages/vi/jsconfig.app-base.json',
    'apps/fixture/messages/en/tsconfig.ES2022_node.json',
    'apps/fixture/messages/vi/jsconfig.node_20.json',
    'apps/fixture/messages/en/tsconfig-.json',
    'apps/fixture/messages/en/jsconfig.json',
    'apps/fixture/messages/en/__snapshots__/hero.json',
    'apps/fixture/messages/en/vi.json',
    'apps/fixture/messages/vi.en.json',
    'apps/fixture/messages/en-vi.json',
  ]) {
    assert.equal(messageLocale(file), undefined, file);
    assert.equal(sourceRoot(file), undefined, file);
  }
});

test('the catalog canary reads the committed tree that check:changed names', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-emoji-canary-'));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'commit.gpgsign=false',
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
  write('apps/fixture/package.json', '{"name":"fixture"}');
  write('apps/fixture/messages/en.json', '{}');
  write('apps/fixture/strings/vi.json', '{}');
  // A route folder named tests is a page; its catalog is scanned.
  write('apps/fixture/src/app/tests/messages/EN.json', '{}');
  write('apps/fixture/src/test/messages/vi.json', '{}');
  // A test folder above src/app is still a test folder.
  write('apps/fixture/tests/src/app/messages/en.json', '{}');
  write('apps/fixture/src/styles/locales-en-US.xml.json', '{}');
  write('apps/fixture/messages/en/package.json', '{}');
  write('apps/fixture/messages/en/tsconfig.json', '{}');
  write('apps/fixture/messages/en/jsconfig.json', '{}');
  write('apps/fixture/messages/vi/tsconfig.build.json', '{}');
  write('apps/fixture/messages/en/tsconfig-app.json', '{}');
  write('apps/fixture/messages/vi/jsconfig_node.json', '{}');
  write('apps/fixture/messages/en/tsconfig.app.base.json', '{}');
  write('apps/fixture/messages/vi/jsconfig.app-base.json', '{}');
  write('apps/fixture/messages/en/tsconfig.ES2022_node.json', '{}');
  write('apps/fixture/messages/vi/jsconfig.node_20.json', '{}');
  write('apps/fixture/messages/en/tsconfig-.json', '{}');
  // Names that only contain a project-file word are catalogs.
  write('apps/fixture/messages/en/my-package.json', '{}');
  write('apps/fixture/messages/en/package.common.json', '{}');
  write('apps/fixture/messages/en/packages.json', '{}');
  write('apps/fixture/messages/en/my-tsconfig.json', '{}');
  write('apps/fixture/messages/vi/tsconfig2.json', '{}');
  write('apps/fixture/messages/en/my-jsconfig.json', '{}');
  write('apps/fixture/messages/vi/jsconfig2.json', '{}');
  write('apps/fixture/messages/en/package.json.en.json', '{}');
  write('apps/fixture/messages/tsconfig-docs/en.json', '{}');
  write('apps/fixture/messages/jsconfig.d/vi.json', '{}');
  write('apps/fixture/messages/en/package.arb', '{}');
  write('apps/fixture/messages/vi/Package.json', '{}');
  write('apps/fixture/messages/vi/TSConfig.json', '{}');
  write('apps/fixture/messages/en/__snapshots__/hero.json', '{}');
  // A catalog named for both locales is ambiguous, so it is never scanned.
  write('apps/fixture/messages/vi.en.json', '{}');
  // No app uses this package, so its catalog is not scanned.
  write('packages/orphan/package.json', '{"name":"orphan"}');
  write('packages/orphan/messages/en.json', '{}');
  git('add', '--', 'apps', 'packages');
  git('commit', '-qm', 'test: commit an unscanned catalog');
  git('rm', '-q', '--', 'apps/fixture/strings/vi.json');
  write('apps/fixture/strings/en.json', '{}');

  const committed = catalogCanary(directory, 'HEAD');
  assert.deepEqual(committed.candidates, [
    'apps/fixture/messages/en.json',
    'apps/fixture/messages/en/my-jsconfig.json',
    'apps/fixture/messages/en/my-package.json',
    'apps/fixture/messages/en/my-tsconfig.json',
    'apps/fixture/messages/en/package.arb',
    'apps/fixture/messages/en/package.common.json',
    'apps/fixture/messages/en/package.json.en.json',
    'apps/fixture/messages/en/packages.json',
    'apps/fixture/messages/jsconfig.d/vi.json',
    'apps/fixture/messages/tsconfig-docs/en.json',
    'apps/fixture/messages/vi.en.json',
    'apps/fixture/messages/vi/Package.json',
    'apps/fixture/messages/vi/TSConfig.json',
    'apps/fixture/messages/vi/jsconfig2.json',
    'apps/fixture/messages/vi/tsconfig2.json',
    'apps/fixture/src/app/tests/messages/EN.json',
    'apps/fixture/strings/vi.json',
    'packages/orphan/messages/en.json',
  ]);
  assert.deepEqual(committed.unscanned, [
    'apps/fixture/messages/vi.en.json',
    'apps/fixture/strings/vi.json',
    'packages/orphan/messages/en.json',
  ]);
  const working = catalogCanary(directory);
  assert.deepEqual(working.unscanned, [
    'apps/fixture/messages/vi.en.json',
    'apps/fixture/strings/en.json',
    'packages/orphan/messages/en.json',
  ]);
  // A catalog the guard's tree reader or file list drops is reported, even
  // when the guard's matcher accepts it.
  const dropped = 'apps/fixture/messages/en.json';
  const withoutDropped = (files) => files.filter((file) => file !== dropped);
  assert.ok(
    catalogCanary(directory, 'HEAD', {
      readTree: (...args) => {
        const snapshot = readGitTree(...args);
        return { ...snapshot, files: withoutDropped(snapshot.files) };
      },
    }).unscanned.includes(dropped)
  );
  assert.ok(
    catalogCanary(directory, 'HEAD', {
      sourceTree: (...args) => {
        const tree = uiSourceTree(...args);
        assert.ok(tree.includes(dropped));
        return { ...tree, files: withoutDropped(tree.files) };
      },
    }).unscanned.includes(dropped)
  );
  assert.deepEqual(
    catalogCanaryFromEnv(directory, { TUTURUUU_CHECK_COMMITTED_TREE: 'HEAD' }),
    committed
  );
  assert.deepEqual(catalogCanaryFromEnv(directory, {}), working);
});

// Canary over the real tree, with no hard-coded catalog names: every English
// or Vietnamese JSON or ARB file that ships from an active app or package must
// be scanned as a catalog. A failure names a layout scope.js does not cover.
test('every English and Vietnamese JSON or ARB file in an active app or package is a scanned catalog', (t) => {
  const { candidates, unscanned } = catalogCanaryFromEnv(root, process.env);
  assert.deepEqual(unscanned, []);
  // Each catalog form must still be selected, so a narrowed selector fails.
  for (const [form, pattern] of [
    ['app messages/', /^apps\/[^/]+\/messages\//],
    ['src area messages/', /^apps\/[^/]+\/src\/[^/]+\/messages\//],
    ['package', /^packages\//],
    ['shell-messages/', /\/shell-messages\//],
    ['ARB', /\.arb$/],
  ]) {
    const count = candidates.filter((file) => pattern.test(file)).length;
    t.diagnostic(`${form} catalogs: ${count}`);
    assert.ok(count > 0, `the canary selected no ${form} catalog`);
  }
  t.diagnostic(`catalogs: ${candidates.length}`);
});

// The project-file rule, read without a pattern: a file named package.json, or
// tsconfig or jsconfig before .json, alone or followed by one of . _ - and then
// only ASCII letters, digits, underscores, dots and hyphens. Letter case counts.
function isProjectFile(file) {
  const name = file.slice(file.lastIndexOf('/') + 1);
  if (!name.endsWith('.json')) return false;
  const stem = name.slice(0, -'.json'.length);
  if (stem === 'package') return true;
  return ['tsconfig', 'jsconfig'].some((word) => {
    if (!stem.startsWith(word)) return false;
    const rest = stem.slice(word.length);
    return (
      rest === '' ||
      ('._-'.includes(rest[0]) &&
        [...rest.slice(1)].every((character) =>
          /^[A-Za-z0-9_.-]$/.test(character)
        ))
    );
  });
}

// Catalog folders scope.js reads, each with an en locale part.
const SPEC_ROOTS = [
  'apps/fixture/messages/en/',
  'packages/fixture/locales/en-US/',
  'apps/fixture/src/i18n/shell-messages/en/',
];

/** Checks one name under every spec root against the project-file rule. */
function checkProjectRule(name, counts) {
  for (const base of SPEC_ROOTS) {
    const file = `${base}${name}`;
    const project = isProjectFile(file);
    counts[project ? 'excluded' : 'catalogs'] += 1;
    // A name that no longer ends in .json or .arb is no catalog either way.
    if (project || /\.(?:json|arb)$/.test(file)) {
      assert.equal(messageLocale(file), project ? undefined : 'en', file);
    }
    assert.equal(NON_UI_DATA[1].test(file), project, file);
  }
}

test('scope.js and the canary exclude exactly the project files', (t) => {
  const prefixes = [
    '',
    'my-',
    'en-',
    'en.',
    'en_',
    'x',
    'X',
    '2',
    'en/',
    'sub/',
  ];
  const words = [
    'package',
    'tsconfig',
    'jsconfig',
    'bsconfig',
    'sconfig',
    'packag',
    'Package',
    'TSConfig',
    'Tsconfig',
    'Jsconfig',
    'packages',
    'tsconfigs',
  ];
  const tails = [
    '',
    '.',
    '-',
    '_',
    '.app',
    '-app',
    '_node',
    '.app.base',
    '.app-base',
    '.ES2022_node',
    '2',
    's',
    '-en',
    '.app+1',
    '.a b',
    '.é',
    '.(x)',
    '@1',
    '.app@1',
    'App',
    '/x',
    '.json',
  ];
  const endings = [
    '.json',
    '.arb',
    '.json.en.json',
    '.json/en.json',
    '/en.json',
  ];
  const counts = { excluded: 0, catalogs: 0 };
  for (const prefix of prefixes) {
    for (const word of words) {
      for (const tail of tails) {
        for (const ending of endings) {
          checkProjectRule(`${prefix}${word}${tail}${ending}`, counts);
        }
      }
    }
  }
  t.diagnostic(`${counts.excluded} project files, ${counts.catalogs} catalogs`);
  assert.ok(counts.excluded > 430, `only ${counts.excluded} project files`);
  assert.ok(counts.catalogs > 39000, `only ${counts.catalogs} catalogs`);
});

test('every name one edit from a project-file name follows the rule', (t) => {
  // Each seed is a project file; sub/ puts its folder boundary in reach.
  const seeds = [
    'package.json',
    'tsconfig.json',
    'jsconfig.json',
    'tsconfig.app.json',
    'jsconfig_node-2.json',
    'sub/package.json',
    'sub/tsconfig.app.json',
  ];
  // Printable ASCII and one letter outside it.
  const alphabet = [
    ...Array.from({ length: 95 }, (_, index) =>
      String.fromCharCode(32 + index)
    ),
    '\u00e9',
  ];
  const names = new Set();
  for (const seed of seeds) {
    for (let index = 0; index <= seed.length; index += 1) {
      const before = seed.slice(0, index);
      const after = seed.slice(index);
      if (after) names.add(before + after.slice(1));
      for (const character of alphabet) {
        names.add(before + character + after);
        if (after) names.add(before + character + after.slice(1));
      }
    }
  }
  const counts = { excluded: 0, catalogs: 0 };
  for (const name of names) checkProjectRule(name, counts);
  t.diagnostic(
    `${names.size} names: ${counts.excluded} project files, ${counts.catalogs} others`
  );
  assert.ok(counts.excluded > 9000, `only ${counts.excluded} project files`);
  assert.ok(counts.catalogs > 56000, `only ${counts.catalogs} others`);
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
