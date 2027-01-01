const assert = require('node:assert/strict');
const { createHash, X509Certificate } = require('node:crypto');
const {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const test = require('node:test');

const app = resolve('apps/mobile-react-native');
const identity = require('../../apps/mobile-react-native/distribution/identity.json');
const {
  checkBundle,
} = require('../../apps/mobile-react-native/distribution/check-bundle');
const {
  checkConfig,
  checkEnvironment,
} = require('../../apps/mobile-react-native/distribution/check-embedded-config');
const {
  checkEntitlements,
  checkGranted,
  checkSchemes,
} = require('../../apps/mobile-react-native/distribution/check-app-rights');
const { googleClientIds, publicConfig } = identity.flavors.production;
const embedded = {
  ...publicConfig,
  googleIosClientId: googleClientIds.ios,
  googleWebClientId: googleClientIds.web,
};
const id = 'com.tuturuuu.app.mobile';
const number = '1000046';
const version = '0.27.64';
const config = {
  scheme: id,
  name: 'Tuturuuu',
  version,
  android: { package: id, versionCode: Number(number) },
  ios: { bundleIdentifier: id, buildNumber: number },
  extra: embedded,
};
const SIGN_IN = 'https /api/v1/auth/password-login';
const read = (name) => readFileSync(join(app, 'distribution', name), 'utf8');

function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mobile-rn-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a store build carries the reviewed identity, version and servers', () => {
  const expected = { flavor: 'production', number, version };
  checkConfig(config, expected);
  for (const changed of [
    { scheme: `${id}.dev` },
    { name: '[DEV] Tuturuuu' },
    { version: '0.1.0' },
    { android: { ...config.android, package: `${id}.dev` } },
    { ios: { ...config.ios, buildNumber: '1' } },
    { extra: undefined },
    ...Object.keys(embedded).flatMap((name) => [
      { extra: { ...embedded, [name]: '' } },
      { extra: { ...embedded, [name]: 'https://other.example' } },
    ]),
  ])
    assert.throws(
      () => checkConfig({ ...config, ...changed }, expected),
      JSON.stringify(changed)
    );
  const optional = (extra) =>
    checkConfig({ ...config, extra: { ...embedded, ...extra } }, expected);
  for (const [name, url] of Object.entries({
    tasksBaseUrl: 'https://tasks.tuturuuu.com',
    financeBaseUrl: 'https://finance.tuturuuu.com',
    calendarBaseUrl: 'https://calendar.tuturuuu.com',
  })) {
    optional({ [name]: url });
    assert.throws(() => optional({ [name]: 'https://other.example' }), name);
  }
  // Both apps talk to the same servers.
  const easy = require('../../apps/easy-learning-center-react-native/distribution/identity.json');
  assert.deepEqual(publicConfig, easy.flavors.production.publicConfig);
});

test('a build with other servers stops before it compiles', () => {
  const env = {
    MOBILE_BUILD_NAME: version,
    NEXT_PUBLIC_SUPABASE_URL: publicConfig.supabaseUrl,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publicConfig.supabasePublishableKey,
    API_BASE_URL: publicConfig.apiBaseUrl,
    TURNSTILE_SITE_KEY: publicConfig.turnstileSiteKey,
    TURNSTILE_BASE_URL: publicConfig.turnstileBaseUrl,
  };
  checkEnvironment('production', env);
  for (const name of Object.keys(env))
    assert.throws(() => checkEnvironment('production', { ...env, [name]: '' }));
  checkEnvironment('development', {});
  for (const platform of ['ios', 'android']) {
    const script = read(`build-${platform}.sh`);
    assert(
      script.indexOf('--environment "$flavor"') < script.indexOf('cli prebuild')
    );
  }
});

