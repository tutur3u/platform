const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const test = require('node:test');

const app = resolve('apps/mobile-react-native');
const identity = require('../../apps/mobile-react-native/distribution/identity.json');
const {
  checkConfig,
} = require('../../apps/mobile-react-native/distribution/check-embedded-config');
const {
  checkEntitlements,
  checkSchemes,
  rightsToClaim,
} = require('../../apps/mobile-react-native/distribution/check-app-rights');
const {
  googleScheme,
} = require('../../apps/mobile-react-native/distribution/provider-sign-in');
const { appleTeamId: team, googleClientIds } = identity.flavors.production;
const id = 'com.tuturuuu.app.mobile';
const APPLE = 'com.apple.developer.applesignin';
const read = (name) => readFileSync(join(app, name), 'utf8');

const signed = (appId, extra = {}) => ({
  'application-identifier': `${team}.${appId}`,
  'com.apple.developer.team-identifier': team,
  'get-task-allow': false,
  'beta-reports-active': true,
  ...extra,
});
const profile = {
  'application-identifier': `${team}.${id}`,
  'com.apple.developer.team-identifier': team,
  [APPLE]: ['Default'],
};

test('the client IDs are those of the app this one replaces', () => {
  const flutter = readFileSync(
    'apps/mobile/ios/Runner/GoogleService-Info-production.plist',
    'utf8'
  );
  assert(flutter.includes(`>${googleClientIds.ios}<`));
  assert(flutter.includes(`>${googleScheme(googleClientIds.ios)}<`));
  assert(
    readFileSync('apps/mobile/README.md', 'utf8').includes(googleClientIds.web)
  );
});

test('Google returns through its reversed client ID', () => {
  assert.equal(
    googleScheme('1-abc.apps.googleusercontent.com'),
    'com.googleusercontent.apps.1-abc'
  );
  for (const other of ['', 'https://other.example', '1-abc.other.example'])
    assert.throws(() => googleScheme(other), /Not a Google client ID/);
});

test('the sample app carries no Google client ID', () => {
  const number = '7';
  const version = '0.1.0';
  const config = {
    scheme: `${id}.dev`,
    name: '[DEV] Tuturuuu',
    version,
    android: { package: `${id}.dev`, versionCode: 7 },
    ios: { bundleIdentifier: `${id}.dev`, buildNumber: number },
    extra: {},
  };
  const expected = { flavor: 'development', number, version };
  checkConfig(config, expected);
  assert.throws(
    () =>
      checkConfig(
        { ...config, extra: { googleWebClientId: googleClientIds.web } },
        expected
      ),
    /googleWebClientId/
  );
});

test('the store app must have Sign in with Apple, and the sample app must not', () => {
  const right = { [APPLE]: ['Default'] };
  checkEntitlements(signed(id, right), team, 'production');
  for (const wrong of [{}, { [APPLE]: [] }, { [APPLE]: ['Default', 'x'] }])
    assert.throws(() =>
      checkEntitlements(signed(id, wrong), team, 'production')
    );
  checkEntitlements(signed(`${id}.dev`), team, 'development');
  assert.throws(() =>
    checkEntitlements(signed(`${id}.dev`, right), team, 'development')
  );
});

test('only the iPhone store app may answer to the Google scheme', () => {
  const google = googleScheme(googleClientIds.ios);
  checkSchemes([id, google], 'production', 'ios');
  checkSchemes([id], 'production', 'android');
  checkSchemes([`${id}.dev`], 'development', 'ios');
  for (const [schemes, flavor, platform] of [
    [[id], 'production', 'ios'],
    [[id, `${google}x`], 'production', 'ios'],
    [[id, google, 'other'], 'production', 'ios'],
    [[id, google], 'production', 'android'],
    [[`${id}.dev`, google], 'development', 'ios'],
  ])
    assert.throws(() => checkSchemes(schemes, flavor, platform));
});

test('rights are claimed only when the profile grants them', () => {
  assert.deepEqual(rightsToClaim(team, 'production', profile), profile);
  assert.equal(rightsToClaim(team, 'development', {}), null);
  const { [APPLE]: _, ...without } = profile;
  assert.throws(
    () => rightsToClaim(team, 'production', without),
    /does not grant com\.apple\.developer\.applesignin/
  );
  assert.throws(
    () => rightsToClaim('OTHER12345', 'production', profile),
    /does not grant/
  );
});

