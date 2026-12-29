const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');
const {
  checkConfig,
} = require('../../apps/mobile-react-native/distribution/check-embedded-config');
const {
  checkEntitlements,
  checkNoNestedApps,
  checkSchemes,
} = require('../../apps/mobile-react-native/distribution/check-app-rights');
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
      ['staging', '1'],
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
    // The test app opens sample data and needs no server.
    extra: { supabaseUrl: '', apiBaseUrl: '' },
  };
  const expected = { flavor: 'development', number: '17', version };
  checkConfig(config, expected);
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
    assert.throws(() => checkConfig(changed, expected));
  }
  assert.throws(() => checkConfig(config, { ...expected, number: '18' }));
  assert.throws(() =>
    checkConfig(
      { ...config, extra: { apiBaseUrl: 'https://other.example' } },
      expected
    )
  );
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

test('the signed app may carry only the rights of the preview', () => {
  const team = 'ABCDE12345';
  const id = `${team}.com.tuturuuu.app.mobile.dev`;
  const rights = {
    'application-identifier': id,
    'com.apple.developer.team-identifier': team,
    'get-task-allow': false,
    'beta-reports-active': true,
  };
  const groups = 'keychain-access-groups';
  checkEntitlements(rights, team, 'development');
  checkEntitlements({ ...rights, [groups]: [id] }, team, 'development');

  for (const extra of [
    { [groups]: [`${team}.com.tuturuuu.app.mobile`] },
    { [groups]: [id, `${team}.com.tuturuuu.app.mobile`] },
    { [groups]: [`${team}.*`] },
    { [groups]: [] },
    { [groups]: undefined },
    { 'com.apple.security.application-groups': ['group.example'] },
    { 'com.apple.developer.associated-domains': ['applinks:tuturuuu.com'] },
    { 'get-task-allow': true },
    { 'application-identifier': `${team}.com.tuturuuu.app.mobile` },
    { 'com.apple.developer.team-identifier': 'ZZZZZ12345' },
  ])
    assert.throws(
      () => checkEntitlements({ ...rights, ...extra }, team, 'development'),
      JSON.stringify(extra)
    );
  for (const key of Object.keys(rights)) {
    const { [key]: _, ...missing } = rights;
    assert.throws(() => checkEntitlements(missing, team, 'development'), key);
  }
});

test('the signed app holds no nested program and no scheme of the public app', () => {
  const app = mkdtempSync(join(tmpdir(), 'mobile-rights-'));
  try {
    mkdirSync(join(app, 'Frameworks/hermes.framework'), { recursive: true });
    checkNoNestedApps(app);
    for (const name of [
      'PlugIns',
      'Extensions',
      'Watch',
      'Frameworks/Share.appex',
    ]) {
      mkdirSync(join(app, name));
      assert.throws(() => checkNoNestedApps(app), /nested program/);
      rmSync(join(app, name), { recursive: true });
    }
  } finally {
    rmSync(app, { recursive: true });
  }

  const id = 'com.tuturuuu.app.mobile.dev';
  const check = (schemes) => checkSchemes(schemes, 'development');
  check([id, 'exp+tuturuuu-mobile', id]);
  assert.throws(() => check([]));
  assert.throws(() => check([id, 'com.tuturuuu.app.mobile']));
  assert.throws(() => check([id, 'https']));
});

test('both platforms check the finished app before an upload', () => {
  const read = (file) =>
    readFileSync(`apps/mobile-react-native/distribution/${file}`, 'utf8');
  assert.match(
    read('verify-ipa.sh'),
    /node distribution\/check-app-rights\.js ios .* \|\|\n  fail /
  );
  assert.match(
    read('verify-aab.sh'),
    /node distribution\/check-app-rights\.js android .* \|\| fail /
  );
  assert.match(read('build-ios.sh'), /bash distribution\/verify-ipa\.sh/);
  const steps = distribute.steps.map((step) => step.run ?? '');
  const checked = steps.findIndex((run) => run.includes('verify-aab.sh'));
  const uploaded = steps.findIndex((run) => /upload-internal.*aab/.test(run));
  assert(checked >= 0 && checked < uploaded);
});

test('the public store workflow never builds the preview', () => {
  const { scripts } = require('../../package.json');
  const steps = readWorkflow('mobile-deploy-stores.yaml').jobs[
    'publish-android-internal'
  ].steps;
  const build = steps.find((step) => step.with?.command?.includes('build'));
  assert.match(scripts['build:android'], /mobile-react-native/);
  // A build that names the Flutter scripts directly needs no stop.
  if (!/bun (?:run )?build:/.test(build.with.command)) return;
  assert.equal(steps[0].if, undefined);
  assert.equal(steps[0]['continue-on-error'], undefined);
  const stopped = spawnSync('bash', ['-e', '-c', steps[0].run], {
    encoding: 'utf8',
  });
  assert.equal(stopped.status, 1);
  assert.match(stopped.stdout, /not the public Flutter app/);
});

test('the Android preview accepts only the base module and approved permissions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-manifest-'));
  try {
    const verify = readFileSync(
      'apps/mobile-react-native/distribution/verify-aab.sh',
      'utf8'
    );
    assert.match(
      verify,
      /dump manifest .*--module base > "\$dir\/manifest.xml"/
    );
    assert.match(
      verify,
      /python3 distribution\/check-android-manifest\.py "\$aab" "\$dir\/manifest.xml" "\$id"/
    );
    const rules =
      'android:allowBackup="false" android:fullBackupContent="@xml/app_backup_rules" android:dataExtractionRules="@xml/app_data_extraction_rules"';
    const check = (modules, extra = '', backup = rules) => {
      const bundle = join(dir, 'test.aab');
      const xml = join(dir, 'manifest.xml');
      const setup = spawnSync(
        'python3',
        [
          '-c',
          `
from pathlib import Path
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as out:
    for name in sys.argv[4:]:
        out.writestr(name + "/manifest/AndroidManifest.xml", "fixture")
Path(sys.argv[2]).write_text(sys.argv[3])
`,
          bundle,
          xml,
          `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
<uses-permission android:name="android.permission.INTERNET"/>${extra}<application ${backup}/></manifest>`,
          ...modules,
        ],
        { encoding: 'utf8' }
      );
      assert.equal(setup.status, 0, setup.stderr);
      return spawnSync(
        'python3',
        [
          'apps/mobile-react-native/distribution/check-android-manifest.py',
          bundle,
          xml,
          'com.tuturuuu.app.mobile.dev',
        ],
        { encoding: 'utf8' }
      );
    };
    const good = check(['base']);
    assert.equal(good.status, 0, good.stderr);
    for (const modules of [[], ['other'], ['base', 'other']]) {
      assert.match(check(modules).stderr, /exactly one Android module/);
    }
    for (const tag of ['uses-permission', 'uses-permission-sdk-23']) {
      assert.match(
        check(['base'], `<${tag} android:name="android.permission.CAMERA"/>`)
          .stderr,
        /Unexpected permissions/
      );
    }
    for (const backup of [
      '',
      rules.replace('false', 'true'),
      rules.replace('app_backup_rules', 'secure_store_backup_rules'),
      rules.replace(/ android:dataExtractionRules=.*$/u, ''),
    ]) {
      assert.match(check(['base'], '', backup).stderr, /backup rules/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