test('the test app starts from the sample entry and the store app never does', (t) => {
  const dir = sandbox(t);
  const choose = (flavor) =>
    spawnSync(
      'bash',
      [
        '-c',
        'source "$1"; flavor="$2"; choose_entry; echo "${ENTRY_FILE:-default}"',
        'bash',
        join(app, 'distribution/common.sh'),
        flavor,
      ],
      {
        cwd: dir,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, ENTRY_FILE: 'inherited.tsx' },
      }
    );
  assert.match(choose('development').stderr, /sample entry, is missing/);
  writeFileSync(join(dir, 'index.preview.tsx'), '');
  assert.equal(choose('development').stdout, 'index.preview.tsx\n');
  assert.equal(choose('production').stdout, 'default\n');
  for (const script of ['build-ios.sh', 'build-android.sh', 'smoke.sh']) {
    const text = read(script);
    const chosen = text.search(/^ *choose_entry$/m);
    assert(chosen >= 0 && chosen < text.indexOf('cli prebuild'), script);
  }
});

test('the finished bundle must contain sign-in and not the sample preview', () => {
  const check = (content, flavor = 'production') =>
    checkBundle(Buffer.from(content), flavor);
  check(SIGN_IN);
  assert.throws(() => check('no sign-in'), /no sign-in/);
  assert.throws(
    () => check(`${SIGN_IN} TUTURUUU_SAMPLE_PREVIEW_V1`),
    /sample preview/
  );
  // The request check belongs in neither app.
  for (const [content, flavor] of [
    [SIGN_IN, 'production'],
    ['TUTURUUU_SAMPLE_PREVIEW_V1', 'development'],
  ])
    assert.throws(
      () => check(`${content} TUTURUUU_REQUEST_CHECK_V1`, flavor),
      /request check/
    );
  // The test app is the other way round.
  check('TUTURUUU_SAMPLE_PREVIEW_V1', 'development');
  assert.throws(() => check(SIGN_IN, 'development'), /no sample preview/);
  assert.throws(() => check('', 'development'), /empty/);
  assert.throws(() => check(SIGN_IN, 'staging'), /Unknown flavor/);
  const header = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
  // Libraries name the format; only a real key is refused.
  check(`${SIGN_IN} ${header}`);
  for (const value of [
    `${header}\n${'A'.repeat(64)}`,
    ['sb', 'secret', 'a'.repeat(24)].join('_'),
  ])
    assert.throws(() => check(`${SIGN_IN} ${value}`), /private value/);
  for (const script of ['build-ios.sh', 'build-android.sh'])
    assert.equal(read(script).match(/^ +check_contents/gm).length, 2);
  for (const script of ['verify-ipa.sh', 'verify-aab.sh'])
    assert.match(read(script), /check-bundle\.js/);
});

test('signed rights are exactly the needed ones and a part of the profile', () => {
  const team = identity.flavors.production.appleTeamId;
  const rights = {
    'application-identifier': `${team}.${id}`,
    'com.apple.developer.team-identifier': team,
    'get-task-allow': false,
    'beta-reports-active': true,
    'com.apple.developer.applesignin': ['Default'],
    'keychain-access-groups': [`${team}.${id}`],
  };
  // The profile grants more than this version of the app uses.
  const profile = {
    ...rights,
    'keychain-access-groups': [`${team}.*`, 'com.apple.token'],
    'aps-environment': 'production',
    'com.apple.security.application-groups': [`group.${id}.live`],
  };
  checkEntitlements(rights, team, 'production');
  checkGranted(rights, profile);
  for (const unused of [
    'aps-environment',
    'com.apple.security.application-groups',
  ])
    assert.throws(() =>
      checkEntitlements(
        { ...rights, [unused]: profile[unused] },
        team,
        'production'
      )
    );
  const { 'beta-reports-active': _, ...narrow } = profile;
  assert.throws(() => checkGranted(rights, narrow), /does not grant/);
  assert.throws(
    () =>
      checkGranted(
        { ...rights, 'keychain-access-groups': ['OTHER.x'] },
        profile
      ),
    /does not grant/
  );
  checkSchemes([id], 'production');
  assert.throws(() => checkSchemes([id, `${id}.dev`], 'production'));
  assert.match(
    read('verify-ipa.sh'),
    /"\$dir\/entitlements\.json" "\$dir\/granted\.json"/
  );
});

