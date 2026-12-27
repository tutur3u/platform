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
const ADMISSION = `node ${APP}/distribution/admit.mjs`;
const INTERNAL = 'easy-testflight-internal';
const IOS_ENV =
  "${{ github.event_name == 'push' && 'easy-testflight-internal' || 'easy-store-beta' }}";
const PUSH =
  "github.repository == 'tutur3u/platform' && github.event_name == 'push' && github.ref == 'refs/heads/main'";
const PUBLIC = `[[ "$CERTIFICATE" =~ ^[A-Za-z0-9+/=]+$ && "$TEAM" = 8H6TTBD6T8 ]] || exit 1
echo "certificate=$CERTIFICATE" >> "$GITHUB_OUTPUT"
echo "team=$TEAM" >> "$GITHUB_OUTPUT"`;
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

  rule(
    same(Object.keys(on), ['push', 'workflow_dispatch']) &&
      same(on.push, { branches: ['main'], paths: [APP + '/**'] }),
    'only main app pushes and manual dispatch'
  );
  rule(
    shared.env.EASY_TESTFLIGHT_INTERNAL_ONLY === 'true' &&
      shared.env.EASY_OFFLINE_DEMO === "${{ github.event_name == 'push' }}" &&
      shared.env.BUILD_NUMBER === '${{ inputs.build_number }}' &&
      jobs['compile-ios'].env.BUILD_NUMBER ===
        '${{ inputs.build_number || needs.allocate.outputs.number }}' &&
      jobs['sign-ios'].env.BUILD_NUMBER ===
        '${{ needs.compile-ios.outputs.number }}' &&
      jobs['check-ios'].env.BUILD_NUMBER ===
        '${{ needs.sign-ios.outputs.number }}' &&
      jobs['upload-internal'].env.BUILD_NUMBER ===
        '${{ needs.check-ios.outputs.number }}' &&
      shared.concurrency.queue === 'max',
    'internal builds use rising numbers'
  );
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
      jobs.admit.steps.some(({ run }) => run === ADMISSION + ' --wait'),
    'main only'
  );

  const iosCompile = jobs['compile-ios'].steps.find(
    ({ id }) => id === 'compile'
  );
  rule(
    iosCompile?.run?.includes(
      'bash distribution/build-ios.sh compile production "$BUILD_NUMBER"\n' +
        'bash distribution/launch-release.sh production "$BUILD_NUMBER"\n' +
        'file="$EASY_BUILD_DIR/ios-production-$BUILD_NUMBER/unsigned.tar.gz"'
    ),
    'release launch before iOS handoff'
  );
  const alloc = jobs.allocate;
  rule(
    alloc.if === PUSH &&
      same(alloc.needs, ['admit']) &&
      alloc.environment === INTERNAL &&
      same(alloc.permissions, { contents: 'read' }) &&
      alloc.steps.length === 2 &&
      alloc.steps[0].uses === jobs.admit.steps[0].uses &&
      alloc.steps[0].with?.ref === '${{ github.sha }}' &&
      alloc.steps[0].with?.['persist-credentials'] === false &&
      same(secretsIn(alloc), ['secrets.EASY_ASC_PRIVATE_KEY']) &&
      alloc.steps[1].env?.EASY_ASC_PRIVATE_KEY ===
        '${{ secrets.EASY_ASC_PRIVATE_KEY }}' &&
      alloc.steps[1].run ===
        `node ${APP}/distribution/asc-internal.mjs --next >> "$GITHUB_OUTPUT"`,
    'only Apple allocates internal numbers'
  );
  const upload = jobs['upload-internal'];
  const last = upload.steps.at(-1);
  rule(
    upload.if === PUSH &&
      upload.environment === INTERNAL &&
      same(upload.needs, ['admit', 'check-ios']) &&
      same(upload.permissions, READ),
    'only checked main builds upload'
  );
  rule(
    same(secretsIn(upload), ['secrets.EASY_ASC_PRIVATE_KEY']) &&
      last.env?.EASY_ASC_PRIVATE_KEY ===
        '${{ secrets.EASY_ASC_PRIVATE_KEY }}' &&
      last.env?.EASY_CHECKED_SHA256 === '${{ needs.check-ios.outputs.sha256 }}',
    'upload key isolated'
  );
  rule(
    upload.steps.length === 5 &&
      upload.steps[0].with?.ref === '${{ github.sha }}' &&
      upload.steps[1].run === ADMISSION &&
      upload.steps[3].with?.name === 'easy-ios-checked' &&
      upload.steps.every(({ uses, run }, index) =>
        index === 1 || index === 4 ? !uses : !run && SIGNING_ACTIONS.test(uses)
      ) &&
      last.run ===
        `bash ${APP}/distribution/upload-internal.sh "$RUNNER_TEMP/easy/easy-$BUILD_NUMBER.ipa" "$BUILD_NUMBER"`,
    'only the upload script sees the upload key'
  );
  rule(
    jobs['sign-android'].if === "github.event_name == 'workflow_dispatch'",
    'no automatic store signing'
  );
  for (const [name, job] of Object.entries(jobs)) {
    if (name === 'upload-internal' || name === 'allocate') continue;
    if (KEYS[name]) continue;
    rule(!job.environment, `${name}: no protected environment`);
    rule(secretsIn(job).length === 0, `${name}: no secret`);
  }

  for (const platform of PLATFORMS) {
    const compile = jobs[`compile-${platform}`];
    const sign = jobs[`sign-${platform}`];
    const check = jobs[`check-${platform}`];
    const key = KEYS[`sign-${platform}`];
    rule(
      same(compile.needs, ['admit', 'allocate']),
      `${platform}: admitted first`
    );
    rule(!compile.permissions, `${platform}: compiles without extra access`);

    rule(
      sign.environment === (platform === 'ios' ? IOS_ENV : 'easy-store-beta'),
      `${platform}: environment`
    );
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
        ({ run }) =>
          !run ||
          run === ADMISSION ||
          run === signing[0]?.run ||
          (platform === 'ios' && run.trim() === PUBLIC)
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
  [
    'release launch before iOS handoff',
    ({ jobs }) => {
      const compile = step(jobs, 'compile-ios', 'Compile');
      compile.run = compile.run.replace('launch-release.sh', 'skip.sh');
    },
  ],
  [
    'only Apple allocates internal numbers',
    ({ jobs }) => (jobs.allocate.steps[1].run = 'env'),
  ],
  [
    'only Apple allocates internal numbers',
    ({ jobs }) => delete jobs.allocate.if,
  ],
  [
    'internal builds use rising numbers',
    ({ jobs }) => (jobs['upload-internal'].env.BUILD_NUMBER = '1'),
  ],
  ['only main app pushes and manual dispatch', (w) => (w.on.pull_request = {})],
  [
    'only main app pushes and manual dispatch',
    (w) => w.on.push.branches.push('other'),
  ],
  [
    'internal builds use rising numbers',
    (w) => (w.env.EASY_TESTFLIGHT_INTERNAL_ONLY = 'false'),
  ],
  [
    'only checked main builds upload',
    ({ jobs }) => delete jobs['upload-internal'].if,
  ],
  [
    'only checked main builds upload',
    ({ jobs }) => (jobs['upload-internal'].needs = ['sign-ios']),
  ],
  [
    'upload key isolated',
    ({ jobs }) =>
      delete jobs['upload-internal'].steps.at(-1).env.EASY_CHECKED_SHA256,
  ],
  [
    'only the upload script sees the upload key',
    ({ jobs }) => (jobs['upload-internal'].steps.at(-1).run += ' && env'),
  ],
  ['no automatic store signing', ({ jobs }) => delete jobs['sign-android'].if],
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
      /easy-store-beta|easy-testflight-internal/iu.test(
        fs.readFileSync(path.join(github, file), 'utf8')
      )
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

test('admission refuses forks, other refs, stale CI and substituted source', async () => {
  const { admitPush } =
    await import('../../apps/easy-learning-center-react-native/distribution/admit.mjs');
  const head = 'a'.repeat(40);
  const repository = { full_name: 'tutur3u/platform' };
  const env = {
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: head,
    SOURCE_SHA: head,
    GITHUB_REPOSITORY: repository.full_name,
  };
  const run = {
    id: 1,
    run_attempt: 1,
    run_number: 1,
    head_sha: head,
    head_branch: 'main',
    event: 'push',
    repository,
    head_repository: repository,
    status: 'completed',
    conclusion: 'success',
  };
  const gh = ([, url]) =>
    url.includes('/git/ref/')
      ? { ref: env.GITHUB_REF, object: { sha: head } }
      : { workflow_runs: [run] };
  const verify = () => new Proxy({}, { get: () => ({ source: head }) });
  const admit = (overrides = {}, checks = verify) =>
    admitPush({ ...env, ...overrides }, head, gh, undefined, checks);
  assert.equal(admit(), head);
  for (const change of [
    { GITHUB_REPOSITORY: 'fork/platform' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_REF: 'refs/tags/main' },
    { SOURCE_SHA: 'b'.repeat(40) },
  ])
    assert.throws(() => admit(change));
  assert.throws(() => admit({}, () => ({})));
  run.conclusion = 'failure';
  assert.throws(() => admit());
  run.conclusion = 'success';
  run.head_repository = { full_name: 'fork/platform' };
  assert.throws(() => admit());
});

test('Apple build numbers reject unrecognized versions and include all previous builds', async () => {
  const { nextBuild } =
    await import('../../apps/easy-learning-center-react-native/distribution/asc-internal.mjs');
  assert.equal(nextBuild([]), '2');
  assert.equal(nextBuild(['2', '41', '7']), '42');
  assert.throws(() => nextBuild(['1.3']));
  assert.throws(() => nextBuild(['999999999']));
});

test('the signed bundle and copied IPA both require the Xcode internal-only boolean', () => {
  for (const name of ['verify-ipa.sh', 'upload-internal.sh']) {
    const contents = fs.readFileSync(
      path.join(root, APP, 'distribution', name),
      'utf8'
    );
    assert.match(
      contents,
      /plutil -extract TFInternalTestingOnly raw -expect bool -o -/u
    );
    assert.doesNotMatch(contents, /DTXcodeBuildDistribution/u);
  }
});

test('internal delivery binds the complete approved tester set regardless of order', async () => {
  const { audienceBinding } =
    await import('../../apps/easy-learning-center-react-native/distribution/asc-internal.mjs');
  const { createHash } = require('node:crypto');
  const digest = (value) => createHash('sha256').update(value).digest('hex');
  const members = (...ids) => ids.map((id) => ({ id }));
  const binding = (...ids) => audienceBinding('group', members(...ids));
  assert.equal(binding('a'), digest('group:a'));
  assert.equal(binding('b', 'a'), digest('group:a:b'));
  assert.equal(binding('c', 'a', 'b'), binding('b', 'c', 'a'));
  assert.notEqual(binding('a', 'b'), binding('a', 'c'));
  assert.notEqual(binding('a', 'b'), binding('a'));
  assert.notEqual(
    binding('a', 'b'),
    audienceBinding('other', members('a', 'b'))
  );
  for (const ids of [
    [],
    ['a', 'a'],
    ['a:b'],
    [''],
    [undefined],
    ['a', 'b', 'c', 'd'],
  ]) {
    assert.throws(() => binding(...ids));
  }
});
