const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { classifyReview } = require('./security-paths.js');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const FILE = 'easy-parent-app-build.yaml';
const APP = 'apps/easy-learning-center-react-native';
const root = path.resolve(__dirname, '../..');
const workflow = readWorkflow(FILE, { raw: true });

const KEYS = {
  'sign-android': 'EASY_ANDROID_UPLOAD_KEY',
  'sign-ios': 'EASY_APPLE_DISTRIBUTION_KEY',
};
const PLATFORMS = ['android', 'ios'];
const READ = { actions: 'read', contents: 'read' };
const ADMISSION = `node scripts/ci/workflow-release-admission.mjs ${APP} --require-explicit-source`;
/** Actions that may run next to a signing key. All others are refused. */
const SIGNING_ACTIONS =
  /^(?:actions\/(?:checkout|setup-java|upload-artifact|download-artifact)@[0-9a-f]{40}|\.\/\.github\/actions\/select-xcode-ios-sdk)$/u;

const text = (value) => JSON.stringify(value);
const same = (left, right) => text(left) === text(right);
/** Every mention counts, so toJSON(secrets) is found as well. */
const secretsIn = (value) =>
  [...text(value).matchAll(/\bsecrets\b[^}]*/giu)].map(([found]) =>
    found.trim()
  );

/** Lists every broken rule; an empty list means the signing keys are safe. */
function problems({ jobs, ...shared }) {
  const { permissions, on } = shared;
  const found = [];
  const rule = (holds, message) => holds || found.push(message);

  rule(secretsIn(shared).length === 0, 'no secret for every job');

  rule(same(Object.keys(on), ['workflow_dispatch']), 'started by hand only');
  const { inputs } = on.workflow_dispatch;
  rule(
    same(Object.keys(inputs), ['platform', 'build_number', 'expected_sha']) &&
      Object.values(inputs).every(({ required }) => required) &&
      same(inputs.platform.options, PLATFORMS),
    'no input chooses the app'
  );
  rule(same(permissions, { contents: 'read' }), 'read-only by default');

  const all = text(jobs);
  rule(!/id-token|mobile-deployment|MOBILE_/iu.test(all), 'no vault');
  rule(!all.includes('com.tuturuuu.app'), 'no other app');
  rule(
    !/altool|Transporter|play-beta|androidpublisher|appstoreconnect/iu.test(
      all
    ),
    'no upload to a store'
  );
  rule(!/"write"|write-all|secrets":"inherit/u.test(all), 'no write access');
  rule(
    Object.values(jobs).every(
      ({ 'timeout-minutes': minutes, uses }) => uses || minutes <= 90
    ),
    'short time limits'
  );

  rule(
    jobs.admit.if.includes("github.ref == 'refs/heads/main'") &&
      jobs.admit.if.includes("github.event_name == 'workflow_dispatch'") &&
      jobs.admit.steps.some(({ run }) => run === ADMISSION),
    'main only'
  );

  for (const [name, job] of Object.entries(jobs)) {
    if (KEYS[name]) continue;
    rule(!job.environment, `${name}: no protected environment`);
    rule(secretsIn(job).length === 0, `${name}: no secret`);
  }

  for (const platform of PLATFORMS) {
    const compile = jobs[`compile-${platform}`];
    const sign = jobs[`sign-${platform}`];
    const check = jobs[`check-${platform}`];
    const key = KEYS[`sign-${platform}`];
    rule(same(compile.needs, ['admit']), `${platform}: admitted first`);
    rule(!compile.permissions, `${platform}: compiles without extra access`);

    rule(sign.environment === 'easy-store-beta', `${platform}: environment`);
    rule(same(sign.permissions, READ), `${platform}: signs read-only`);
    rule(
      same(sign.needs, ['admit', `compile-${platform}`]),
      `${platform}: signs what this run compiled`
    );
    const names = sign.steps.map((step) => step.name);
    const signing = sign.steps.filter((step) => secretsIn(step).length > 0);
    rule(
      signing.length === 1 &&
        same(secretsIn(sign), [`secrets.${key}`]) &&
        signing[0].env[key] === `\${{ secrets.${key} }}`,
      `${platform}: one key in one step`
    );
    rule(
      signing[0]?.run ===
        `EASY_BUILD_DIR="$RUNNER_TEMP/easy" bash distribution/build-${platform}.sh sign production "$BUILD_NUMBER"`,
      `${platform}: only our script sees the key`
    );
    rule(
      signing[0]?.env.EASY_COMPILED_SHA256 ===
        `\${{ needs.compile-${platform}.outputs.sha256 }}`,
      `${platform}: hash compared`
    );
    const admission = names.indexOf(
      'Require the exact main commit and its release CI'
    );
    rule(
      sign.steps[admission]?.run === ADMISSION &&
        admission < sign.steps.indexOf(signing[0]),
      `${platform}: admitted again before signing`
    );
    rule(
      sign.steps.every(({ uses }) => !uses || SIGNING_ACTIONS.test(uses)),
      `${platform}: only known actions next to the key`
    );
    rule(
      sign.steps.every(
        ({ run }) => !run || run === ADMISSION || run === signing[0]?.run
      ),
      `${platform}: no other command next to the key`
    );

    const checked = check.steps.findIndex(({ run }) =>
      run?.includes(`distribution/verify-${platform === 'ios' ? 'ipa' : 'aab'}`)
    );
    const kept = check.steps.findIndex(
      (step) => step.with?.name === `easy-${platform}-checked`
    );
    rule(
      same(check.needs, [`sign-${platform}`]) && checked > 0 && kept > checked,
      `${platform}: checked before it is kept`
    );
  }

  const uses = Object.values(jobs).flatMap(({ steps = [] }) =>
    steps.flatMap((step) => step.uses ?? [])
  );
  rule(
    uses.every((use) => use.startsWith('./') || /@[0-9a-f]{40}$/u.test(use)),
    'actions pinned'
  );
  return found;
}