test('the iPhone profile and certificate are checked before the key is used', () => {
  const script = read('build-ios.sh');
  const sign = script.slice(script.indexOf('\nsign() {'));
  const order = [
    'same_file "$compiled"',
    'identity appleTeamId',
    '= "$pinned" ] ||\n    fail "the signing certificate is not the reviewed one"',
    'APPLE_PROFILE_KIND=react-native',
    'verify-profile.swift "$profile" || fail',
    'Entitlements:application-identifier\' "$profile"',
    'cmp -s "$work/allowed.cer" "$work/certificate.cer"',
    `printf '%s\\n' "$key" > "$work/key.pem"`,
    'create-keychain',
    'testFlightInternalTestingOnly -bool true',
    'verify-ipa.sh "$out/signed.ipa"',
  ].map((part) => {
    const at = sign.indexOf(part);
    assert(at >= 0, part);
    return at;
  });
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b)
  );
  assert.match(
    identity.flavors.production.appleCertificateSha256,
    /^[0-9a-f]{64}$/
  );
  assert.match(
    identity.flavors.production.androidUploadCertificateSha256,
    /^[0-9a-f]{64}$/
  );
  assert.match(
    read('verify-ipa.sh'),
    /TFInternalTestingOnly raw -expect bool .* true/
  );
  const profile = readFileSync(
    'scripts/mobile-deployment/verify-profile.swift',
    'utf8'
  );
  for (const rule of [
    'expiration > Date()',
    'ProvisionedDevices',
    'ProvisionsAllDevices',
  ])
    assert(profile.includes(rule));
});

/** A copy of the scripts, so a test can replace what it must not run. */
function copyScripts(dir) {
  const copy = join(dir, 'apps/mobile-react-native');
  mkdirSync(copy, { recursive: true });
  cpSync(join(app, 'distribution'), join(copy, 'distribution'), {
    recursive: true,
  });
  cpSync(join(app, 'package.json'), join(copy, 'package.json'));
  mkdirSync(join(dir, 'scripts/mobile-deployment'), { recursive: true });
  cpSync(
    'scripts/mobile-deployment/verify-profile.swift',
    join(dir, 'scripts/mobile-deployment/verify-profile.swift')
  );
  return copy;
}

const base = (dir) => ({
  PATH: process.env.PATH,
  HOME: join(dir, 'home'),
  JAVA_HOME: process.env.JAVA_HOME ?? '',
  RUNNER_TEMP: join(dir, 'temp'),
  RUNNER_ENVIRONMENT: 'github-hosted',
  MOBILE_RN_BUILD_DIR: join(dir, 'build'),
  MOBILE_BUILD_NAME: version,
});

const digest = (file) =>
  createHash('sha256').update(readFileSync(file)).digest('hex');

