import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runWithAppleBundle } from './with-apple-bundle.mjs';

const PEM =
  '-----BEGIN PRIVATE KEY-----\nsynthetic-mac-key\n-----END PRIVATE KEY-----';

// A fetch script standing in for fetch-apple-bundle.sh: it hydrates the shared
// bundle key and records which MAC_STORE_ASC_* variables it could see.
function setup() {
  const box = mkdtempSync(path.join(tmpdir(), 'with-apple-mac-key-'));
  const fetchSeen = path.join(box, 'fetch-seen.txt');
  const fakeFetch = path.join(box, 'fake-fetch.sh');
  writeFileSync(
    fakeFetch,
    `#!/bin/sh
set -eu
shift
env_json=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--env-json" ]; then env_json="$2"; shift 2; else shift 2; fi
done
printf '%s' "\${MAC_STORE_ASC_PRIVATE_KEY:-}\${MAC_STORE_ASC_KEY_ID:-}\${MAC_STORE_ASC_ISSUER_ID:-}" > "${fetchSeen}"
printf '{"APP_STORE_CONNECT_API_KEY_ID":"BUNDLEKEY1","APP_STORE_CONNECT_ISSUER_ID":"bundle-issuer","APP_STORE_CONNECT_PRIVATE_KEY_PATH":"/bundle/key.p8"}\\n' > "$env_json"
`
  );
  chmodSync(fakeFetch, 0o755);
  return { box, fakeFetch, fetchSeen };
}

const macEnv = (box, extra = {}) => ({
  ...process.env,
  RUNNER_TEMP: box,
  MAC_STORE_ASC_KEY_ID: 'MACSTORE12',
  MAC_STORE_ASC_ISSUER_ID: 'mac-issuer',
  MAC_STORE_ASC_PRIVATE_KEY: PEM,
  ...extra,
});

function probeScript(box) {
  const out = path.join(box, 'child.json');
  const script = `node -e "
const fs=require('fs');
const p=process.env.APP_STORE_CONNECT_PRIVATE_KEY_PATH;
fs.writeFileSync('${out}', JSON.stringify({
  id:process.env.APP_STORE_CONNECT_API_KEY_ID,
  issuer:process.env.APP_STORE_CONNECT_ISSUER_ID,
  keyPath:p,
  keysDir:process.env.API_PRIVATE_KEYS_DIR||null,
  keyExists:fs.existsSync(p),
  keyBody:fs.existsSync(p)?fs.readFileSync(p,'utf8'):null,
  keyMode:fs.existsSync(p)?fs.statSync(p).mode&0o777:null,
  leaked:['MAC_STORE_ASC_KEY_ID','MAC_STORE_ASC_ISSUER_ID','MAC_STORE_ASC_PRIVATE_KEY'].filter((n)=>n in process.env),
}))"`;
  return { out, script };
}

test('mac store steps use the environment key, hide the variables and delete the file', async () => {
  const { box, fakeFetch, fetchSeen } = setup();
  try {
    for (const step of ['macos-preflight', 'macos-upload', 'macos-verify']) {
      const { out, script } = probeScript(box);
      const status = await runWithAppleBundle(
        [step, '--', 'sh', '-c', script],
        { env: macEnv(box), fetchScript: fakeFetch }
      );
      assert.equal(status, 0);
      const child = JSON.parse(readFileSync(out, 'utf8'));
      assert.equal(child.id, 'MACSTORE12');
      assert.equal(child.issuer, 'mac-issuer');
      assert.ok(child.keyPath.endsWith('/private_keys/AuthKey_MACSTORE12.p8'));
      assert.equal(path.dirname(child.keyPath), child.keysDir);
      assert.equal(child.keyExists, true);
      assert.equal(child.keyBody, `${PEM}\n`);
      assert.equal(child.keyMode, 0o600);
      assert.deepEqual(child.leaked, []);
      assert.equal(existsSync(child.keyPath), false);
      assert.equal(readFileSync(fetchSeen, 'utf8'), '');
    }
    assert.deepEqual(
      readdirSync(box).filter((entry) => entry.startsWith('apple-bundle-')),
      []
    );
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
});

test('other bundle steps keep the bundle key but never see the mac variables', async () => {
  const { box, fakeFetch } = setup();
  try {
    const { out, script } = probeScript(box);
    const status = await runWithAppleBundle(
      ['macos-listing', '--', 'sh', '-c', script],
      { env: macEnv(box), fetchScript: fakeFetch }
    );
    assert.equal(status, 0);
    const child = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(child.id, 'BUNDLEKEY1');
    assert.equal(child.keyPath, '/bundle/key.p8');
    assert.deepEqual(child.leaked, []);
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
});

test('without the secret the mac steps keep the bundle key', async () => {
  const { box, fakeFetch } = setup();
  try {
    const { out, script } = probeScript(box);
    const env = macEnv(box);
    delete env.MAC_STORE_ASC_PRIVATE_KEY;
    const status = await runWithAppleBundle(
      ['macos-upload', '--', 'sh', '-c', script],
      { env, fetchScript: fakeFetch }
    );
    assert.equal(status, 0);
    const child = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(child.id, 'BUNDLEKEY1');
    assert.deepEqual(child.leaked, []);
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
});

test('a malformed mac key fails closed before any command runs', async () => {
  const bad = [
    { MAC_STORE_ASC_KEY_ID: 'short' },
    { MAC_STORE_ASC_KEY_ID: 'lowercase1' },
    { MAC_STORE_ASC_KEY_ID: undefined },
    { MAC_STORE_ASC_ISSUER_ID: '' },
    { MAC_STORE_ASC_PRIVATE_KEY: 'not a pem' },
  ];
  for (const extra of bad) {
    const { box, fakeFetch } = setup();
    try {
      const ran = path.join(box, 'ran');
      await assert.rejects(
        runWithAppleBundle(
          ['macos-upload', '--', 'sh', '-c', `touch "${ran}"`],
          { env: macEnv(box, extra), fetchScript: fakeFetch }
        )
      );
      assert.equal(existsSync(ran), false);
      assert.deepEqual(
        readdirSync(box).filter((entry) => entry.startsWith('apple-bundle-')),
        []
      );
    } finally {
      rmSync(box, { recursive: true, force: true });
    }
  }
});

test('the key file is removed when the command fails', async () => {
  const { box, fakeFetch } = setup();
  try {
    const marker = path.join(box, 'key-path.txt');
    const status = await runWithAppleBundle(
      [
        'macos-upload',
        '--',
        'sh',
        '-c',
        `printf '%s' "$APP_STORE_CONNECT_PRIVATE_KEY_PATH" > "${marker}"; exit 9`,
      ],
      { env: macEnv(box), fetchScript: fakeFetch }
    );
    assert.equal(status, 9);
    const keyPath = readFileSync(marker, 'utf8');
    assert.ok(keyPath.startsWith(box));
    assert.equal(existsSync(keyPath), false);
    assert.equal(statSync(box).isDirectory(), true);
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
});
