import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runWithAppleBundle } from './with-apple-bundle.mjs';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

function bundleFile(text) {
  const buf = Buffer.from(text, 'utf8');
  return {
    base64: buf.toString('base64'),
    size: buf.byteLength,
    sha256: createHash('sha256').update(buf).digest('hex'),
  };
}

test('hydrate-bundle --env-json writes 0600 JSON and never touches GITHUB_ENV', () => {
  const box = mkdtempSync(path.join(tmpdir(), 'hydrate-env-json-'));
  try {
    const githubEnv = path.join(box, 'github.env');
    writeFileSync(githubEnv, '');
    const envJson = path.join(box, 'hydrated.json');
    const bundlePath = path.join(box, 'bundle.json');
    const mobileRoot = path.join(box, 'mobile');
    mkdirSync(mobileRoot, { recursive: true });
    writeFileSync(
      bundlePath,
      JSON.stringify({
        environment: 'production',
        platform: 'ios',
        envFile: 'API_BASE_URL=https://tuturuuu.com/api\n',
        scalarValues: {
          APPLE_BUNDLE_ID: 'com.tuturuuu.app.mobile',
          APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD: 'cert-pw',
          APPLE_TEAM_ID: 'ABCDE12345',
          APP_STORE_CONNECT_API_KEY_ID: 'KEY1234567',
          APP_STORE_CONNECT_ISSUER_ID: 'issuer-uuid',
        },
        files: {
          ios_google_service_info_plist: bundleFile('<plist/>'),
          apple_distribution_certificate_p12: bundleFile('p12-bytes'),
          apple_app_store_provisioning_profile: bundleFile('profile-bytes'),
          app_store_connect_private_key_p8: bundleFile('p8-key-bytes'),
        },
      })
    );

    execFileSync(
      process.execPath,
      [
        path.join(REPO_ROOT, 'scripts/mobile-deployment/hydrate-bundle.mjs'),
        '--platform',
        'ios',
        '--bundle',
        bundlePath,
        '--mobile-root',
        mobileRoot,
        '--env-json',
        envJson,
      ],
      {
        env: { ...process.env, GITHUB_ENV: githubEnv, RUNNER_TEMP: box },
        stdio: 'pipe',
      }
    );

    assert.equal(readFileSync(githubEnv, 'utf8'), '');
    // Mode and contents come from one open handle, so the file cannot change
    // between the permission check and the read.
    const envJsonFd = openSync(envJson, 'r');
    let envJsonText;
    try {
      assert.equal(fstatSync(envJsonFd).mode & 0o777, 0o600);
      envJsonText = readFileSync(envJsonFd, 'utf8');
    } finally {
      closeSync(envJsonFd);
    }
    const hydrated = JSON.parse(envJsonText);
    assert.equal(hydrated.APP_STORE_CONNECT_API_KEY_ID, 'KEY1234567');
    assert.ok(existsSync(hydrated.APP_STORE_CONNECT_PRIVATE_KEY_PATH));
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
});

test('with-apple-bundle passes credentials only to the child and removes key files on exit and failure', async () => {
  const box = mkdtempSync(path.join(tmpdir(), 'with-apple-bundle-'));
  try {
    const githubEnv = path.join(box, 'github.env');
    writeFileSync(githubEnv, '');
    const fakeFetch = path.join(box, 'fake-fetch.sh');
    const keyMarker = path.join(box, 'key-path.txt');
    writeFileSync(
      fakeFetch,
      `#!/bin/sh
set -eu
name="$1"; shift
env_json=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--env-json" ]; then env_json="$2"; shift 2; else shift 2; fi
done
test -z "\${GITHUB_ENV:-}"
key_file="$RUNNER_TEMP/AuthKey_TEST123456.p8"
printf 'synthetic-key' > "$key_file"
printf '{"APP_STORE_CONNECT_API_KEY_ID":"TEST123456","APP_STORE_CONNECT_PRIVATE_KEY_PATH":"%s"}\\n' "$key_file" > "$env_json"
`
    );
    chmodSync(fakeFetch, 0o755);

    const status = await runWithAppleBundle(
      [
        'macos-upload',
        '--',
        'sh',
        '-c',
        `test "$APP_STORE_CONNECT_API_KEY_ID" = TEST123456 && test -f "$APP_STORE_CONNECT_PRIVATE_KEY_PATH" && printf '%s' "$APP_STORE_CONNECT_PRIVATE_KEY_PATH" > "${keyMarker}" && exit 7`,
      ],
      {
        env: { ...process.env, RUNNER_TEMP: box, GITHUB_ENV: githubEnv },
        fetchScript: fakeFetch,
      }
    );

    assert.equal(status, 7);
    assert.equal(readFileSync(githubEnv, 'utf8'), '');
    const observedKeyPath = readFileSync(keyMarker, 'utf8');
    assert.ok(observedKeyPath.startsWith(box));
    assert.equal(existsSync(observedKeyPath), false);
    assert.deepEqual(
      readdirSync(box).filter((entry) => entry.startsWith('apple-bundle-')),
      []
    );
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
});
