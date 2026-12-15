import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { evaluateExpression } from '../ci/github-expression-test-helper.js';
import { directMacosPlatforms } from './platforms.mjs';

const workflow = await readFile(
  new URL('../../.github/workflows/desktop-beta.yaml', import.meta.url),
  'utf8'
);
const build = workflow.split('\n  build:\n')[1].split('\n  macos-smoke:\n')[0];
const publish = workflow.split('\n  publish:\n')[1];
const dryRun = workflow
  .split('\n  windows-dry-run:\n')[1]
  .split('\n  release-status:\n')[0];
function step(name) {
  const marker = `      - name: ${name}\n`;
  const start = build.indexOf(marker);
  assert(start >= 0, `Missing required step: ${name}`);
  const next = build.indexOf('\n      - ', start + marker.length);
  return build.slice(start, next < 0 ? undefined : next);
}

test('Windows compilation uses only public inputs before selecting signing credentials', () => {
  const windows = step('Build Windows beta');
  assert.match(
    windows,
    /flutter build windows --release --target lib\/main_production\.dart/
  );
  assert.match(
    windows,
    /--dart-define-from-file="\$env:RUNNER_TEMP\/desktop-public\.json"/
  );
  assert.doesNotMatch(windows, /secrets\.|SIGNING|VAULT|certificate/i);
  assert(
    build.indexOf('Build Windows beta') <
      build.indexOf('Select Windows signing mode')
  );
  assert(
    build.indexOf('Select Windows signing mode') <
      build.indexOf('Package Windows beta')
  );
  assert.match(
    step('Install Flutter dependencies'),
    /flutter pub get --enforce-lockfile/
  );
  assert.match(
    step('Select Windows signing mode'),
    /WINDOWS_PFX_PRESENT: \$\{\{ secrets.WINDOWS_SIGNING_CERTIFICATE_PFX_B64 != '' \}\}/
  );
  assert.match(step('Select Windows signing mode'), /windows-signing\.mjs/);
});

test('installed Linux smoke provisions Secret Service before testing the GUI', () => {
  const install = step('Install Linux build dependencies');
  assert.match(install, /\bgnome-keyring libsecret-tools\b/);
  const smoke = step('Validate installed Linux launch and URI activation');
  assert.match(smoke, /apt-get install -y .*Tuturuuu-linux-x64\.deb/);
  assert.match(
    smoke,
    /with-linux-secret-service\.sh xvfb-run -a node scripts\/desktop-deployment\/smoke-linux\.mjs/
  );
});

test('macOS beta validates production Dart defines before compiling', () => {
  const validation = step('Validate macOS production Dart defines');
  assert.match(validation, /if: matrix.platform == 'macos'/);
  assert.match(
    validation,
    /run: node scripts\/mobile-validate-dart-defines\.js "\$RUNNER_TEMP\/desktop-public\.json"/
  );
  assert(
    build.indexOf('Validate public build configuration') <
      build.indexOf('Validate macOS production Dart defines')
  );
  assert(
    build.indexOf('Validate macOS production Dart defines') <
      build.indexOf('Build macOS beta')
  );
});

test('macOS keeps strict signing admission and Windows retains separate direct and vault steps', () => {
  const early = step('Require desktop signing configuration');
  assert.match(early, /if: matrix.platform != 'windows'/);
  assert.match(early, /if \[ "\$SIGNING_READY" != true \]; then/);
  assert.match(early, /exit 1/);
  assert.match(
    step('Sign Windows beta with Infrastructure vault'),
    /steps.windows-signing.outputs.mode == 'vault'/
  );
  assert.match(
    step('Sign Windows beta with Infrastructure vault'),
    /secrets.DESKTOP_WINDOWS_VAULT_CI_TOKEN/
  );
  assert.match(
    step('Package Windows beta'),
    /vars.DESKTOP_SIGNING_SOURCE != 'vault'/
  );
  assert.match(step('Package Windows beta'), /package-ci\.mjs/);
  assert.match(step('Sign and notarize macOS beta'), /package-ci\.mjs/);
  assert.doesNotMatch(workflow, /continue-on-error:/);
});