test('the EASY build keeps every signing rule', () => {
  assert.deepEqual(problems(workflow), []);
});

const step = (jobs, job, name) => {
  const found = jobs[job].steps.find((entry) => entry.name === name);
  assert.ok(found, `${job}: ${name}`);
  return found;
};

for (const [rule, change] of [
  ['started by hand only', (w) => (w.on.push = { branches: ['main'] })],
  [
    'no input chooses the app',
    (w) => (w.on.workflow_dispatch.inputs.app_id = { required: true }),
  ],
  ['read-only by default', (w) => (w.permissions.contents = 'write')],
  [
    'no vault',
    ({ jobs }) => (jobs['sign-ios'].permissions['id-token'] = 'read'),
  ],
  [
    'no vault',
    ({ jobs }) =>
      (step(jobs, 'sign-ios', 'Sign').run =
        'node scripts/mobile-deployment/with-apple-bundle.mjs easy'),
  ],
  [
    'no other app',
    ({ jobs }) => (jobs['sign-ios'].env = { ID: 'com.tuturuuu.app.mobile' }),
  ],
  [
    'no upload to a store',
    ({ jobs }) =>
      jobs['check-ios'].steps.push({ run: 'xcrun altool --upload-package' }),
  ],
  [
    'no write access',
    ({ jobs }) => (jobs['check-ios'].permissions = { contents: 'write' }),
  ],
  [
    'short time limits',
    ({ jobs }) => delete jobs['compile-ios']['timeout-minutes'],
  ],
  [
    'main only',
    ({ jobs }) =>
      (jobs.admit.if = jobs.admit.if.replace(
        "github.ref == 'refs/heads/main'",
        'true'
      )),
  ],
  [
    'compile-android: no protected environment',
    ({ jobs }) => (jobs['compile-android'].environment = 'easy-store-beta'),
  ],
  [
    'compile-ios: no secret',
    ({ jobs }) =>
      (step(jobs, 'compile-ios', 'Compile').env = {
        KEY: '${{ secrets.EASY_APPLE_DISTRIBUTION_KEY }}',
      }),
  ],
  [
    'compile-ios: no secret',
    ({ jobs }) =>
      (step(jobs, 'compile-ios', 'Compile').env = {
        ALL: '${{ toJSON(secrets) }}',
      }),
  ],
  [
    'no secret for every job',
    (w) => (w.env.KEY = '${{ secrets.EASY_ANDROID_UPLOAD_KEY }}'),
  ],
  [
    'ios: one key in one step',
    ({ jobs }) =>
      (step(jobs, 'sign-ios', 'Sign').env.OTHER = "${{ SECRETS['OTHER'] }}"),
  ],
  [
    'android: admitted first',
    ({ jobs }) => delete jobs['compile-android'].needs,
  ],
  [
    'android: compiles without extra access',
    ({ jobs }) => (jobs['compile-android'].permissions = { actions: 'read' }),
  ],
  [
    'android: environment',
    ({ jobs }) => (jobs['sign-android'].environment = 'mobile-store-beta'),
  ],
  [
    'ios: signs read-only',
    ({ jobs }) => (jobs['sign-ios'].permissions = { contents: 'read' }),
  ],
  [
    'ios: signs what this run compiled',
    ({ jobs }) => (jobs['sign-ios'].needs = ['admit']),
  ],
  [
    'ios: one key in one step',
    ({ jobs }) =>
      (step(jobs, 'sign-ios', 'Sign').env.OTHER =
        '${{ secrets.EASY_ANDROID_UPLOAD_KEY }}'),
  ],
  [
    'ios: only our script sees the key',
    ({ jobs }) => (step(jobs, 'sign-ios', 'Sign').run += ' && env'),
  ],
  [
    'android: hash compared',
    ({ jobs }) =>
      delete step(jobs, 'sign-android', 'Sign').env.EASY_COMPILED_SHA256,
  ],
  [
    'android: admitted again before signing',
    ({ jobs }) => jobs['sign-android'].steps.splice(1, 1),
  ],
  [
    'android: only known actions next to the key',
    ({ jobs }) =>
      jobs['sign-android'].steps.push({
        uses: `actions/cache@${'a'.repeat(40)}`,
      }),
  ],
  [
    'ios: no other command next to the key',
    ({ jobs }) => jobs['sign-ios'].steps.push({ run: 'bun install' }),
  ],
  [
    'android: checked before it is kept',
    ({ jobs }) => jobs['check-android'].steps.reverse(),
  ],
  [
    'actions pinned',
    ({ jobs }) => jobs['compile-ios'].steps.push({ uses: 'actions/cache@v6' }),
  ],
]) {
  test(`without the rule it turns red: ${rule}`, () => {
    const broken = structuredClone(workflow);
    change(broken);
    assert.ok(problems(broken).includes(rule), text(problems(broken)));
  });
}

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

test("no other workflow or action names EASY's environment", () => {
  const github = path.join(root, '.github');
  const naming = fs
    .readdirSync(github, { recursive: true })
    .filter((file) => /\.ya?ml$/u.test(file))
    .filter((file) =>
      /easy-store-beta/iu.test(fs.readFileSync(path.join(github, file), 'utf8'))
    );
  assert.deepEqual(naming, [path.join('workflows', FILE)]);
});

test("the Tuturuuu app's store workflow does not know EASY", () => {
  const stores = fs.readFileSync(
    path.join(root, '.github/workflows/mobile-deploy-stores.yaml'),
    'utf8'
  );
  assert.doesNotMatch(stores, /easy/iu);
});
