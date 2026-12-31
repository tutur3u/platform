const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { classifyReview } = require('./security-paths.js');

const FILE = 'easy-parent-app-build.yaml';
const APP = 'apps/easy-learning-center-react-native';
const PLATFORMS = ['android', 'ios'];
const root = path.resolve(__dirname, '../..');

test('code that runs next to a signing key needs the security reviewer', () => {
  const owners = fs.readFileSync(path.join(root, '.github/CODEOWNERS'), 'utf8');
  for (const folder of [`${APP}/distribution/`, 'scripts/mobile-deployment/']) {
    assert.match(owners, new RegExp(`^/${folder} +@vhpx$`, 'mu'));
    assert.equal(classifyReview([`${folder}any.sh`]).required, true);
  }
});

test('the build scripts use bun x, because the runners have no bunx', () => {
  const setup = fs.readFileSync(
    path.join(root, 'scripts/ci/setup-bun-with-backoff.sh'),
    'utf8'
  );
  assert.doesNotMatch(setup, /bunx/u);
  for (const platform of PLATFORMS) {
    const script = fs.readFileSync(
      path.join(root, APP, `distribution/build-${platform}.sh`),
      'utf8'
    );
    assert.doesNotMatch(script, /\bbunx\b/u);
    assert.ok(
      script.includes(
        `bun x --no-install expo prebuild --clean --platform ${platform}`
      )
    );
  }
});

test('only EASY delivery and Apple status use protected environments', () => {
  const github = path.join(root, '.github');
  const names =
    /easy-store-beta|easy-testflight-internal|easy-play-internal|easy-staff-approval/iu;
  const naming = fs
    .readdirSync(github, { recursive: true })
    .filter((file) => /\.ya?ml$/u.test(file))
    .filter((f) => names.test(fs.readFileSync(path.join(github, f), 'utf8')));
  const files = [
    'easy-android-internal.yaml',
    FILE,
    'mobile-apple-review.yaml',
  ];
  const allowed = files.map((f) => path.join('workflows', f));
  assert.deepEqual(naming.sort(), allowed);
});

test("the Tuturuuu app's store workflow does not know EASY", () => {
  const stores = fs.readFileSync(
    path.join(root, '.github/workflows/mobile-deploy-stores.yaml'),
    'utf8'
  );
  assert.doesNotMatch(stores, /easy/iu);
});