test('dry run is manual, Windows-only, unsigned, read-only and cannot enter publication', () => {
  assert.match(workflow, /dry_run:[\s\S]*?type: boolean\n {8}default: true/);
  assert.match(
    dryRun,
    /github.event_name == 'workflow_dispatch' && inputs.dry_run/
  );
  assert.match(dryRun, /runs-on: windows-latest/);
  assert.match(dryRun, /permissions:\n {6}actions: read\n {6}contents: read/);
  assert.doesNotMatch(
    dryRun,
    /environment:|secrets\.|id-token:|contents: write|publish\.mjs|package-vault/
  );
  assert.match(dryRun, /verify-publication\.mjs/);
  assert.match(dryRun, /name: desktop-windows-x64-dry-run/);
  assert.match(dryRun, /if-no-files-found: error/);
  assert.match(dryRun, /retention-days: 7/);
  const availability = workflow
    .split('\n  release-status:\n')[1]
    .split('\n  build:\n')[0];
  assert.match(
    availability,
    /github.ref == 'refs\/heads\/main' && !inputs.dry_run/
  );
  assert.match(build, /needs: \[check-ci, validate, release-status, qualify\]/);
  assert.match(publish, /github.ref == 'refs\/heads\/main'/);
});

test('public releases keep selected-platform matrix, checked receipts and provenance gates', () => {
  assert.match(
    build,
    /matrix: \$\{\{ fromJSON\(needs.release-status.outputs.matrix\) \}\}/
  );
  assert.match(
    workflow,
    /DESKTOP_BETA_PLATFORMS: \$\{\{ vars.DESKTOP_BETA_PLATFORMS \}\}/
  );
  const upload = step('Upload isolated beta package');
  assert.match(upload, /name: desktop-beta-\$\{\{ matrix.platform \}\}/);
  assert.match(upload, /if-no-files-found: error/);
  assert.match(upload, /retention-days: 7/);
  assert.match(publish, /verify-publication\.mjs/);
  assert.match(publish, /verify-provenance\.mjs/);
  assert.match(publish, /actions\/attest-build-provenance@/);
});

test('macOS must build successfully before verified publication', () => {
  assert.match(
    publish,
    /needs: \[build, macos-smoke, release-status, qualify\]/
  );
  const expression = publish.match(/^ {4}if: (.+)$/m)[1];
  const events = [
    { eventName: 'push', labels: [], admitted: false },
    { eventName: 'workflow_dispatch', labels: [], admitted: true },
    { eventName: 'pull_request', labels: [], admitted: false },
    { eventName: 'pull_request', labels: ['unrelated'], admitted: false },
    { eventName: 'pull_request', labels: ['ready-for-ci'], admitted: false },
    {
      eventName: 'pull_request',
      labels: ['unrelated', 'ready-for-ci'],
      admitted: false,
    },
  ];
  for (const result of ['success', 'failure', 'skipped', 'cancelled']) {
    for (const dependency of ['build', 'macos-smoke']) {
      for (const { eventName, labels, admitted } of events) {
        const allowed = evaluateExpression(expression, {
          inputs: { dry_run: false },
          needs: {
            qualify: { result: 'success' },
            build: { result: 'success' },
            'macos-smoke': { result: 'success' },
            [dependency]: { result },
            'release-status': {
              outputs: {
                enabled: 'true',
                superseded: 'false',
                platforms: 'macos',
              },
            },
          },
          github: {
            ref: 'refs/heads/main',
            event_name: eventName,
            event:
              eventName === 'pull_request'
                ? { pull_request: { labels: labels.map((name) => ({ name })) } }
                : {},
          },
        });
        assert.equal(
          allowed,
          admitted && result === 'success',
          `${eventName}, labels=${labels.join(',')}, ${dependency}=${result}`
        );
      }
    }
  }
  const names = [
    'Select successful verified platforms',
    'Verify publication prerequisites',
    'Require the smoke-tested disk image',
    'Attest beta packages',
    'Verify signed beta provenance',
    'Publish immutable beta release',
  ];
  const positions = names.map((name) =>
    publish.indexOf(`      - name: ${name}\n`)
  );
  assert(
    positions.every(
      (position, i) => position >= 0 && (!i || position > positions[i - 1])
    )
  );
  assert.ok(
    publish.includes('artifact-ids: ${{ needs.build.outputs.artifact_id }}')
  );
  assert.doesNotMatch(publish, /pattern: desktop-beta-/);
  assert.doesNotMatch(publish, /continue-on-error:/);
});

