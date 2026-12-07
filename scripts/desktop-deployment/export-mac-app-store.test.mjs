import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  exportArguments,
  exportOptions,
  redact,
  verifySignatureOutput,
} from './export-mac-app-store.mjs';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

test('the export is a Mac App Store export that keeps the ledger version', () => {
  assert.deepEqual(exportOptions('ABCDE12345'), {
    method: 'app-store-connect',
    destination: 'export',
    signingStyle: 'automatic',
    teamID: 'ABCDE12345',
    manageAppVersionAndBuildNumber: false,
    uploadSymbols: true,
  });
});

test('archive step scrubs every Apple credential from flutter and xcodebuild env', () => {
  const args = exportArguments({
    archive: 'a',
    exportPath: 'b',
    optionsPath: 'c',
    key: { path: 'key.p8', id: 'KEYID', issuer: 'ISSUER' },
  });
  assert.equal(args[0], '-exportArchive');
  assert.ok(args.includes('-allowProvisioningUpdates'));

  const box = mkdtempSync(path.join(tmpdir(), 'mac-cloud-archive-'));
  try {
    const bin = path.join(box, 'bin');
    const flutterEnvLog = path.join(box, 'flutter.env');
    const xcodeEnvLog = path.join(box, 'xcodebuild.env');
    const xcodeArgsLog = path.join(box, 'xcodebuild.args');
    execFileSync('mkdir', ['-p', bin]);

    const writeStub = (name, body) => {
      const target = path.join(bin, name);
      writeFileSync(target, `#!/bin/sh\n${body}\n`);
      chmodSync(target, 0o755);
    };
    writeStub('flutter', `env > "${flutterEnvLog}"`);
    writeStub(
      'xcodebuild',
      `env > "${xcodeEnvLog}"\nprintf '%s\\n' "$@" > "${xcodeArgsLog}"`
    );
    writeStub('lipo', 'echo "x86_64 arm64"');

    const forbidden = {
      APP_STORE_CONNECT_API_KEY_ID: 'SECRETKEY1',
      APP_STORE_CONNECT_ISSUER_ID: '00000000-0000-0000-0000-000000000000',
      APP_STORE_CONNECT_PRIVATE_KEY_PATH: '/tmp/secret.p8',
      API_PRIVATE_KEYS_DIR: '/tmp/private_keys',
      APPLE_DISTRIBUTION_CERTIFICATE_P12_PATH: '/tmp/cert.p12',
      APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD: 'p12-password',
      APPLE_MAC_INSTALLER_CERTIFICATE_P12_PATH: '/tmp/installer.p12',
      APPLE_MAC_INSTALLER_CERTIFICATE_PASSWORD: 'installer-password',
      APPLE_MAC_APPSTORE_PROVISIONING_PROFILE_PATH: '/tmp/profile',
      MOBILE_DEPLOYMENT_CI_TOKEN: 'ci-token',
    };

    execFileSync(
      'bash',
      [
        path.join(
          REPO_ROOT,
          'scripts/desktop-deployment/mac-app-store-cloud-build.sh'
        ),
        'archive',
        '0.27.58',
        '1000038',
      ],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          ...forbidden,
          PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        },
        stdio: 'pipe',
      }
    );

    const flutterEnv = readFileSync(flutterEnvLog, 'utf8');
    const xcodeEnv = readFileSync(xcodeEnvLog, 'utf8');
    for (const [key, value] of Object.entries(forbidden)) {
      assert.doesNotMatch(flutterEnv, new RegExp(`^${key}=`, 'mu'));
      assert.doesNotMatch(xcodeEnv, new RegExp(`^${key}=`, 'mu'));
      assert.ok(!flutterEnv.includes(value));
      assert.ok(!xcodeEnv.includes(value));
    }
    const xcodeArgs = readFileSync(xcodeArgsLog, 'utf8').split('\n');
    for (const expected of [
      'CODE_SIGN_STYLE=Manual',
      'CODE_SIGN_IDENTITY=-',
      'CODE_SIGNING_REQUIRED=NO',
      'CODE_SIGNING_ALLOWED=NO',
      'TUTURUUU_RELEASE_ENTITLEMENTS=Runner/AppStore.entitlements',
      'RUNTIME_EXCEPTION_ALLOW_JIT=NO',
      'archive',
    ])
      assert.ok(xcodeArgs.includes(expected), `missing ${expected}`);
    assert.ok(!xcodeArgs.includes('-allowProvisioningUpdates'));
    assert.ok(!xcodeArgs.includes('-authenticationKeyPath'));
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
});

test('export phase runs signing-guard before and after export-mac-app-store', () => {
  const script = readFileSync(
    new URL('./mac-app-store-cloud-build.sh', import.meta.url),
    'utf8'
  );
  const before = script.indexOf('signing-guard.mjs before');
  const exported = script.indexOf('export-mac-app-store.mjs');
  const after = script.indexOf('signing-guard.mjs after');
  assert.ok(before > 0 && before < exported && exported < after);
});

test('key identifiers are removed from Xcode output', () => {
  assert.equal(
    redact('-authenticationKeyID KEYID -i ISSUER KEYID', [
      'KEYID',
      'ISSUER',
      '',
    ]),
    '-authenticationKeyID [redacted] -i [redacted] [redacted]'
  );
});

test('verifySignatureOutput requires distribution identities and rejects ad-hoc or wrong team', () => {
  const validPkg =
    'Status: signed by a developer certificate issued by Apple for distribution\n1. 3rd Party Mac Developer Installer: Tuturuuu (ABCDE12345)\n';
  const validApp =
    'Authority=Apple Distribution: Tuturuuu (ABCDE12345)\nTeamIdentifier=ABCDE12345\n';
  verifySignatureOutput({
    pkgSignature: validPkg,
    appSignature: validApp,
    teamId: 'ABCDE12345',
  });
  verifySignatureOutput({
    pkgSignature: '1. Mac Installer Distribution: Tuturuuu (ABCDE12345)\n',
    appSignature:
      'Authority=Mac App Distribution: Tuturuuu (ABCDE12345)\nTeamIdentifier=ABCDE12345\n',
    teamId: 'ABCDE12345',
  });
  assert.throws(
    () =>
      verifySignatureOutput({
        pkgSignature: '1. Developer ID Installer: Tuturuuu (ABCDE12345)\n',
        appSignature: validApp,
        teamId: 'ABCDE12345',
      }),
    /Mac Installer Distribution/u
  );
  assert.throws(
    () =>
      verifySignatureOutput({
        pkgSignature: validPkg,
        appSignature: 'Signature=adhoc\nTeamIdentifier=not set\n',
        teamId: 'ABCDE12345',
      }),
    /ad-hoc/u
  );
  assert.throws(
    () =>
      verifySignatureOutput({
        pkgSignature: validPkg,
        appSignature:
          'Authority=Apple Distribution: Other (OTHER99999)\nTeamIdentifier=OTHER99999\n',
        teamId: 'ABCDE12345',
      }),
    /Apple Distribution/u
  );
});
