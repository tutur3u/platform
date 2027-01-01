const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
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
const SAMPLE = "${{ inputs.platform == 'android-sample' }}";
const STAFF =
  "${{ github.event_name == 'workflow_dispatch' && inputs.staff_sample == true }}";
const RUN_NAME =
  "EASY Parent App Build (${{ inputs.platform || 'internal' }}${{ inputs.staff_sample == true && ' staff' || '' }}${{ inputs.staff_testflight == true && ' to TestFlight' || '' }} ${{ github.run_number }})";
const CHECKED = {
  android:
    "${{ inputs.platform == 'android-sample' && 'easy-android-sample-checked' || inputs.staff_sample == true && 'easy-android-staff-checked' || 'easy-android-checked' }}",
  ios: "${{ inputs.staff_sample == true && 'easy-ios-staff-checked' || 'easy-ios-checked' }}",
};
const READ = { actions: 'read', contents: 'read' };
const ADMISSION = `node ${APP}/distribution/admit.mjs`;
const INTERNAL = 'easy-testflight-internal';
const IOS_ENV =
  "${{ (github.event_name == 'push' || github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.platform == 'ship-now') || (github.event_name == 'workflow_dispatch' && inputs.platform == 'ios' && inputs.staff_sample == true)) && 'easy-testflight-internal' || 'easy-store-beta' }}";