test('rights are claimed before the signing key is opened', () => {
  const script = read('distribution/build-ios.sh');
  const order = [
    'cmp -s "$work/allowed.cer" "$work/certificate.cer"',
    'claim-rights.sh "$work/MOBILE_RN.xcarchive"',
    '"$work/key.pem"',
    'xcodebuild -exportArchive',
    'distribution/verify-ipa.sh',
  ].map((step) => script.indexOf(step));
  assert(order.every((position) => position > 0));
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b)
  );
});

test('Google’s libraries are pinned to exact versions', () => {
  const pods = [
    ...read(
      'modules/provider-sign-in/ios/TuturuuuProviderSignIn.podspec'
    ).matchAll(/s\.dependency '([^']+)'(?:, '([^']+)')?/g),
  ].filter(([, name]) => name !== 'ExpoModulesCore');
  assert(pods.some(([, name]) => name === 'GoogleSignIn'));
  for (const [, name, version] of pods)
    assert.match(version ?? '', /^\d+\.\d+\.\d+$/, name);
  const gradle = read('modules/provider-sign-in/android/build.gradle');
  const libraries = [...gradle.matchAll(/implementation '([^']+)'/g)];
  assert.equal(libraries.length, 3);
  for (const [, name] of libraries) assert.match(name, /:\d+\.\d+\.\d+$/);
});

// Runs Apple's own tools on a small copied program. Needs no certificate.
test(
  'the compiled app gets exactly the reviewed rights',
  { skip: process.platform !== 'darwin' },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'mobile-rn-rights-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const plist = (value, file) => {
      writeFileSync(`${file}.json`, JSON.stringify(value));
      execFileSync('plutil', ['-convert', 'xml1', '-o', file, `${file}.json`]);
      return file;
    };
    const bundle = (name) => {
      const archive = join(dir, name);
      const built = join(archive, 'Products/Applications/Tuturuuu.app');
      const framework = join(built, 'Frameworks/Library.framework');
      mkdirSync(framework, { recursive: true });
      copyFileSync('/usr/bin/true', join(built, 'Tuturuuu'));
      copyFileSync('/usr/bin/true', join(framework, 'Library'));
      for (const [folder, program] of [
        [built, 'Tuturuuu'],
        [framework, 'Library'],
      ]) {
        plist(
          { CFBundleExecutable: program, CFBundleIdentifier: `x.${program}` },
          join(folder, 'Info.plist')
        );
        rmSync(join(folder, 'Info.plist.json'));
        spawnSync('codesign', ['--remove-signature', join(folder, program)]);
      }
      return { archive, built };
    };
    const claim = (archive, flavor, granted) =>
      spawnSync(
        'bash',
        [
          'distribution/claim-rights.sh',
          archive,
          flavor,
          team,
          plist({ Entitlements: granted }, join(dir, 'profile.plist')),
        ],
        { cwd: app, encoding: 'utf8' }
      );

    const store = bundle('store');
    const result = claim(store.archive, 'production', profile);
    assert.equal(result.status, 0, result.stderr);
    execFileSync('codesign', ['--verify', '--deep', '--strict', store.built]);
    writeFileSync(
      join(dir, 'claimed.plist'),
      execFileSync(
        'codesign',
        ['-d', '--entitlements', '-', '--xml', store.built],
        { stdio: ['ignore', 'pipe', 'ignore'] }
      )
    );
    assert.deepEqual(
      JSON.parse(
        execFileSync('plutil', [
          '-convert',
          'json',
          '-o',
          '-',
          join(dir, 'claimed.plist'),
        ])
      ),
      profile
    );

    const { [APPLE]: _, ...without } = profile;
    const refused = claim(bundle('refused').archive, 'production', without);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /does not grant/);

    const sample = bundle('sample');
    assert.equal(claim(sample.archive, 'development', {}).status, 0);
    assert.notEqual(
      spawnSync('codesign', ['--verify', sample.built]).status,
      0,
      'the sample app is left as it was compiled'
    );
  }
);
