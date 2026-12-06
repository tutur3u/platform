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
  /(?:^|\/)(?:__tests__|__fixtures__|__mocks__|tests?|fixtures|mocks|e2e|stories|node_modules|dist)\//;
// Citation Style Language locale data (locales-en-US.xml.json) holds vendored
// citation terms, not interface copy.
const CSL_LOCALE = /\/styles\/locales-[a-z]{2}-[A-Z]{2}\.xml\.json$/;

// The canary does not reuse scope.js. It selects every JSON or ARB file in an
// active app or package that has an en or vi folder or file-name part (split
// at /, ., _ and -), so a catalog in a folder scope.js does not know is still
// found and reported as unscanned.
function localeParts(file) {
  return file
    .replace(/\.(?:json|arb)$/, '')
    .split('/')
    .slice(2)
    .flatMap((segment) => segment.split(/[._-]/));
}

function catalogCanary(directory, commit) {
  const tree = uiSourceTree(
    directory,
    commit ? readGitTree(directory, commit) : undefined
  );
  const candidates = tree.files.filter(
    (file) =>
      /^(?:apps|packages)\/[^/]+\/.+\.(?:json|arb)$/.test(file) &&
      !INACTIVE_ROOT.test(file) &&
      !TEST_FOLDER.test(file) &&
      !CSL_LOCALE.test(file) &&
      localeParts(file).some((part) => LOCALES.has(part))
  );
  const unscanned = candidates.filter(
    (file) => !LOCALES.has(messageLocale(file)) || !tree.includes(file)
  );
  return { candidates, unscanned };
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
  git('add', '--', 'apps');
  git('commit', '-qm', 'test: commit an unscanned catalog');
  git('rm', '-q', '--', 'apps/fixture/strings/vi.json');
  write('apps/fixture/strings/en.json', '{}');

  const committed = catalogCanary(directory, 'HEAD');
  assert.deepEqual(committed.candidates, [
    'apps/fixture/messages/en.json',
    'apps/fixture/strings/vi.json',
  ]);
  assert.deepEqual(committed.unscanned, ['apps/fixture/strings/vi.json']);
  assert.deepEqual(catalogCanary(directory).unscanned, [
    'apps/fixture/strings/en.json',
  ]);
});

// Canary over the real tree, with no hard-coded catalog names: every English
// or Vietnamese JSON or ARB file that ships from an active app or package must
// be scanned as a catalog. A failure names a layout scope.js does not cover.
test('every English and Vietnamese JSON or ARB file in an active app or package is a scanned catalog', (t) => {
  const { candidates, unscanned } = catalogCanary(
    root,
    process.env.TUTURUUU_CHECK_COMMITTED_TREE
  );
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