test('Android signs with the key of the stored bundle and keeps the Play account only for an upload', (t) => {
  const dir = sandbox(t);
  const env = base(dir);
  const out = join(dir, `build/android-production-${number}`);
  const secrets = join(dir, 'secrets');
  for (const path of [out, env.HOME, env.RUNNER_TEMP, secrets])
    mkdirSync(path, { recursive: true });
  const unsigned = join(out, 'unsigned.aab');
  execFileSync('python3', [
    '-c',
    `import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as out:
    out.writestr("base/assets/app.config", sys.argv[2])
    out.writestr("base/assets/index.android.bundle", sys.argv[3])`,
    unsigned,
    JSON.stringify(config),
    SIGN_IN,
  ]);
  const keystore = join(secrets, 'upload.jks');
  execFileSync(
    'keytool',
    [
      '-genkeypair',
      '-keystore',
      keystore,
      '-storetype',
      'JKS',
      '-alias',
      'fixture',
      '-keyalg',
      'RSA',
      '-keysize',
      '2048',
      '-dname',
      'CN=Fixture',
      '-validity',
      '30',
      '-storepass',
      'store-fixture',
      '-keypass',
      'key-fixture',
    ],
    { stdio: 'ignore' }
  );
  const exported = join(secrets, 'upload.der');
  execFileSync(
    'keytool',
    [
      '-exportcert',
      '-keystore',
      keystore,
      '-alias',
      'fixture',
      '-storepass',
      'store-fixture',
      '-file',
      exported,
    ],
    { stdio: 'ignore' }
  );
  const signer = digest(exported);
  const copy = copyScripts(dir);
  const pinTo = (value) => {
    const changed = structuredClone(identity);
    changed.flavors.production.androidUploadCertificateSha256 = value;
    writeFileSync(
      join(copy, 'distribution/identity.json'),
      JSON.stringify(changed)
    );
  };
  pinTo(signer);
  const play = join(secrets, 'play.json');
  const sign = (overrides = {}) => {
    rmSync(join(out, 'signed.aab'), { force: true });
    writeFileSync(play, '{"fixture":"play"}');
    return spawnSync(
      'bash',
      ['distribution/sign-store.sh', 'android', number],
      {
        cwd: copy,
        encoding: 'utf8',
        env: {
          ...env,
          MOBILE_RN_COMPILED_SHA256: digest(unsigned),
          ANDROID_KEYSTORE_PATH: keystore,
          ANDROID_KEYSTORE_ALIAS: 'fixture',
          ANDROID_KEYSTORE_PASSWORD: 'store-fixture',
          ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD: 'key-fixture',
          GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_PATH: play,
          GOOGLE_PLAY_PACKAGE_NAME: id,
          GOOGLE_PLAY_TRACK: 'internal',
          ...overrides,
        },
      }
    );
  };
  const kept = join(env.RUNNER_TEMP, 'mobile-rn-delivery/play.json');

  const prepared = sign();
  assert.equal(prepared.status, 0, prepared.stderr);
  assert(existsSync(join(out, 'signed.aab')));
  assert.equal(existsSync(kept), false, 'a preparing run keeps no account');
  assert.equal(existsSync(play), false);
  assert.doesNotMatch(
    prepared.stdout + prepared.stderr,
    /PRIVATE KEY|store-fixture|key-fixture/
  );
  const certificate = readFileSync(
    join(env.MOBILE_RN_BUILD_DIR, 'upload-certificate.pem'),
    'utf8'
  );
  assert.match(certificate, /^-----BEGIN CERTIFICATE-----/);

  assert.equal(
    readFileSync(
      join(env.MOBILE_RN_BUILD_DIR, 'certificate.sha256'),
      'utf8'
    ).trim(),
    signer
  );
  assert.equal(
    new X509Certificate(certificate).fingerprint256
      .replaceAll(':', '')
      .toLowerCase(),
    signer
  );
  for (const value of ['0'.repeat(64), undefined]) {
    pinTo(value);
    const other = sign();
    assert.equal(other.status, 1);
    assert.match(other.stderr, /not the reviewed one/);
    assert.equal(existsSync(join(out, 'signed.aab')), false);
  }
  pinTo(signer);

  assert.equal(sign({ MOBILE_RN_UPLOAD: 'true' }).status, 0);
  assert(existsSync(kept));

  for (const [overrides, message] of [
    [{ GOOGLE_PLAY_TRACK: 'production' }, /another Play track/],
    [{ GOOGLE_PLAY_PACKAGE_NAME: 'other' }, /another app/],
    [{ MOBILE_RN_COMPILED_SHA256: '0'.repeat(64) }, /not the file/],
    [{ RUNNER_ENVIRONMENT: 'self-hosted' }, /GitHub-hosted/],
    [{ ANDROID_KEYSTORE_PASSWORD: 'wrong-fixture' }, /could not be read/],
  ]) {
    const refused = sign(overrides);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, message);
    assert.equal(existsSync(join(out, 'signed.aab')), false);
  }
});

/** A self-signed certificate with its key, as the deployment bundle stores it. */
function appleKey(dir, name) {
  const file = (extension) => join(dir, `${name}.${extension}`);
  const openssl = (...args) =>
    execFileSync('/usr/bin/openssl', args, { stdio: 'ignore' });
  openssl(
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '30',
    '-subj',
    `/CN=${name}`,
    '-keyout',
    file('pem'),
    '-out',
    file('crt')
  );
  openssl('x509', '-in', file('crt'), '-outform', 'DER', '-out', file('cer'));
  openssl(
    'pkcs12',
    '-export',
    '-inkey',
    file('pem'),
    '-in',
    file('crt'),
    '-passout',
    'pass:p12-fixture',
    '-out',
    file('p12')
  );
  return file;
}

