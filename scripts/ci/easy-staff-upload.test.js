// Which iPhone apps reach TestFlight, and how. Made-up files and answers only.
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
  evaluate,
  file,
  ios,
  jobs,
  runs,
  shipNow,
} = require('./easy-job-graph');

const APP = 'apps/easy-learning-center-react-native';
const root = path.resolve(__dirname, '../..');
const distribution = path.join(root, APP, 'distribution');
const staff = {
  ...file,
  platform: 'ios',
  staff_sample: true,
  staff_testflight: true,
};
const delivery = ['upload-staff', 'receipt-staff'];
const signed = ios.toSpliced(ios.indexOf('sign-ios'), 0, 'approve-staff');

test('only a staff iPhone run with its own switch reaches the staff upload', () => {
  const ran = (inputs, event = 'workflow_dispatch') => runs(event, inputs);
  assert.deepEqual(ran(staff), [...signed, ...delivery]);
  for (const [event, inputs] of [
    ['push', {}],
    ['schedule', {}],
    ['workflow_dispatch', shipNow],
    ['workflow_dispatch', { ...staff, staff_testflight: false }],
    ['workflow_dispatch', { ...staff, staff_testflight: undefined }],
    ['workflow_dispatch', { ...staff, staff_sample: false }],
    ['workflow_dispatch', { ...staff, build_number: '' }],
    ['workflow_dispatch', { ...staff, expected_sha: 'b'.repeat(40) }],
    ['workflow_dispatch', { ...staff, platform: 'android' }],
    ['workflow_dispatch', { ...staff, platform: 'android-sample' }],
    ['workflow_dispatch', { ...shipNow, ...staff, platform: 'ship-now' }],
    [
      'workflow_dispatch',
      { ...shipNow, staff_sample: true, staff_testflight: true },
    ],
  ])
    for (const job of delivery)
      assert.ok(!ran(inputs, event).includes(job), JSON.stringify(inputs));
  // The switch on any other app stops the run before it builds.
  for (const wrong of [
    { staff_sample: false },
    { platform: 'android' },
    { platform: 'ship-now', build_number: '', expected_sha: '' },
  ])
    assert.deepEqual(ran({ ...staff, ...wrong }), ['check-ci']);
  for (const name of signed)
    assert.ok(
      !runs('workflow_dispatch', staff, { fail: [name] }).includes(delivery[0])
    );
});

/** The staff upload differs from the automatic one in these points only. */
function expected(all) {
  const upload = structuredClone(all['upload-internal']);
  const number = '${{ needs.check-ios.outputs.number }}';
  upload.name = `EASY staff TestFlight ${number} \${{ github.sha }}`;
  upload.if =
    "!cancelled() && needs.admit.result == 'success' && needs.check-ios.result == 'success' && needs.approve-staff.result == 'success' && github.run_attempt == 1 && github.repository == 'tutur3u/platform' && github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch' && inputs.platform == 'ios' && inputs.staff_sample == true && inputs.staff_testflight == true && inputs.expected_sha == github.sha && inputs.build_number != ''";
  upload.needs = ['admit', 'approve-staff', 'check-ios'];
  const [, admit, , take, current, reserve, send] = upload.steps;
  admit.env.SOURCE_SHA = '${{ inputs.expected_sha }}';
  take.name = 'Take the checked staff app of this run';
  take.with.name = 'easy-ios-staff-checked';
  delete current.env.EASY_RELEASE_HOLD;
  current.env.EASY_STAFF_TESTFLIGHT = '${{ inputs.staff_testflight == true }}';
  current.run = `node ${APP}/distribution/train.mjs --staff-attempt`;
  reserve.with.name = `easy-ios-staff-attempt-${number}`;
  send.name = 'Upload the staff app to internal TestFlight';
  send.run = `bash ${APP}/distribution/upload-internal.sh "$RUNNER_TEMP/easy/easy-staff-$BUILD_NUMBER.ipa" "$BUILD_NUMBER" staff`;

  const receipt = structuredClone(all.receipt);
  receipt.if =
    "${{ !cancelled() && needs.upload-staff.outputs.delivered == 'success' }}";
  receipt.needs = ['check-ios', 'upload-staff'];
  receipt.steps[1].name =
    'Index the successful staff upload by Apple build number';
  receipt.steps[1].with.name = `easy-ios-staff-receipt-${number}`;
  return { 'upload-staff': upload, 'receipt-staff': receipt };
}