const TRAIN =
  "github.repository == 'tutur3u/platform' && (github.event_name == 'push' || github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.platform == 'ship-now')) && github.ref == 'refs/heads/main'";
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
    same(Object.keys(on), ['schedule', 'push', 'workflow_dispatch']) &&
      same(on.schedule, [{ cron: '30 2,6,10,14,18,22 * * *' }]) &&
      same(on.push, { branches: ['main'], paths: [APP + '/**'] }),
    'Vietnam timer, main app pushes and manual dispatch'
  );
  rule(
    shared.env.EASY_TESTFLIGHT_INTERNAL_ONLY === 'true' &&
      shared.env.EASY_OFFLINE_DEMO ===
        "${{ github.event_name != 'workflow_dispatch' || inputs.platform == 'ship-now' }}" &&
      shared.env.BUILD_NUMBER === '${{ inputs.build_number }}' &&
      jobs['compile-ios'].env.BUILD_NUMBER ===
        '${{ needs.allocate.outputs.number || inputs.build_number || github.run_number }}' &&
      jobs['sign-ios'].env.BUILD_NUMBER ===
        '${{ needs.compile-ios.outputs.number }}' &&
      jobs['check-ios'].env.BUILD_NUMBER ===
        '${{ needs.sign-ios.outputs.number }}' &&
      jobs['upload-internal'].env.BUILD_NUMBER ===
        '${{ needs.check-ios.outputs.number }}' &&
      shared.concurrency.group === '${{ github.workflow }}' &&
      shared.concurrency['cancel-in-progress'] === false &&
      shared.concurrency.queue === 'max',
    'internal builds use rising numbers'
  );
  const { inputs } = on.workflow_dispatch;
  rule(
    same(Object.keys(inputs), [
      'platform',
      'build_number',
      'expected_sha',
      'staff_sample',
      'staff_testflight',
    ]) &&
      inputs.platform.required &&
      inputs.platform.default === 'ship-now' &&
      !inputs.build_number.required &&
      !inputs.expected_sha.required &&
      same(inputs.platform.options, [
        'ship-now',
        'android',
        'android-sample',
        'ios',
      ]),
    'no input chooses the app'
  );
  rule(
    inputs.staff_sample.type === 'boolean' &&
      inputs.staff_sample.default === false &&
      !inputs.staff_sample.required &&
      shared.env.EASY_STAFF_SAMPLE === STAFF &&
      // Set once, so every script expects the app that was compiled.
      !text(jobs).includes('EASY_STAFF_SAMPLE') &&
      !text(jobs).includes('EASY_TESTFLIGHT_INTERNAL_ONLY'),
    'the sample family is asked for by hand and stays internal'
  );
  rule(
    shared['run-name'] === RUN_NAME,
    'the run says which app waits for approval'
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

  for (const [job, artifact, script, file] of [
    [
      'compile-ios',
      'easy-ios-unsigned',
      'build-ios.sh compile',
      'unsigned.tar.gz',
    ],
    [
      'compile-simulator',
      'easy-ios-simulator',
      'build-simulator.sh',
      'simulator.tar.gz',
    ],
  ]) {
    const steps = jobs[job].steps;
    const [compile, archive] = steps.slice(-2);
    rule(
      compile?.id === 'compile' &&
        !compile.if &&
        !compile['continue-on-error'] &&
        compile.run?.includes(
          `bash distribution/${script} production "$BUILD_NUMBER"\nfile="$EASY_BUILD_DIR/ios-production-$BUILD_NUMBER/${file}"`
        ) &&
        archive?.uses === jobs.receipt.steps.at(-1).uses &&
        archive.with?.name === artifact &&
        archive.with?.['if-no-files-found'] === 'error' &&
        !archive.if &&
        !archive['continue-on-error'] &&
        !steps.some(({ uses }) => uses?.startsWith('actions/cache')),
      'archive before mandatory iOS launch'
    );
  }
  const sim = jobs['compile-simulator'];
  const proof = jobs['launch-ios'];
  const { validLaunch } = require('./easy-launch-guard');
  rule(
    same(sim.needs, jobs['compile-ios'].needs) &&
      sim.if === jobs['compile-ios'].if &&
      same(proof.needs, ['compile-ios', 'compile-simulator']) &&
      proof.if ===
        "${{ !cancelled() && needs.compile-ios.result == 'success' && needs.compile-simulator.result == 'success' }}" &&
      !proof['continue-on-error'] &&
      !sim.permissions &&
      !proof.permissions &&
      validLaunch(proof),
    'archive before mandatory iOS launch'
  );
  const alloc = jobs.allocate;
  rule(
    alloc.if === TRAIN + " && needs.admit.outputs.main_head != ''" &&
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
  rule(
    jobs.changes.steps[1].run === `node ${APP}/distribution/train.mjs` &&
      jobs.changes.outputs.changed === '${{ steps.plan.outputs.changed }}' &&
      PLATFORMS.every(
        (platform) =>
          !jobs[`compile-${platform}`].if.includes(
            "github.event_name == 'push'"
          ) &&
          jobs[`compile-${platform}`].if.includes(
            "needs.changes.outputs.changed == 'true'"
          )
      ),
    'no compilation for an empty train'
  );
  rule(
    jobs.receipt.if ===
      "${{ !cancelled() && needs.upload-internal.outputs.delivered == 'success' }}" &&
      same(jobs.receipt.needs, ['admit', 'check-ios', 'upload-internal']) &&
      jobs.receipt.steps.at(-1).with.name ===
        'easy-ios-receipt-${{ needs.check-ios.outputs.number }}' &&
      jobs['upload-internal'].name ===
        'EASY TestFlight ${{ needs.check-ios.outputs.number }} ${{ github.sha }}',
    'receipt follows successful upload'
  );
  const upload = jobs['upload-internal'];
  const last = upload.steps.at(-1);
  rule(
    upload.if ===
      "!cancelled() && needs.admit.result == 'success' && needs.check-ios.result == 'success' && " +
        TRAIN &&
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
    upload.steps.length === 7 &&
      upload.steps[4].run === `node ${APP}/distribution/train.mjs --attempt` &&
      upload.steps[5].id === 'attempt' &&
      upload.steps[5].uses === jobs.receipt.steps.at(-1).uses &&
      upload.steps[5].with.name ===
        'easy-ios-attempt-${{ needs.check-ios.outputs.number }}' &&
      upload.steps[5].with['if-no-files-found'] === 'error' &&
      !upload.steps[5].with.overwrite &&
      last.if ===
        "steps.current.outputs.ready == 'true' && steps.attempt.outcome == 'success' && steps.attempt.outputs.artifact-id != ''" &&
      upload.steps[0].with?.ref === '${{ github.sha }}' &&
      upload.steps[1].run === ADMISSION &&
      upload.steps[3].with?.name === 'easy-ios-checked' &&
      upload.steps.every(({ uses, run }, index) =>
        index === 1 || index === 4 || index === 6
          ? !uses
          : !run && SIGNING_ACTIONS.test(uses)
      ) &&
      last.run ===
        `bash ${APP}/distribution/upload-internal.sh "$RUNNER_TEMP/easy/easy-$BUILD_NUMBER.ipa" "$BUILD_NUMBER" sample`,
    'only the upload script sees the upload key'
  );
  rule(
    jobs['sign-android'].if ===
      "!cancelled() && needs.admit.result == 'success' && needs.compile-android.result == 'success' && github.event_name == 'workflow_dispatch' && (inputs.platform == 'android' || inputs.platform == 'android-sample')" &&
      jobs['check-android'].if ===
        "!cancelled() && needs.sign-android.result == 'success' && github.event_name == 'workflow_dispatch' && (inputs.platform == 'android' || inputs.platform == 'android-sample')" &&
      jobs['sign-ios'].if ===
        "!cancelled() && needs.admit.result == 'success' && needs.compile-ios.result == 'success' && needs.launch-ios.result == 'success' && (" +
          TRAIN +
          " || (github.event_name == 'workflow_dispatch' && inputs.platform == 'ios' && github.ref == 'refs/heads/main' && github.repository == 'tutur3u/platform' && (inputs.staff_sample != true || (needs.approve-staff.result == 'success' && github.run_attempt == 1))))" &&
      jobs['check-ios'].if ===
        "${{ !cancelled() && needs.sign-ios.result == 'success' && needs.launch-ios.result == 'success' }}" &&
      jobs['google-beta'].if === '${{ false }}' &&
      jobs['google-beta'].steps.at(-1).run === 'exit 1',
    'no automatic store signing'
  );
  const checking = jobs['check-android'].steps.filter(
    ({ env }) => env?.EASY_ANDROID_SAMPLE
  );
  rule(
    jobs['compile-android'].env.EASY_ANDROID_SAMPLE === SAMPLE &&
      checking.length === 1 &&
      checking[0].env.EASY_ANDROID_SAMPLE === SAMPLE &&
      checking[0].run.includes('distribution/verify-aab.sh') &&
      step(jobs, 'sign-android', 'Sign').env.EASY_ANDROID_SAMPLE === SAMPLE &&
      jobs['check-ios'].env.FILE ===
        "${{ inputs.staff_sample == true && 'easy-staff' || 'easy' }}-${{ needs.sign-ios.outputs.number }}.ipa" &&
      jobs['check-ios'].steps.at(-1).with?.path ===
        '${{ runner.temp }}/easy/${{ env.FILE }}' &&
      jobs['check-android'].env.FILE ===
        "${{ inputs.platform == 'android-sample' && 'easy-sample' || inputs.staff_sample == true && 'easy-staff' || 'easy' }}-${{ inputs.build_number }}.aab",
    'the check expects the app that was compiled'
  );
  for (const [name, job] of Object.entries(jobs)) {
    if (!['compile-ios', 'compile-simulator'].includes(name))
      rule(!text(job).includes('actions/cache'), 'no release cache');
    // easy-staff-upload.test.js has the rules of the staff approval and upload.
    if (
      ['upload-internal', 'upload-staff', 'approve-staff', 'allocate'].includes(
        name
      )
    )
      continue;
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
      same(compile.needs, ['admit', 'allocate', 'changes']),
      `${platform}: admitted first`
    );
    rule(!compile.permissions, `${platform}: compiles without extra access`);

    rule(
      sign.environment === (platform === 'ios' ? IOS_ENV : 'easy-store-beta'),
      `${platform}: environment`
    );
    rule(same(sign.permissions, READ), `${platform}: signs read-only`);
    rule(
      same(sign.needs, [
        'admit',
        `compile-${platform}`,
        ...(platform === 'ios' ? ['launch-ios', 'approve-staff'] : []),
      ]),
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
      (step) => step.with?.name === CHECKED[platform]
    );
    rule(
      same(check.needs, [
        `sign-${platform}`,
        ...(platform === 'ios' ? ['launch-ios'] : []),
      ]) &&
        checked > 0 &&
        kept > checked &&
        (platform !== 'ios' ||
          (check.steps[checked].env.TESTED_SHA ===
            '${{ needs.launch-ios.outputs.tested_sha }}' &&
            check.steps[checked].run.includes(
              'bash distribution/verify-ipa.sh "$file" production "$BUILD_NUMBER" "${TESTED_SHA:?}"'
            ))),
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
  ...['compile-ios', 'compile-simulator'].flatMap((job) => [
    [
      'archive before mandatory iOS launch',
      ({ jobs }) => {
        jobs[job].steps.at(-1).if = 'success()';
      },
    ],
    [
      'archive before mandatory iOS launch',
      ({ jobs }) => {
        jobs[job].steps.at(-2)['continue-on-error'] = true;
      },
    ],
    [
      'archive before mandatory iOS launch',
      ({ jobs }) => {
        jobs[job].steps.unshift({
          uses: `actions/cache/restore@${'a'.repeat(40)}`,
        });
      },
    ],
  ]),
  [
    'archive before mandatory iOS launch',
    ({ jobs }) => {
      const steps = jobs['compile-ios'].steps;
      steps.splice(-2, 2, ...steps.slice(-2).reverse());
    },
  ],
  [
    'archive before mandatory iOS launch',
    ({ jobs }) => {
      step(jobs, 'launch-ios', 'Verify iOS release launch')[
        'continue-on-error'
      ] = true;
    },
  ],
  [
    'ios: checked before it is kept',
    ({ jobs }) =>
      delete step(
        jobs,
        'check-ios',
        'Compare the app with what was meant to be built'
      ).env.TESTED_SHA,
  ],
  [
    'no release cache',
    ({ jobs }) =>
      jobs['sign-ios'].steps.push({ uses: 'actions/cache@' + 'a'.repeat(40) }),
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
  [
    'Vietnam timer, main app pushes and manual dispatch',
    (w) => (w.on.pull_request = {}),
  ],
  [
    'Vietnam timer, main app pushes and manual dispatch',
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
  [
    'no compilation for an empty train',
    ({ jobs }) => (jobs.changes.steps[1].run = 'env'),
  ],
  [
    'receipt follows successful upload',
    ({ jobs }) => (jobs.receipt.needs = ['admit']),
  ],
  [
    'internal builds use rising numbers',
    (w) => (w.concurrency['cancel-in-progress'] = true),
  ],
  ['no automatic store signing', ({ jobs }) => delete jobs['sign-ios'].if],
  ['no automatic store signing', ({ jobs }) => (jobs['google-beta'].if = true)],
  ['no automatic store signing', ({ jobs }) => delete jobs['check-android'].if],
  [
    'no automatic store signing',
    ({ jobs }) => {
      jobs['sign-android'].if =
        "github.event_name == 'workflow_dispatch' && inputs.platform == 'android'";
    },
  ],
  ['no automatic store signing', ({ jobs }) => delete jobs['sign-android'].if],
  [
    'the check expects the app that was compiled',
    ({ jobs }) => delete jobs['compile-android'].env.EASY_ANDROID_SAMPLE,
  ],
  [
    'the check expects the app that was compiled',
    ({ jobs }) =>
      delete step(jobs, 'sign-android', 'Sign').env.EASY_ANDROID_SAMPLE,
  ],
  [
    'the check expects the app that was compiled',
    ({ jobs }) => (jobs['check-ios'].env.FILE = 'easy.ipa'),
  ],
  [
    'the check expects the app that was compiled',
    ({ jobs }) => {
      for (const { env } of jobs['check-android'].steps)
        if (env) delete env.EASY_ANDROID_SAMPLE;
    },
  ],
  [
    'no input chooses the app',
    (w) => (w.on.workflow_dispatch.inputs.app_id = { required: true }),
  ],
  ...[
    (w) => (w.on.workflow_dispatch.inputs.staff_sample.default = true),
    (w) => (w.env.EASY_STAFF_SAMPLE = 'true'),
    (w) => delete w.env.EASY_STAFF_SAMPLE,
    ({ jobs }) => (jobs['check-android'].env.EASY_STAFF_SAMPLE = 'true'),
    ({ jobs }) =>
      (jobs['compile-ios'].env.EASY_TESTFLIGHT_INTERNAL_ONLY = 'false'),
  ].map((change) => [
    'the sample family is asked for by hand and stays internal',
    change,
  ]),
  [
    'the run says which app waits for approval',
    (w) => (w['run-name'] = w['run-name'].replace("' staff'", "''")),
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
  for (const binding of ['', 'b'.repeat(40) + ':chore/reviewed'])
    assert.equal(
      admit({ EASY_OFFLINE_DEMO: 'true', EASY_REVIEWED_BRANCH: binding }),
      head
    );
  for (const binding of [
    'invalid',
    head + ':',
    head + ':main',
    'b'.repeat(40) + ':bad..ref',
    head + ':wrong:name',
  ])
    assert.throws(() =>
      admit({ EASY_OFFLINE_DEMO: 'true', EASY_REVIEWED_BRANCH: binding })
    );
  assert.equal(admit({ GITHUB_EVENT_NAME: 'schedule' }), head);
  assert.equal(
    admit({
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      EASY_OFFLINE_DEMO: 'true',
    }),
    head
  );
  assert.throws(() =>
    admit({
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      EASY_OFFLINE_DEMO: 'false',
    })
  );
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

test('reviewed dispatch requires exact main revision, branch, origin and workflow', async () => {
  const { reviewedRun } =
    await import('../../apps/easy-learning-center-react-native/distribution/branch-ci.mjs');
  const head = 'a'.repeat(40);
  const workflow = 'security-checks.yaml';
  const repository = { full_name: 'tutur3u/platform' };
  const run = {
    head_sha: head,
    head_branch: 'chore/checked',
    event: 'workflow_dispatch',
    repository,
    head_repository: repository,
    path: '.github/workflows/' + workflow,
    run_number: 10,
    run_attempt: 1,
  };
  const pick = (patch) =>
    reviewedRun(
      { workflow_runs: [{ ...run, ...patch }] },
      head,
      workflow,
      head + ':chore/checked'
    );
  assert.deepEqual(pick({}), run);
  for (const patch of [
    { head_sha: 'b'.repeat(40) },
    { head_branch: 'main' },
    { event: 'push' },
    { path: 'other' },
    { head_repository: { full_name: 'fork/platform' } },
  ])
    assert.equal(pick(patch), undefined);
});

test('reviewed Security requires all scanners and an exact known blocker set or subset', async () => {
  const { verifyBranch, baselineIds, knownRegister } =
    await import('../../apps/easy-learning-center-react-native/distribution/branch-ci.mjs');
  const { createHash } = require('node:crypto');
  const workflow = 'security-checks.yaml';
  const run = {
    id: 123,
    head_sha: 'a'.repeat(40),
    run_attempt: 1,
    status: 'completed',
    conclusion: 'failure',
  };
  const register = {
    format: 'tuturuuu-security-register/v1',
    sha: run.head_sha,
    coverage: [
      'bun-audit',
      'gitleaks',
      'code-scanning',
      'risk-acceptances',
    ].map((source) => ({ source, status: 'scanned' })),
    blockers: ['known-0'],
  };
  const approved = JSON.stringify(
    Array.from({ length: 8 }, (_, n) =>
      createHash('sha256')
        .update('known-' + n)
        .digest('hex')
    )
  );
  const jobs = [
    'Resolve security scope',
    'Workflow trust boundaries',
    'Dependency audit',
    'Secret scan',
  ].map((name) => ({ name, status: 'completed', conclusion: 'success' }));
  jobs.push({
    name: 'Findings register',
    status: 'completed',
    conclusion: 'failure',
    steps: [
      { name: 'Build findings register', conclusion: 'failure' },
      { name: 'Keep redacted findings register', conclusion: 'success' },
    ],
  });
  const check = (patch = {}) =>
    verifyBranch(
      workflow,
      run,
      () => ({ jobs, total_count: jobs.length }),
      approved,
      () => ({ ...register, ...patch })
    );
  const hashes = JSON.parse(approved).sort();
  const pin = createHash('sha256').update(JSON.stringify(hashes)).digest('hex');
  const ids = baselineIds(approved, pin);
  knownRegister(register, run.head_sha, ids);
  for (const replacement of [
    true,
    null,
    'a'.repeat(64),
    hashes[0],
    'invalid',
  ]) {
    const changed = JSON.stringify([...hashes.slice(0, 7), replacement]);
    assert.throws(() => baselineIds(changed, pin));
  }
  for (const patch of [
    { blockers: ['known-0', 'unknown'] },
    { sha: 'b'.repeat(40) },
    { blockers: [] },
    { coverage: [] },
    {
      coverage: register.coverage.filter(
        (row) => row.source !== 'code-scanning'
      ),
    },
  ])
    assert.throws(() =>
      knownRegister({ ...register, ...patch }, run.head_sha, ids)
    );
  // Even a matching subset of a caller-chosen list fails the production pin.
  assert.throws(() => check(), /Unexpected register baseline/u);
  run.conclusion = 'success';
  jobs.at(-1).conclusion = 'success';
  verifyBranch(
    workflow,
    run,
    () => ({ jobs, total_count: jobs.length }),
    undefined
  );
  jobs[0].conclusion = 'failure';
  assert.throws(() => check());
  jobs.shift();
  assert.throws(() => check());
});