test('iPhone signing gets the key, the certificate and the replaced profile, and nothing else', (t) => {
  const dir = sandbox(t);
  const copy = copyScripts(dir);
  const env = base(dir);
  mkdirSync(env.RUNNER_TEMP, { recursive: true });
  const file = appleKey(dir, 'fixture');
  const connect = join(dir, 'AuthKey.p8');
  writeFileSync(connect, 'connect-fixture');
  const seen = join(dir, 'seen');
  writeFileSync(
    join(copy, 'distribution/build-ios.sh'),
    `printf '%s\\n' "$*" > "${seen}.args"; env > "${seen}.env"\n`
  );
  chmodSync(join(copy, 'distribution/build-ios.sh'), 0o755);
  const sign = (overrides = {}) =>
    spawnSync('bash', ['distribution/sign-store.sh', 'ios', number], {
      cwd: copy,
      encoding: 'utf8',
      env: {
        ...env,
        APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH: file('p12'),
        APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD: 'p12-fixture',
        APPLE_PROVISIONING_PROFILE_PATH: 'bundle-profile',
        APPLE_TEAM_ID: 'ABCDE12345',
        APPLE_BUNDLE_ID: id,
        APP_STORE_CONNECT_PRIVATE_KEY_PATH: connect,
        APP_STORE_CONNECT_API_KEY_ID: 'KEY1234567',
        MOBILE_DEPLOYMENT_CI_TOKEN: 'token-fixture',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'token-fixture',
        MOBILE_RN_APPLE_PROFILE: 'cHJvZmlsZQ==',
        ...overrides,
      },
    });
  const signed = sign();
  assert.equal(signed.status, 0, signed.stderr);
  assert.equal(
    readFileSync(`${seen}.args`, 'utf8').trim(),
    `sign production ${number}`
  );
  const child = readFileSync(`${seen}.env`, 'utf8');
  assert.match(
    child,
    /^MOBILE_RN_APPLE_DISTRIBUTION_KEY=-----BEGIN .*PRIVATE KEY-----$/m
  );
  assert(
    child.includes(
      `MOBILE_RN_APPLE_CERTIFICATE=${readFileSync(file('cer')).toString('base64')}\n`
    )
  );
  assert.match(child, /^MOBILE_RN_APPLE_PROFILE=cHJvZmlsZQ==$/m);
  assert.doesNotMatch(
    child,
    /token-fixture|p12-fixture|bundle-profile|APP_STORE_CONNECT/
  );
  assert.equal(existsSync(connect), false);
  assert.match(
    sign({ MOBILE_RN_APPLE_PROFILE: '' }).stderr,
    /PROFILE is missing/
  );
  assert.match(sign({ APPLE_BUNDLE_ID: 'other' }).stderr, /another app/);
  assert.match(
    sign({ APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD: 'wrong' }).stderr,
    /could not be read/
  );
});