test('the staff upload has the steps, access and key of the automatic one', () => {
  const same = (all) => {
    for (const [name, job] of Object.entries(expected(all)))
      assert.deepEqual(all[name], job);
  };
  same(jobs);
  for (const change of [
    (job) => job.steps.splice(2, 0, { run: 'bun install' }),
    (job) => (job.steps[3].with.name = 'easy-ios-checked'),
    (job) => (job.steps[3].with['run-id'] = '1'),
    (job) => delete job.steps.at(-1).env.EASY_CHECKED_SHA256,
    (job) => (job.env.KEY = '${{ secrets.EASY_ASC_PRIVATE_KEY }}'),
    (job) => (job.permissions.contents = 'write'),
    (job) => job.steps.splice(5, 1),
  ]) {
    const all = structuredClone(jobs);
    change(all['upload-staff']);
    assert.throws(() => same(all));
  }
});

test('the staff app is signed only after its approval, once', () => {
  const inputs = { ...staff, staff_testflight: false };
  assert.deepEqual(runs('workflow_dispatch', inputs), signed);
  // A refused, cancelled or skipped approval, and every repeat of the run.
  for (const options of [{ fail: ['approve-staff'] }, { attempt: 2 }]) {
    const ran = runs('workflow_dispatch', staff, options);
    for (const job of ['sign-ios', 'check-ios', ...delivery])
      assert.ok(!ran.includes(job), job);
  }
  // Nobody is asked before the app has compiled and started.
  for (const name of ['compile-ios', 'compile-simulator', 'launch-ios'])
    assert.ok(
      !runs('workflow_dispatch', staff, { fail: [name] }).includes(
        'approve-staff'
      )
    );
  for (const [event, other] of [
    ['push', {}],
    ['schedule', {}],
    ['workflow_dispatch', shipNow],
    ['workflow_dispatch', { ...file, platform: 'ios' }],
  ])
    assert.ok(!runs(event, other).includes('approve-staff'));
});

test('the approval names what is signed and holds nothing itself', () => {
  assert.deepEqual(jobs['approve-staff'], {
    name: "Approve staff app ${{ needs.compile-ios.outputs.number }} ${{ inputs.staff_testflight == true && 'to TestFlight' || 'as a file' }}, commit ${{ github.sha }}, SHA-256 ${{ needs.compile-ios.outputs.sha256 }}",
    if: "!cancelled() && needs.admit.result == 'success' && needs.compile-ios.result == 'success' && needs.launch-ios.result == 'success' && github.repository == 'tutur3u/platform' && github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch' && inputs.platform == 'ios' && inputs.staff_sample == true && github.run_attempt == 1",
    needs: ['admit', 'compile-ios', 'launch-ios'],
    'runs-on': 'ubuntu-latest',
    'timeout-minutes': 5,
    environment: 'easy-staff-approval',
    permissions: {},
    steps: [
      {
        name: 'Record what was approved',
        env: {
          BUILD_NUMBER: '${{ needs.compile-ios.outputs.number }}',
          COMPILED_SHA256: '${{ needs.compile-ios.outputs.sha256 }}',
        },
        run: 'echo "Approved staff app $BUILD_NUMBER, commit $GITHUB_SHA, unsigned SHA-256 $COMPILED_SHA256" >> "$GITHUB_STEP_SUMMARY"',
      },
    ],
  });
});

test('only automatic and staff iPhone runs sign with the TestFlight key', () => {
  const chosen = (event_name, inputs = {}) =>
    evaluate(jobs['sign-ios'].environment, {
      github: { event_name },
      inputs,
    });
  const key = 'easy-testflight-internal';
  for (const event of ['push', 'schedule']) assert.equal(chosen(event), key);
  assert.equal(chosen('workflow_dispatch', shipNow), key);
  assert.equal(chosen('workflow_dispatch', staff), key);
  for (const inputs of [
    { ...staff, staff_sample: false },
    { ...staff, platform: 'android' },
    { ...file, platform: 'ios' },
  ])
    assert.equal(chosen('workflow_dispatch', inputs), 'easy-store-beta');
});

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easy-staff-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.mkdirSync(path.join(dir, 'bin'));
  const tool = (name, code) =>
    fs.writeFileSync(path.join(dir, 'bin', name), code, { mode: 0o755 });
  return { dir, tool };
}