test('version derivation sees drafts and concurrency queues racing publishers', () => {
  const status = workflow
    .split('\n  release-status:\n')[1]
    .split('\n  build:\n')[0];
  assert.match(
    status,
    /permissions:\n(?: {6}#[^\n]*\n)? {6}actions: read\n {6}contents: write/
  );
  assert.match(
    status,
    /if: steps\.version\.outputs\.superseded == 'true'\n +run: exit 1/
  );
  assert.doesNotMatch(workflow, /\/dispatches|actions: write/);
  assert.match(status, /version: \$\{\{ steps.version.outputs.version \}\}/);
  assert.match(status, /build: \$\{\{ steps.version.outputs.build \}\}/);
  assert.match(status, /fetch-depth: 0/);
  assert.match(status, /GITHUB_TOKEN: \$\{\{ github.token \}\}/);
  assert.match(status, /run: node scripts\/app-version\/allocate\.mjs/);
  assert.match(
    publish,
    /concurrency:\n {6}group: desktop-beta-production-publish\n {6}cancel-in-progress: false\n {6}queue: max/
  );
  assert.match(
    publish,
    /if: failure\(\) && steps.publication.outputs.draft_tag != ''/
  );
  assert.match(
    publish,
    /DESKTOP_DRAFT_TAG: \$\{\{ steps.publication.outputs.draft_tag \}\}/
  );
  assert.match(
    publish,
    /run: node scripts\/desktop-deployment\/cleanup-draft\.mjs/
  );
});

test('derived DESKTOP_VERSION reaches all three platform builds and publication', () => {
  for (const job of [build, publish])
    assert.match(
      job,
      /DESKTOP_VERSION: \$\{\{ needs.release-status.outputs.version \}\}/
    );
  for (const [name, flag] of [
    ['Build Windows beta', '--build-name="$env:DESKTOP_VERSION"'],
    ['Build macOS beta', '--build-name="$DESKTOP_VERSION"'],
    ['Build Linux beta', '--build-name="$DESKTOP_VERSION"'],
    // The shared ledger build orders same-version rebuilds in the updater.
    [
      'Build Windows beta',
      '--dart-define=DESKTOP_RELEASE_RUN_ID="$env:DESKTOP_BUILD"',
    ],
    ['Build macOS beta', '--build-number="$DESKTOP_BUILD"'],
    [
      'Build Linux beta',
      '--dart-define=DESKTOP_RELEASE_RUN_ID="$DESKTOP_BUILD"',
    ],
  ])
    assert.ok(
      step(name).includes(flag),
      `${name} must embed the derived version`
    );
  assert.match(publish, /run: node scripts\/desktop-deployment\/publish\.mjs/);
});

test('a main dispatch can only narrow the desktop allowlist to macOS', () => {
  for (const value of [undefined, 'macos', 'linux,macos,windows'])
    assert.deepEqual(directMacosPlatforms(value), ['macos']);
  for (const value of [
    'windows',
    'linux,windows',
    'macos,macos',
    'macos,other',
  ])
    assert.throws(() => directMacosPlatforms(value));
  assert.match(workflow, /platforms\.mjs --macos-only/);
  assert.doesNotMatch(workflow, /^  push:/m);
  assert.equal(workflow.includes('refs/heads/production'), false);
});

test('direct profile admission precedes allocation and signing with no vault fallback', () => {
  const status = workflow
    .split('\n  release-status:\n')[1]
    .split('\n  build:\n')[0];
  assert.match(status, /environment: desktop-beta/);
  assert.ok(status.indexOf('PROFILE_READY:') < status.indexOf('allocate.mjs'));
  const profile = 'MACOS_DEVELOPER_ID_PROFILE_B64';
  const secrets = {
    [profile]: 'fixture',
    MACOS_CERTIFICATE_P12_B64: 'fixture',
    MACOS_CERTIFICATE_PASSWORD: 'fixture',
    APP_STORE_CONNECT_API_KEY_ID: 'fixture',
    APP_STORE_CONNECT_ISSUER_ID: 'fixture',
    APP_STORE_CONNECT_PRIVATE_KEY_P8_B64: 'fixture',
    DESKTOP_MACOS_VAULT_CI_TOKEN: 'fixture',
  };
  const vars = { APPLE_TEAM_ID: 'fixture', MACOS_SIGNING_IDENTITY: 'fixture' };
  const context = { vars, secrets, matrix: { platform: 'macos' } };
  for (const block of [status, step('Require desktop signing configuration')]) {
    const expression = block.match(
      /(?:PROFILE|SIGNING)_READY: \$\{\{ (.+) \}\}/
    )[1];
    assert.equal(evaluateExpression(expression, context), true);
    assert.equal(
      evaluateExpression(expression, {
        ...context,
        vars: { ...vars, DESKTOP_SIGNING_SOURCE: 'environment' },
      }),
      true
    );
    assert.equal(
      evaluateExpression(expression, {
        ...context,
        secrets: { ...secrets, [profile]: '' },
      }),
      false
    );
    for (const name of Object.keys(secrets)) {
      if (name === 'DESKTOP_MACOS_VAULT_CI_TOKEN') continue;
      assert.equal(
        evaluateExpression(expression, {
          ...context,
          secrets: { ...secrets, [name]: '' },
        }),
        false,
        name
      );
    }
    for (const mode of ['vault', 'unknown'])
      assert.equal(
        evaluateExpression(expression, {
          ...context,
          vars: { ...vars, DESKTOP_SIGNING_SOURCE: mode },
        }),
        false
      );
  }
  const signer = step('Sign and notarize macOS beta');
  assert.match(
    signer,
    /MACOS_DEVELOPER_ID_PROFILE_B64: \$\{\{ secrets.MACOS_DEVELOPER_ID_PROFILE_B64 \}\}/
  );
  assert.doesNotMatch(
    workflow.replace(signer, ''),
    /MACOS_DEVELOPER_ID_PROFILE_B64:/
  );
  assert.doesNotMatch(workflow, /APPLE_MAC_APPSTORE_PROVISIONING_PROFILE/);
});

test('protected jobs recheck exact evidence and only a successful publication updates the ledger', () => {
  for (const job of [build, publish]) {
    assert.match(job, /environment: desktop-beta/);
    assert.match(job, /ref: \$\{\{ github.sha \}\}/);
    assert.equal(
      job.match(/uses: \.\/.github\/actions\/recheck-beta-release/g)?.length,
      2
    );
  }
  assert.ok(
    build.lastIndexOf('recheck-beta-release') <
      build.indexOf('Sign and notarize macOS beta')
  );
  assert.ok(
    build.lastIndexOf('recheck-beta-release') >
      build.indexOf('flutter build macos')
  );
  const publication = publish
    .split('id: publication\n')[1]
    .split('\n      - ')[0];
  assert.match(publication, /if: steps.coordinator.outputs.publish == 'true'/);
  assert.match(publication, /EXPECTED_SHA: \$\{\{ inputs.expected_sha \}\}/);
  assert.match(
    publication,
    /BETA_EVIDENCE: \$\{\{ needs.qualify.outputs.evidence \}\}/
  );
  assert.match(
    publish,
    /published: \$\{\{ steps.publication.outcome == 'success' \}\}/
  );
  assert.match(publish, /needs.publish.outputs.published == 'true'/);
  const gates = [
    'phase: begin',
    'phase: check',
    'Attest beta packages',
    'Verify signed beta provenance',
    'phase: check',
    '--assert-current',
    'id: publication',
    'phase: finish',
  ];
  let position = -1;
  for (const marker of gates) {
    const index = publish.indexOf(marker, position + 1);
    assert.ok(index > position, marker);
    position = index;
  }
});

test('desktop registration and lease checks require production enforcement', () => {
  const phases = publish
    .split('uses: ./.github/actions/deploy-coordinator')
    .slice(1);
  assert.equal(phases.length, 4);
  for (const [i, phase] of ['begin', 'check', 'check', 'finish'].entries()) {
    const block = phases[i].split('\n      - ')[0];
    assert.match(block, new RegExp('phase: ' + phase + '\\n'));
    assert.match(block, /project: desktop-beta\n/);
    assert.match(block, /^          environment: production$/m);
    assert.match(block, /^          mode: \$\{\{ .+ \}\}$/m);
    assert.doesNotMatch(block, /break-glass/);
  }
  const guard = publish.indexOf('test -n "$DEPLOYMENT_ID"');
  assert.ok(guard > publish.indexOf('phase: begin'));
  assert.ok(guard < publish.indexOf('phase: check'));
  assert.match(
    publish,
    /DEPLOYMENT_ID: \$\{\{ steps.coordinator.outputs.deployment-id \}\}/
  );
  assert.doesNotMatch(publish, /outputs.publish != 'false'/);
});

test('only desktop can opt into stronger coordination while the fleet observes', () => {
  const modes = [
    ...workflow.matchAll(/^          (?:mode|MODE): (\$\{\{ .+ \}\})$/gm),
  ];
  assert.equal(modes.length, 6);
  for (const [, expression] of modes) {
    const modesToCheck = [undefined, '', 'other', 'off', 'observe', 'enforce'];
    for (const globalMode of modesToCheck) {
      for (const desktop of [undefined, 'off', 'observe', 'enforce']) {
        const actual = evaluateExpression(expression, {
          vars: {
            DEPLOY_COORDINATOR_MODE: globalMode,
            DESKTOP_BETA_COORDINATOR_MODE: desktop,
          },
        });
        const expected =
          globalMode === 'enforce' ||
          (globalMode === 'observe' && desktop === 'enforce');
        assert.equal(actual === 'enforce', expected);
      }
    }
  }
  assert.equal(workflow.match(/test "\$MODE" = enforce/g)?.length, 2);
});