// Runs Apple's own tools. No case gets as far as opening a keychain.
test(
  'iPhone signing refuses a wrong profile or certificate',
  { skip: process.platform !== 'darwin' },
  (t) => {
    const dir = sandbox(t);
    const copy = copyScripts(dir);
    const file = appleKey(dir, 'fixture');
    const other = appleKey(dir, 'other');
    const team = 'ABCDE12345';
    const identityFile = join(copy, 'distribution/identity.json');
    const pin = (certificate) => {
      const changed = structuredClone(identity);
      Object.assign(changed.flavors.production, {
        appleTeamId: team,
        appleCertificateSha256: digest(certificate),
      });
      writeFileSync(identityFile, JSON.stringify(changed));
    };
    const out = join(dir, `build/ios-production-${number}`);
    const bundle = 'MOBILE_RN.xcarchive/Products/Applications/Tuturuuu.app';
    mkdirSync(join(dir, bundle, 'EXConstants.bundle'), { recursive: true });
    mkdirSync(out, { recursive: true });
    writeFileSync(
      join(dir, bundle, 'EXConstants.bundle/app.config'),
      JSON.stringify(config)
    );
    writeFileSync(join(dir, bundle, 'main.jsbundle'), SIGN_IN);
    writeFileSync(join(dir, bundle, 'Tuturuuu'), 'TuturuuuSceneDelegate');
    const plist = (body) =>
      `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${body}</dict></plist>`;
    writeFileSync(
      join(dir, bundle, 'Info.plist'),
      plist(
        '<key>CFBundleExecutable</key><string>Tuturuuu</string>' +
          '<key>UIApplicationSceneManifest</key><dict>' +
          '<key>UIApplicationSupportsMultipleScenes</key><false/>' +
          '<key>UISceneConfigurations</key><dict>' +
          '<key>UIWindowSceneSessionRoleApplication</key><array><dict>' +
          '<key>UISceneDelegateClassName</key><string>TuturuuuSceneDelegate</string>' +
          '</dict></array></dict></dict>'
      )
    );
    const compiled = join(out, 'unsigned.tar.gz');
    execFileSync('tar', ['-czf', compiled, '-C', dir, 'MOBILE_RN.xcarchive'], {
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    const profile = ({
      name = id,
      expires = '2099-01-01T00:00:00Z',
      certificate = file('cer'),
      extra = '',
    } = {}) => {
      const source = join(dir, 'profile.plist');
      const signed = join(dir, 'profile.cms');
      writeFileSync(
        source,
        plist(
          `<key>UUID</key><string>11111111-2222-3333-4444-555555555555</string>
<key>ExpirationDate</key><date>${expires}</date>
<key>TeamIdentifier</key><array><string>${team}</string></array>
<key>DeveloperCertificates</key><array><data>${readFileSync(certificate).toString('base64')}</data></array>
<key>Entitlements</key><dict><key>application-identifier</key><string>${team}.${name}</string>
<key>com.apple.developer.team-identifier</key><string>${team}</string>
<key>com.apple.developer.applesignin</key><array><string>Default</string></array>
<key>get-task-allow</key><false/></dict>${extra}`
        )
      );
      execFileSync(
        '/usr/bin/openssl',
        [
          'smime',
          '-sign',
          '-nodetach',
          '-binary',
          '-outform',
          'DER',
          '-signer',
          file('crt'),
          '-inkey',
          file('pem'),
          '-in',
          source,
          '-out',
          signed,
        ],
        { stdio: 'ignore' }
      );
      return readFileSync(signed).toString('base64');
    };
    const refusal = (value, key = file('pem')) => {
      const result = spawnSync(
        'bash',
        ['distribution/build-ios.sh', 'sign', 'production', number],
        {
          cwd: copy,
          encoding: 'utf8',
          env: {
            ...base(dir),
            HOME: process.env.HOME,
            MOBILE_RN_COMPILED_SHA256: digest(compiled),
            MOBILE_RN_APPLE_DISTRIBUTION_KEY: readFileSync(key, 'utf8'),
            MOBILE_RN_APPLE_CERTIFICATE: readFileSync(file('cer')).toString(
              'base64'
            ),
            MOBILE_RN_APPLE_PROFILE: value,
            MOBILE_RN_APPLE_TEAM_ID: team,
          },
        }
      );
      assert.equal(result.status, 1);
      return result.stderr;
    };
    pin(other('cer'));
    assert.match(refusal(profile()), /not the reviewed one/);
    pin(file('cer'));
    // This profile passes every check; only then does the wrong key stop it.
    assert.match(
      refusal(profile(), other('pem')),
      /^MOBILE_RN build: the signing key does not belong to the certificate$/m
    );
    for (const [options, message] of [
      [{ expires: '2020-01-01T00:00:00Z' }, /has expired/],
      [{ name: `${id}.dev` }, /application id does not match/],
      [
        { extra: '<key>ProvisionedDevices</key><array/>' },
        /App Store profile is required/,
      ],
    ]) {
      const output = refusal(profile(options), other('pem'));
      assert.match(output, message);
      assert.match(output, /^MOBILE_RN build: the profile cannot be used$/m);
    }
    assert.match(
      refusal(profile({ certificate: other('cer') }), other('pem')),
      /another certificate/
    );
    assert.match(refusal('bm90IGEgcHJvZmlsZQ=='), /not readable/);
  }
);