const { baseId, flavors } = require(path.join(distribution, 'identity.json'));
const { version } = require(path.join(root, APP, 'package.json'));
const family = 'EASY_OFFLINE_FAMILY_V1 parent@example.test ';
const signIn = '/api/v1/auth/ ';
const apps = {
  sample: { code: family, extra: {} },
  staff: {
    code: family + signIn,
    extra: { ...flavors.production.publicConfig, staffSample: true },
  },
  connected: { code: signIn, extra: flavors.production.publicConfig },
};

/** Runs the real upload script; Apple's tools and server are stand-ins. */
function send(
  t,
  app,
  kind,
  { info = {}, scene = {}, env = {}, next = '7', twice, bare, relative } = {}
) {
  const { dir, tool } = folder(t);
  const copy = path.join(dir, 'app/distribution');
  fs.cpSync(distribution, copy, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'app/package.json'),
    JSON.stringify({ version })
  );
  fs.writeFileSync(
    path.join(copy, 'asc-internal.mjs'),
    `import fs from 'node:fs';
if (!fs.readFileSync(0, 'utf8').includes('made-up') || process.argv[2] !== '${next}') process.exit(1);`
  );
  tool('ditto', '#!/bin/bash\nmkdir "$4" && tar -xf "$3" -C "$4"\n');
  // The system's own Bash.
  if (fs.existsSync('/bin/bash'))
    fs.symlinkSync('/bin/bash', path.join(dir, 'bin/bash'));
  tool('codesign', '#!/bin/bash\necho TeamIdentifier=8H6TTBD6T8 >&2\n');
  tool('xcrun', `#!/bin/bash\necho "$*" >> "${dir}/sent"\n`);
  tool(
    'plutil',
    `#!${process.execPath}
const [, key, , ...rest] = process.argv.slice(2);
let value = JSON.parse(require('node:fs').readFileSync(rest.at(-1), 'utf8'));
for (const part of key.split('.')) value = value?.[part];
if (value === undefined) process.exit(1);
console.log(Array.isArray(value) ? value.length : value);
`
  );
  const scenes = {
    UIApplicationSupportsMultipleScenes: false,
    UISceneConfigurations: {
      UIWindowSceneSessionRoleApplication: [
        { UISceneDelegateClassName: 'EASYSceneDelegate' },
      ],
    },
    ...scene,
  };
  const id = baseId + flavors.production.suffix;
  const bundle = path.join(dir, 'ipa/Payload/EASY.app');
  const write = (name, value) => {
    fs.mkdirSync(path.dirname(path.join(bundle, name)), { recursive: true });
    fs.writeFileSync(
      path.join(bundle, name),
      typeof value === 'string' ? value : JSON.stringify(value)
    );
  };
  write('EASY', 'EASYSceneDelegate');
  write('main.jsbundle', app.code);
  write('EXConstants.bundle/app.config', {
    name: flavors.production.displayName,
    version,
    ios: { bundleIdentifier: id, buildNumber: '7' },
    android: { package: id, versionCode: 7 },
    extra: app.extra,
  });
  write('Info.plist', {
    CFBundleExecutable: 'EASY',
    CFBundleIdentifier: id,
    CFBundleVersion: '7',
    ITSAppUsesNonExemptEncryption: false,
    TFInternalTestingOnly: true,
    UIApplicationSceneManifest: scenes,
    ...info,
  });
  if (bare)
    fs.rmSync(path.join(bundle, 'EXConstants.bundle'), { recursive: true });
  if (twice)
    fs.cpSync(bundle, bundle.replace('EASY.app', 'B.app'), { recursive: true });
  const ipa = path.join(dir, 'app.ipa');
  execFileSync('tar', ['-cf', ipa, '-C', path.join(dir, 'ipa'), 'Payload']);
  const digest = createHash('sha256').update(fs.readFileSync(ipa));
  const result = spawnSync(
    'bash',
    [
      path.join(copy, 'upload-internal.sh'),
      relative ? 'app.ipa' : ipa,
      '7',
      ...[kind ?? []].flat(),
    ],
    {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: `${dir}/bin:${path.dirname(process.execPath)}:${process.env.PATH}`,
        EASY_ASC_PRIVATE_KEY: 'made-up',
        EASY_ASC_KEY_ID: 'A'.repeat(10),
        EASY_ASC_ISSUER_ID: 'a'.repeat(36),
        EASY_CHECKED_SHA256: digest.digest('hex'),
        ...env,
      },
    }
  );
  const sent = fs.existsSync(path.join(dir, 'sent'));
  assert.equal(result.status === 0, sent, result.stderr);
  return sent || result.stderr;
}

