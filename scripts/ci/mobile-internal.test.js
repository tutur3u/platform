const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');
const {
  checkConfig,
} = require('../../apps/mobile-react-native/distribution/check-embedded-config');
const { version } = require('../../apps/mobile-react-native/package.json');

const workflow = readWorkflow('mobile-internal.yaml', { raw: true });
const { qualify, compile, distribute } = workflow.jobs;
const code = (job) => job.steps.map((step) => step.run ?? '').join('\n');

test('internal builds can only follow the main pin and successful React Native tests', () => {
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.platform.options, [
    'android',
    'ios',
  ]);
  assert.equal(
    workflow.on.workflow_dispatch.inputs.expected_sha.required,
    true
  );
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
  assert.deepEqual(Object.values(workflow.permissions), [
    'read',
    'read',
    'read',
  ]);
  for (const job of [workflow.jobs['check-ci'], distribute]) {
    assert.match(job.if, /github\.sha == inputs\.expected_sha/);
    assert.match(job.if, /github\.ref == 'refs\/heads\/main'/);
    assert.match(job.if, /github\.run_attempt == 1/);
  }
  assert.equal(qualify.needs, 'check-ci');
  assert.match(qualify.if, /should_run == 'true'/);
  assert.match(code(qualify), /bun check:mobile/);
  assert.equal(compile.needs, 'qualify');
  assert.deepEqual(distribute.needs, ['qualify', 'compile']);
  for (const job of [qualify, distribute]) {
    assert.match(
      code(job),
      /workflow-release-admission\.mjs apps\/mobile-react-native --require-explicit-source/
    );
    assert.match(code(job), /git\/ref\/heads\/main/);
  }
  assert.doesNotMatch(
    JSON.stringify(workflow),
    /continue-on-error|flutter|apps\/mobile\//i
  );
});

test('compilation has no credentials and only the unsigned artifact crosses jobs', () => {
  assert.doesNotMatch(
    JSON.stringify([workflow.env, qualify, compile]),
    /secrets\.|environment":/i
  );
  for (const job of [qualify, compile, distribute]) {
    const checkout = job.steps.find((step) =>
      step.uses?.startsWith('actions/checkout@')
    );
    assert.equal(checkout.with['persist-credentials'], false);
    assert.equal(checkout.with.ref, '${{ github.sha }}');
  }
  const artifact = compile.steps.find((step) =>
    step.uses?.startsWith('actions/upload-artifact@')
  );
  const download = distribute.steps.find((step) =>
    step.uses?.startsWith('actions/download-artifact@')
  );
  assert.equal(artifact.with.name, download.with.name);
  assert.equal(artifact.with.path, download.with.path + '/unsigned.*');
  assert.equal(artifact.with['retention-days'], 1);
  assert.equal(
    distribute.env.MOBILE_RN_COMPILED_SHA256,
    '${{ needs.compile.outputs.digest }}'
  );
  assert.equal(distribute.environment, 'mobile-react-native-internal');
  assert.match(code(distribute), /test "\$MOBILE_RN_INTERNAL_ENABLED" = true/);
  assert.doesNotMatch(
    JSON.stringify(distribute),
    /actions\/upload-artifact|bun install|setup-mobile-react-native/
  );
  const signing = readFileSync(
    'apps/mobile-react-native/distribution/build-ios.sh',
    'utf8'
  );
  assert.match(signing, /testFlightInternalTestingOnly -bool true/);
  for (const platform of ['ios', 'android']) {
    const file = 'distribution/build-' + platform + '.sh';
    const cwd = 'apps/mobile-react-native';
    assert.match(readFileSync(cwd + '/' + file, 'utf8'), /same_file/);
    for (const [variant, number] of [
      ['production', '1'],
      ['development', '0'],
      ['development', '01'],
    ]) {
      const result = spawnSync('bash', [file, 'compile', variant, number], {
        cwd,
        env: { PATH: process.env.PATH },
        encoding: 'utf8',
      });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /unknown store flavor|whole number/);
    }
  }
});

test('both platform identities and build numbers must match the preview', () => {
  const id = 'com.tuturuuu.app.mobile.dev';
  const config = {
    scheme: id,
    name: '[DEV] Tuturuuu',
    version,
    android: { package: id, versionCode: 17 },
    ios: { bundleIdentifier: id, buildNumber: '17' },
  };
  checkConfig(config, '17');
  for (const key of [
    'scheme',
    'name',
    'version',
    'android.package',
    'ios.bundleIdentifier',
    'android.versionCode',
    'ios.buildNumber',
  ]) {
    const changed = structuredClone(config);
    const [first, last] = key.split('.');
    if (last) changed[first][last] = 'unexpected';
    else changed[first] = 'unexpected';
    assert.throws(() => checkConfig(changed, '17'));
  }
  assert.throws(() => checkConfig(config, '18'));
});

test('the iOS signing password never appears in a process list', () => {
  const script = readFileSync(
    'apps/mobile-react-native/distribution/build-ios.sh',
    'utf8'
  );
  const helper = /^keychain_command\(\) \{.*\}$/m.exec(script)?.[0];
  assert.ok(helper);
  const run = spawnSync(
    'bash',
    [
      '-c',
      `security() { echo "args:$*"; cat; return 7; }\n${helper}\nkeychain_command 'unlock-keychain -p secret'`,
    ],
    { encoding: 'utf8' }
  );
  assert.equal(run.stdout, 'args:-i\nunlock-keychain -p secret\n');
  assert.equal(run.status, 7, 'a failed keychain command must stop signing');

  // The shell builtins echo and printf start no process.
  const uses = script
    .split('\n')
    .filter((line) => /\$\{?password\b/.test(line))
    .map((line) => line.trim().split(' ')[0]);
  assert.deepEqual(uses, [
    'echo',
    'printf',
    'keychain_command',
    'keychain_command',
    'keychain_command',
    'keychain_command',
  ]);
});
