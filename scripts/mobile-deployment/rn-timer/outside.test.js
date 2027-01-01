const assert = require('node:assert/strict');
const { existsSync, readdirSync, readFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const test = require('node:test');
const { outsideFiles } = require('./closure.test-support.cjs');

const root = resolve(__dirname, '../../..');
const paths = import('./paths.mjs');
const facts = import('./facts.mjs');

/**
 * Files that a script on the list only names, to compare a path or a checksum.
 * None of them is read or run by a delivery. Most change with every release of
 * another app, so the list would stop the timer without a reason.
 */
const NAMED_ONLY = new Set([
  // release-only-changes.js: ci-check asks it for release pushes, which a
  // delivery does not request.
  '.release-please-manifest.json',
  'packages/utils/src/generated/platform-build-metadata.ts',
  'packages/utils/src/platform-release.test.ts',
  'packages/utils/src/platform-release.ts',
  // turbo-snapshot-strict.js: checksums for the build cache of web packages.
  'apps/meet/scripts/type-check.cjs',
  'packages/sdk/package.json',
  'packages/sdk/scripts/portable-build.cjs',
  'scripts/prune-dist.js',
  'scripts/run-tsc-build.js',
  // pubspec.yaml lists the assets of the other app; only its version is read.
  'apps/mobile/assets/dev/mastermind/iris_fixture.json',
  'apps/mobile/assets/dev/mastermind/sample_snapshot.json',
  'apps/mobile/assets/mermaid/mermaid.min.js',
]);

async function used() {
  const { DELIVERY_FILE, HOLD_FILE, TIMER_FILE } = await facts;
  return outsideFiles([DELIVERY_FILE, HOLD_FILE, TIMER_FILE]);
}

test('every outside file that the build and the upload use stops the timer', async () => {
  const { outsideKind } = await paths;
  const files = await used();
  const missing = [...files]
    .filter(
      ([file]) =>
        !NAMED_ONLY.has(file) &&
        !['stop', 'lockfile'].includes(outsideKind(file))
    )
    .map(([file, from]) => `${file} (used by ${from})`);
  assert.deepEqual(missing, []);
  // The search itself must work, or an empty result would pass.
  for (const file of [
    'package.json',
    'bun.lock',
    'bunfig.toml',
    '.npmrc',
    '.node-version',
    'tuturuuu.ts',
    'tuturuuu.ci.ts',
    'patches/@supabase%2Fauth-js@2.117.1.patch',
    '.github/workflows/ci-check.yml',
    '.github/workflows/mobile-rn-internal-delivery.yaml',
    '.github/workflows/mobile-rn-internal-hold.yaml',
    '.github/workflows/mobile-rn-internal-timer.yaml',
    '.github/actions/setup-mobile-react-native/action.yml',
    '.github/actions/setup-bun-with-retry/action.yml',
    'packages/ui/src/sorbet-tokens.json',
    'packages/utils/src/email/reviewer-domain.mjs',
    'scripts/app-version/ledger.mjs',
    'scripts/check-mobile.js',
    'scripts/ci/workflow-release-admission.mjs',
    'scripts/ci/independent-release-ci.mjs',
    'scripts/mobile-deployment/hydrate-bundle.mjs',
    'scripts/mobile-deployment/react-native-store.mjs',
    'scripts/mobile-deployment/with-apple-bundle.mjs',
  ])
    assert(files.has(file), `The search does not find ${file}`);
});

test('the list names only files that exist, and no exception is stale', async () => {
  const { OUTSIDE_FILES, OUTSIDE_FOLDERS } = await paths;
  const files = await used();
  for (const path of [...OUTSIDE_FILES, ...OUTSIDE_FOLDERS])
    assert(existsSync(join(root, path)), path);
  for (const file of NAMED_ONLY) assert(files.has(file), file);
});

test('unknown root files stop, other apps do not', async () => {
  const { outsideKind } = await paths;
  for (const path of ['babel.config.js', '.env', 'metro.config.js', '.yarnrc'])
    assert.equal(outsideKind(path), 'stop', path);
  for (const path of [
    'README.md',
    'apps/web/src/app/page.tsx',
    'packages/ui/package.json',
    '.release-please-manifest.json',
    '.github/workflows/web.yaml',
  ])
    assert.equal(outsideKind(path), null, path);
  assert.equal(
    outsideKind('.github/mobile-rn-internal-approval/ios'),
    'approval'
  );
  assert.equal(outsideKind('.github/mobile-rn-internal-approval/web'), null);
});

test('the check loads nothing outside its own folder', () => {
  // It is taken alone out of the approved commit.
  for (const file of readdirSync(__dirname).filter(
    (name) => name.endsWith('.mjs') && !name.includes('.test')
  ))
    for (const [, name] of readFileSync(join(__dirname, file), 'utf8').matchAll(
      /(?:from|import\()\s*'([^']+)'/gu
    ))
      assert.match(
        name,
        /^(?:node:[\w/]+|\.\/[\w-]+\.mjs)$/u,
        `${file}: ${name}`
      );
});