test('each upload sends only its own app', (t) => {
  assert.equal(send(t, apps.staff, 'staff'), true);
  assert.equal(send(t, apps.sample, 'sample'), true);
  for (const [app, kind] of [
    ['connected', 'staff'],
    ['sample', 'staff'],
    ['staff', 'sample'],
    ['connected', 'sample'],
    ['connected', 'connected'],
    ['staff', undefined],
  ])
    assert.notEqual(send(t, apps[app], kind), true, `${app} as ${kind}`);
});

test('a staff file with one wrong part is not sent', (t) => {
  const { code, extra } = apps.staff;
  for (const app of [
    { code: signIn, extra },
    { code: family, extra },
    { code, extra: { ...extra, staffSample: false } },
    { code, extra: { ...extra, apiBaseUrl: 'https://other.example.test' } },
  ])
    assert.notEqual(send(t, app, 'staff'), true);
  // Apple already has this number.
  assert.notEqual(send(t, apps.staff, 'staff', { next: '8' }), true);
});

const role = (...scenes) => ({
  UISceneConfigurations: { UIWindowSceneSessionRoleApplication: scenes },
});
const delegate = { UISceneDelegateClassName: 'EASYSceneDelegate' };
for (const [problem, options] of [
  ['needs a full path', { relative: true }],
  ['key ID', { env: { EASY_ASC_KEY_ID: 'short' } }],
  ['issuer ID', { env: { EASY_ASC_ISSUER_ID: 'other' } }],
  ['SHA-256 is missing', { env: { EASY_CHECKED_SHA256: 'none' } }],
  ['not the file', { env: { EASY_CHECKED_SHA256: '0'.repeat(64) } }],
  ['expected one app', { twice: true }],
  ['no such file', { bare: true }],
  ['another app', { info: { CFBundleIdentifier: 'com.example.other' } }],
  ['internal testing', { info: { TFInternalTestingOnly: false } }],
  ['internal testing', { info: { TFInternalTestingOnly: undefined } }],
  ['another build number', { info: { CFBundleVersion: '8' } }],
  ['encryption answer', { info: { ITSAppUsesNonExemptEncryption: true } }],
  ['several windows', { scene: { UIApplicationSupportsMultipleScenes: true } }],
  ['one window scene', { scene: role(delegate, delegate) }],
  [
    'another scene delegate',
    { scene: role({ UISceneDelegateClassName: 'Other' }) },
  ],
  ['executable name', { info: { CFBundleExecutable: './EASY' } }],
])
  test(`the upload stops at one wrong value: ${problem}`, (t) => {
    const result = send(t, apps.staff, 'staff', options);
    assert.ok(String(result).includes(problem), String(result));
  });

const head = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: root,
  encoding: 'utf8',
}).trim();
const artifacts = (name, count = 1) => [
  `actions/artifacts?name=${name}&per_page=${count}`,
  { total_count: 0, artifacts: [] },
];
const hold = JSON.stringify({
  until: '9999-12-31T23:59:59Z',
  reason: 'maintenance',
});

