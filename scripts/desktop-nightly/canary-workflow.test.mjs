import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  assertGate,
  inspect,
  inspectionFailure,
} from '../desktop-canary/ci-audit.mjs';
import { readInfo } from '../desktop-canary/verify/app-info.mjs';
import { buildNumber } from '../desktop-canary/ci-pin.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const workflow = read('../../.github/workflows/desktop-nightly-release.yaml');
const [nightly, canary] = workflow.split('\n  canary-admission:\n');
const [admit, build, sign] = canary.split(
  /\n  canary-(?:build|sign|start):\n/u
);

test('Canary and Nightly cannot run together or reuse a run number', () => {
  assert.equal(
    nightly.match(/^    if: inputs\.canary != true &&/gmu)?.length,
    3
  );
  for (const job of [admit, build, sign]) {
    const gate = job
      .split('\n')
      .find((line) => line.includes('github.event_name'));
    for (const part of [
      "github.event_name == 'workflow_dispatch'",
      'inputs.canary && !inputs.update_test',
      "github.ref == 'refs/heads/main'",
      'github.ref_protected',
      'github.sha == inputs.expected_sha',
      "github.repository == 'tutur3u/platform'",
      'github.run_attempt == 1',
    ])
      assert.ok(gate.includes(part));
    assert.ok(!gate.includes('||'));
  }
  assert.equal(buildNumber('123'), '144');
  for (const value of ['0', '01', '-1', '1.1', '1000000000', ''])
    assert.throws(() => buildNumber(value), /run number/u);
});

test('only encrypted objects cross jobs and signing never launches the app', () => {
  assert.doesNotMatch(
    canary,
    /release-files|releases\.json|personal-browser|contents: write|continue-on-error|canary-start|smoke\.mjs/u
  );
  assert.match(build, /--publish never/u);
  assert.ok(
    build.includes('scripts/desktop-canary/{prepare,ci-transport}.test.mjs')
  );
  assert.match(build, /node --test scripts\/desktop-canary\/\*\.test\.mjs/u);
  assert.doesNotMatch(build, /secrets\.|LUMEN_ENGINE|ENGINE_URL/u);
  assert.match(sign, /^    environment: desktop-beta$/mu);
  assert.match(sign, /^    runs-on: macos-15$/mu);
  assert.match(sign, /package-manager-cache: false/u);
  assert.doesNotMatch(
    sign,
    /prepare\.mjs|actions\/cache|node_modules|\b(?:npm|bun|yarn|pnpm|npx)\b/u
  );
  const uploads = canary
    .split('      - uses: actions/upload-artifact@')
    .slice(1);
  assert.equal(uploads.length, 2);
  for (const [index, step] of uploads.entries()) {
    assert.ok(
      step.includes(
        '          path: ' + ['unsigned.age', 'Canary.zip.age'][index] + '\n'
      )
    );
    assert.match(step, /^          retention-days: 1$/mu);
  }
  const privileged = sign
    .split('\n      - ')
    .filter((step) => step.includes('secrets.'));
  assert.equal(privileged.length, 3);
  const fetchStep = privileged.shift();
  assert.match(fetchStep, /CANARY_ENGINE_URL/u);
  assert.doesNotMatch(fetchStep, /SIGNING_AGE_KEY|MACOS_|APP_STORE_CONNECT/u);
  assert.match(privileged[0], /CANARY_SIGNING_AGE_KEY/u);
  assert.doesNotMatch(privileged[0], /APPLE_|MACOS_|APP_STORE_CONNECT/u);
  assert.match(privileged[1], /ci-sign\.mjs sign/u);
  assert.doesNotMatch(privileged[1], /CANARY_SIGNING_AGE_KEY/u);
  for (const field of ['manifest', 'size', 'sha256'])
    assert.ok(privileged[0].includes('needs.canary-build.outputs.' + field));
  assert.ok(
    sign.indexOf('ci-transport.mjs decrypt') <
      sign.indexOf('ci-sign.mjs inspect')
  );
  assert.ok(
    sign.indexOf('ci-sign.mjs inspect') < sign.indexOf('ci-sign.mjs sign')
  );
});

test('require Developer ID checks for both app and engine', () => {
  const gate = [
    "signedAs('com.tuturuuu.desktop.canary')",
    "signedAs('com.tuturuuu.desktop.canary.engine')",
    '113635.100.6.2.6] exists',
    '113635.100.6.1.13] exists',
    'certificate leaf[subject.OU] = "8H6TTBD6T8"',
    "await ask('/usr/bin/codesign', check)",
    "await ask('/usr/bin/codesign', inside)",
  ];
  assertGate(gate.join('\n'));
  for (const line of gate)
    assert.throws(
      () => assertGate(gate.filter((part) => part !== line).join('\n')),
      /Incomplete/u
    );
  assert.throws(() => assertGate(gate.join('\n') + '100.6.1.12]'));
});

test('inspect the unsigned app in the checkout before packing and transport', () => {
  const pack = build.indexOf('run: node scripts/desktop-canary/ci-pack.mjs');
  const encrypt = build.indexOf(
    'node scripts/desktop-canary/ci-transport.mjs unsigned'
  );
  assert.ok(build.indexOf('node_modules/.bin/electron-builder') > 0);
  assert.ok(build.indexOf('node_modules/.bin/electron-builder') < pack);
  assert.ok(pack < encrypt);
});

test('bundle failure diagnostics expose only the failing check', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'canary-audit-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  assert.equal(inspectionFailure(new Error('untrusted value')), null);
  for (const signed of [false, true]) {
    await assert.rejects(
      inspect(folder, signed),
      (error) => inspectionFailure(error) === 'Canary check failed at bundle'
    );
  }
  writeFileSync(join(folder, 'unexpected.txt'), 'fixture');
  await assert.rejects(
    inspect(folder, false),
    (error) => inspectionFailure(error) === 'Canary check failed at files'
  );
});

test(
  'pack replaces the entire Electron transport exception before rejecting incomplete files',
  { skip: process.platform !== 'darwin' },
  (t) => {
    const temp = mkdtempSync(join(tmpdir(), 'canary-pack-'));
    t.after(() => rmSync(temp, { recursive: true, force: true }));
    const app = join(
      temp,
      'canary/apps/desktop/app/release/mac-arm64/Tuturuuu (Canary).app'
    );
    mkdirSync(join(app, 'Contents'), { recursive: true });
    writeFileSync(
      join(app, 'Contents/Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>TuturuuuBuild</key><string>37</string>
<key>NSAppTransportSecurity</key><dict>
<key>NSAllowsArbitraryLoads</key><true/>
<key>NSExceptionDomains</key><dict>
<key>localhost</key><dict><key>NSExceptionAllowsInsecureHTTPLoads</key><true/></dict>
</dict></dict></dict></plist>`
    );
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(
          new URL('../desktop-canary/ci-pack.mjs', import.meta.url)
        ),
      ],
      {
        env: { RUNNER_TEMP: temp, GITHUB_OUTPUT: join(temp, 'output') },
        encoding: 'utf8',
        timeout: 10000,
      }
    );
    assert.equal(result.status, 1);
    assert.equal(result.stderr.trim(), 'Canary check failed at files');
    assert.deepEqual(readInfo(app), {
      TuturuuuBuild: '37',
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: false },
    });
  }
);