/** Runs the real train script on answers that GitHub could give. */
function train(t, args, env, answers) {
  const { dir, tool } = folder(t);
  const all = {
    'git/ref/heads/main': { ref: 'refs/heads/main', object: { sha: head } },
    ...answers,
  };
  tool(
    'gh',
    `#!${process.execPath}
const answers = ${JSON.stringify(all)};
const answer = answers[process.argv[3].replace('repos/tutur3u/platform/', '')];
if (!answer) process.exit(1);
console.log(JSON.stringify(answer));
`
  );
  const result = spawnSync(
    process.execPath,
    [path.join(distribution, 'train.mjs'), ...args],
    {
      cwd: root,
      encoding: 'utf8',
      env: {
        PATH: `${dir}/bin:${process.env.PATH}`,
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GITHUB_REF: 'refs/heads/main',
        GITHUB_SHA: head,
        GITHUB_RUN_ID: '1',
        GITHUB_RUN_ATTEMPT: '1',
        GITHUB_OUTPUT: path.join(dir, 'output'),
        RUNNER_TEMP: dir,
        ...env,
      },
    }
  );
  const read = (name) =>
    fs.existsSync(path.join(dir, name))
      ? fs.readFileSync(path.join(dir, name), 'utf8')
      : '';
  return {
    ...result,
    output: read('output'),
    reserved: read('easy-attempt.txt'),
  };
}

const kinds = ['attempt', 'receipt', 'staff-attempt', 'staff-receipt'];
const free = Object.fromEntries(
  kinds.map((kind) => artifacts(`easy-ios-${kind}-7`))
);
const used = { total_count: 1, artifacts: [{}] };

test('a staff upload reserves its number during a hold, once', (t) => {
  const env = {
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    BUILD_NUMBER: '7',
    EASY_OFFLINE_DEMO: 'false',
    EASY_STAFF_SAMPLE: 'true',
    EASY_STAFF_TESTFLIGHT: 'true',
    EASY_TESTFLIGHT_INTERNAL_ONLY: 'true',
    EASY_RELEASE_HOLD: hold,
  };
  const reserve = (changes = {}, answers = free, mode = '--staff-attempt') =>
    train(t, [mode], { ...env, ...changes }, answers);
  const first = reserve();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.output, 'ready=true\n');
  assert.equal(first.reserved, `${head} 7 1 1\n`);
  const refused = (result) => {
    assert.notEqual(result.status, 0);
    assert.equal(result.output + result.reserved, '');
  };
  for (const change of [
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_EVENT_NAME: 'schedule' },
    { GITHUB_REF: 'refs/heads/other' },
    { GITHUB_SHA: 'b'.repeat(40) },
    { GITHUB_RUN_ATTEMPT: '2' },
    { EASY_STAFF_TESTFLIGHT: 'false' },
    { EASY_STAFF_TESTFLIGHT: undefined },
    { EASY_STAFF_SAMPLE: 'false' },
    { EASY_OFFLINE_DEMO: 'true' },
    { EASY_TESTFLIGHT_INTERNAL_ONLY: 'false' },
  ])
    refused(reserve(change));
  for (const kind of kinds) {
    const [name] = artifacts(`easy-ios-${kind}-7`);
    refused(reserve({}, { ...free, [name]: used }));
    // An automatic upload respects the same numbers.
    refused(
      reserve(
        { EASY_RELEASE_HOLD: '', GITHUB_EVENT_NAME: 'schedule' },
        { ...free, [name]: used },
        '--attempt'
      )
    );
  }
  // The same request on the automatic way still stops at the hold.
  const held = reserve({}, free, '--attempt');
  assert.match(held.stdout, /release hold is active/u);
  // Only the end of the hold is handed on, for the name of a step.
  assert.equal(held.output, `hold=${JSON.parse(hold).until}\n`);
  assert.equal(held.reserved, '');
});

/** GitHub's answers about one finished upload. */
function uploaded(number, kind, changes = {}) {
  const of = kind === 'staff';
  const name = `easy-ios-${of ? 'staff-' : ''}receipt-${number}`;
  const other = `easy-ios-${of ? '' : 'staff-'}receipt-${number}`;
  const id = 100 + number;
  const repository = { full_name: 'tutur3u/platform' };
  const run = {
    id,
    run_attempt: 1,
    repository,
    head_repository: repository,
    head_branch: 'main',
    head_sha: head,
    path: '.github/workflows/easy-parent-app-build.yaml',
    event: of ? 'workflow_dispatch' : 'schedule',
    ...changes.run,
  };
  const steps = [
    {
      name: of
        ? 'Upload the staff app to internal TestFlight'
        : 'Upload to internal TestFlight',
      conclusion: 'success',
      completed_at: '2026-12-30T02:45:49Z',
    },
  ];
  const job = {
    name: `EASY ${of ? 'staff ' : ''}TestFlight ${number} ${head}`,
    conclusion: 'success',
    steps,
    ...changes.job,
  };
  return {
    ...Object.fromEntries(
      [other, `easy-ios-staff-attempt-${number}`].map((n) => artifacts(n, 2))
    ),
    [artifacts(name, 2)[0]]: {
      total_count: 1,
      artifacts: [
        {
          name,
          expired: false,
          workflow_run: { id, head_sha: head },
          ...changes.artifact,
        },
      ],
    },
    [`actions/runs/${id}`]: run,
    [`actions/runs/${id}/attempts/1/jobs?per_page=100`]: {
      total_count: 1,
      jobs: [job],
    },
  };
}

test('evidence of one kind never counts as the other', async () => {
  const { receipt, staffDelivered } = await import(
    path.join(distribution, 'train.mjs')
  );
  const from = (answers) => (key) => answers[key];
  assert.equal(staffDelivered('6', from(uploaded(6, 'staff'))), true);
  assert.equal(staffDelivered('6', from(uploaded(6, 'automatic'))), false);
  assert.equal(receipt('6', '', from(uploaded(6, 'automatic'))), head);
  assert.throws(() => receipt('6', '', from(uploaded(6, 'staff'))));
  for (const changes of [
    { artifact: { expired: true } },
    { run: { event: 'push' } },
    { run: { event: 'schedule' } },
    { run: { head_branch: 'other' } },
    { job: { conclusion: 'failure' } },
    { job: { name: `EASY TestFlight 6 ${head}` } },
  ])
    assert.throws(() =>
      staffDelivered('6', from(uploaded(6, 'staff', changes)))
    );
  const both = { ...uploaded(6, 'automatic'), ...uploaded(6, 'staff') };
  both[artifacts('easy-ios-receipt-6', 2)[0]] = used;
  assert.throws(() => staffDelivered('6', from(both)), /Two receipts/u);
});

const plan = (t, answers, env = {}) =>
  train(
    t,
    [],
    { GITHUB_EVENT_NAME: 'schedule', NEXT_BUILD: '7', ...env },
    { ...free, ...answers }
  );
/** No upload of this number has left any trace. */
const nothing = (number) =>
  Object.fromEntries(
    ['receipt', 'staff-receipt', 'staff-attempt'].map((kind) =>
      artifacts(`easy-ios-${kind}-${number}`, 2)
    )
  );

test('no automatic delivery follows a staff upload', (t) => {
  const own = plan(t, uploaded(6, 'automatic'));
  assert.equal(own.output, 'changed=false\n', own.stderr);
  for (const env of [
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_EVENT_NAME: 'schedule' },
    { GITHUB_EVENT_NAME: 'workflow_dispatch', EASY_OFFLINE_DEMO: 'true' },
  ]) {
    const result = plan(t, uploaded(6, 'staff'), env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /::notice::The last delivery is the staff app/u
    );
    assert.equal(result.output, '');
  }
});

test('an unclear last delivery stops the automatic way', (t) => {
  const pinned = { EASY_INITIAL_RECEIPT: `6:${head}` };
  const [attempt] = artifacts('easy-ios-staff-attempt-6', 2);
  for (const [answers, env] of [
    // No receipt, an expired one, two of them, or no answer.
    [nothing(6)],
    [uploaded(6, 'staff', { artifact: { expired: true } })],
    [uploaded(6, 'automatic', { artifact: { expired: true } })],
    [
      {
        ...nothing(6),
        [artifacts('easy-ios-staff-receipt-6', 2)[0]]: {
          total_count: 2,
          artifacts: [{}, {}],
        },
      },
    ],
    [{}],
    // A staff upload with an unknown result, even next to a pinned number.
    [{ ...nothing(6), [attempt]: used }, pinned],
  ]) {
    const result = plan(t, answers, env);
    assert.notEqual(result.status, 0);
    assert.equal(result.output, '');
  }
  assert.equal(plan(t, nothing(6), pinned).output, 'changed=false\n');
});
