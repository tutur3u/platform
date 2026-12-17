import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { evaluateExpression } from '../ci/github-expression-test-helper.js';
import { parsePlatforms, platformsStartedBy } from './platforms.mjs';

const workflow = await readFile(
  new URL('../../.github/workflows/desktop-beta.yaml', import.meta.url),
  'utf8'
);
const packaging = await readFile(
  new URL('./package-ci.mjs', import.meta.url),
  'utf8'
);
const build = workflow.split('\n  build:\n')[1].split('\n  sign-macos:\n')[0];
const sign = workflow
  .split('\n  sign-macos:\n')[1]
  .split('\n  macos-smoke:\n')[0];
const discard = workflow
  .split('\n  discard-staged:\n')[1]
  .split('\n  report-beta-status:\n')[0];
const smoke = workflow
  .split('\n  macos-smoke:\n')[1]
  .split('\n  approval-summary:\n')[0];
const summary = workflow
  .split('\n  approval-summary:\n')[1]
  .split('\n  publish:\n')[0];
const publish = workflow.split('\n  publish:\n')[1];
const dryRun = workflow
  .split('\n  windows-dry-run:\n')[1]
  .split('\n  release-status:\n')[0];
function step(name, job = build) {
  const marker = `      - name: ${name}\n`;
  const start = job.indexOf(marker);
  assert(start >= 0, `Missing required step: ${name}`);
  const next = job.indexOf('\n      - ', start + marker.length);
  return job.slice(start, next < 0 ? undefined : next);
}
// One dispatch of the approved commit in which every platform passed.
const passed = () => ({
  inputs: { dry_run: false },
  github: {
    ref: 'refs/heads/main',
    event_name: 'workflow_dispatch',
    event: {},
  },
  needs: {
    qualify: { result: 'success' },
    'release-status': {
      result: 'success',
      outputs: { enabled: 'true', superseded: 'false' },
    },
    build: {
      result: 'success',
      outputs: {
        macos_bundle_sha256: 'a',
        windows_sha256: 'b',
        linux_sha256: 'c',
      },
    },
    'sign-macos': { result: 'success', outputs: { release_id: '159' } },
    'macos-smoke': { result: 'success', outputs: { sha256: 'd' } },
    'approval-summary': { result: 'success' },
  },
});
const condition = (job) => job.match(/^ {4}if: (.+)$/m)[1];
function admits(job, change = () => {}) {
  const context = passed();
  change(context);
  return evaluateExpression(condition(job), context);
}

test('compilation uses only public inputs', () => {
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
  assert.match(
    step('Install Flutter dependencies'),
    /flutter pub get --enforce-lockfile/
  );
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

test('build jobs hold no credential, restore no cache and upload only unsigned packages', () => {
  assert.match(
    build,
    /setup-flutter-with-cache\n {8}with:\n(?: {10}.+\n)* {10}cache: "false"\n/
  );
  assert.doesNotMatch(
    build,
    /secrets\.|environment:|id-token|deployments:|: write|github\.token/
  );
  assert.match(
    build,
    /DESKTOP_PUBLIC_CONFIG: \$\{\{ needs.release-status.outputs.public_config \}\}/
  );
  assert.match(step('Pack the unsigned macOS app'), /DESKTOP_STAGE: bundle\n/);
  // A signed package in an artifact is public before anyone approves it.
  const guard = build.indexOf('unsigned-package.mjs');
  assert.ok(guard > build.indexOf('smoke-windows.ps1'));
  assert.ok(guard < build.indexOf('- name: Upload the unsigned package'));
  assert.match(step('Upload the unsigned macOS app'), /\/desktop-unsigned\/\*/);
  for (const job of [sign, discard, publish])
    assert.doesNotMatch(job, /upload-artifact/);
  const digests = build.indexOf('- name: Report the finished package');
  assert.ok(digests > build.lastIndexOf('upload-artifact'));
  assert.doesNotMatch(workflow, /continue-on-error:/);
});

test('a failed test or a crossed digest cannot reach publication', () => {
  // One failing platform must not cancel the others.
  assert.match(build, /\n {4}strategy:\n {6}fail-fast: false\n/);
  // Exact commands: an added fallback would hide a failed test.
  const smokes = workflow
    .split('\n')
    .filter((line) => /desktop-deployment\/smoke-/.test(line));
  assert.equal(smokes.length, 4);
  for (const line of smokes) assert.match(line, /smoke-\w+\.(?:ps1|mjs)$/);
  // A skipped test must not count as passed, and neither may a failed one.
  for (const [name, platform] of [
    ['Smoke installed Windows beta', 'windows'],
    ['Validate installed Linux launch and URI activation', 'linux'],
  ])
    assert.equal(
      step(name).split('\n')[1],
      `        if: matrix.platform == '${platform}'`
    );
  assert.doesNotMatch(step('Report the finished package'), /\bif:/);
  assert.equal(build.match(/always\(\)|failure\(\)|cancelled\(\)/g).length, 1);
  assert.match(step('Remove public build input'), /if: always\(\)/);
  // Cancelling a run stops signing, testing and publishing.
  for (const job of [sign, smoke, summary, publish])
    assert.match(condition(job), /^\((?:always\(\) && )?!cancelled\(\) && /);
  for (const platform of ['Windows', 'Linux'])
    assert.ok(
      step(`Download the tested ${platform} package`, publish).includes(
        `name: desktop-beta-${platform.toLowerCase()}\n`
      )
    );
  // Anyone signed in to GitHub can download these until they expire.
  for (const days of workflow.match(/retention-days: \d+/g))
    assert.equal(days, 'retention-days: 7');
  assert.equal(
    workflow.match(/retention-days:/g).length,
    workflow.match(/upload-artifact@/g).length
  );
  // No checkout leaves the job token on disk.
  assert.equal(
    workflow.match(/uses: actions\/checkout@/g).length,
    workflow.match(/persist-credentials: false\n/g).length
  );
  assert.match(
    step('Smoke installed Windows beta'),
    /\n {8}run: pwsh -NoProfile -File scripts\/desktop-deployment\/smoke-windows\.ps1(?:\n *#.*)*$/
  );
  assert.match(
    step('Validate installed Linux launch and URI activation'),
    /\n {8}run: \|\n(?: {10}[^\n|;&]+\n)+ {10}bash [^\n|;&]+ xvfb-run -a node scripts\/desktop-deployment\/smoke-linux\.mjs(?:\n *#.*)*$/
  );
  const lines = (job) => job.split('\n').map((line) => line.trim());
  for (const [job, expected] of [
    [
      build,
      [
        'macos_bundle_sha256: ${{ steps.ready.outputs.macos }}',
        'windows_sha256: ${{ steps.ready.outputs.windows }}',
        'linux_sha256: ${{ steps.ready.outputs.linux }}',
        'PLATFORM: ${{ matrix.platform }}',
        'SHA256: ${{ steps.package.outputs.sha256 || steps.macos-bundle.outputs.sha256 }}',
        'run: echo "$PLATFORM=$SHA256" >> "$GITHUB_OUTPUT"',
        'id: ready',
        'id: package',
        'id: macos-bundle',
      ],
    ],
    [
      sign,
      [
        'release_id: ${{ steps.stage.outputs.release_id }}',
        'sha256: ${{ steps.stage.outputs.sha256 }}',
        'id: stage',
      ],
    ],
    [
      summary,
      [
        'TESTED_WINDOWS_SHA256: ${{ needs.build.outputs.windows_sha256 }}',
        'TESTED_MACOS_SHA256: ${{ needs.macos-smoke.outputs.sha256 }}',
        'TESTED_LINUX_SHA256: ${{ needs.build.outputs.linux_sha256 }}',
        'DESKTOP_BETA_PLATFORMS: ${{ needs.release-status.outputs.platforms }}',
      ],
    ],
    [
      publish,
      [
        'TESTED_WINDOWS_SHA256: ${{ needs.build.outputs.windows_sha256 }}',
        'TESTED_MACOS_SHA256: ${{ needs.macos-smoke.outputs.sha256 }}',
        'TESTED_LINUX_SHA256: ${{ needs.build.outputs.linux_sha256 }}',
        'packages: ${{ steps.publication.outputs.packages }}',
        'PUBLISHED_PACKAGES: ${{ needs.publish.outputs.packages }}',
      ],
    ],
  ])
    for (const line of expected)
      assert.equal(lines(job).filter((item) => item === line).length, 1, line);
  // Each half of the Mac packaging audits the app it handles.
  const [bundle, signing] = packaging.split("DESKTOP_STAGE === 'sign'");
  assert.ok(
    bundle.lastIndexOf('auditBundle(') <
      bundle.indexOf('await packMacosBundle(')
  );
  assert.ok(bundle.lastIndexOf('auditBundle(') > bundle.indexOf("'bundle'"));
  assert.match(
    signing,
    /unpackMacosBundle\([^]*?\);\n {2}await auditBundle\(bundle\);\n {2}await withMacosSigning\(/
  );
});

test('only the signing step receives signing credentials, after a fresh evidence check', () => {
  assert.match(sign, /environment: desktop-beta\n/);
  assert.match(sign, /permissions:\n {6}actions: read\n {6}contents: write\n/);
  // No dependency install runs next to the credentials.
  assert.doesNotMatch(sign, /bun |npm |flutter|setup-flutter|id-token/);
  const signer = step('Sign and notarize macOS beta', sign);
  const admission = step('Require protected direct macOS provisioning', sign);
  assert.doesNotMatch(
    sign.replace(signer, '').replace(admission, ''),
    /secrets\./
  );
  // The admission step learns only whether each credential exists.
  assert.doesNotMatch(
    admission.replace(/secrets\.\w+ != ''/g, ''),
    /secrets\./
  );
  assert.doesNotMatch(workflow.replace(sign, ''), /secrets\.(?!GITHUB_TOKEN)/);
  assert.match(
    signer,
    /DESKTOP_BUNDLE_SHA256: \$\{\{ needs.build.outputs.macos_bundle_sha256 \}\}/
  );
  const order = [
    'recheck-beta-release',
    'download-artifact@',
    'Sign and notarize macOS beta',
    'staged-release.mjs stage',
  ].map((marker) => sign.indexOf(marker));
  assert.ok(order.every((at, i) => at >= 0 && (!i || at > order[i - 1])));
});

test('another platform failure neither blocks nor skips the Mac package', () => {
  assert.equal(admits(sign), true);
  assert.equal(
    admits(sign, ({ needs }) => (needs.build.result = 'failure')),
    true
  );
  for (const change of [
    ({ needs }) => (needs.build.outputs.macos_bundle_sha256 = ''),
    ({ needs }) => (needs.qualify.result = 'failure'),
    ({ needs }) => (needs['release-status'].outputs.superseded = 'true'),
    ({ needs }) => (needs['release-status'].outputs.enabled = 'false'),
    ({ github }) => (github.ref = 'refs/heads/other'),
    ({ github }) => (github.event_name = 'pull_request'),
    ({ inputs }) => (inputs.dry_run = true),
  ])
    assert.equal(admits(sign, change), false);
});

test('every ending of a run deletes its private draft', () => {
  assert.match(discard, /needs: \[sign-macos, macos-smoke, publish\]/);
  assert.match(condition(discard), /^\(always\(\) && /);
  for (const result of ['success', 'failure', 'cancelled', 'skipped'])
    assert.equal(
      admits(discard, ({ needs }) => (needs.publish = { result })),
      true
    );
  // A signing job that stopped while uploading reports no draft.
  for (const result of ['failure', 'cancelled'])
    assert.equal(
      admits(discard, ({ needs }) => {
        needs['sign-macos'] = { result, outputs: {} };
      }),
      true
    );
  assert.equal(
    admits(discard, ({ needs }) => {
      needs['sign-macos'] = { result: 'skipped', outputs: {} };
    }),
    false
  );
  assert.match(discard, /staged-release\.mjs discard/);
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
  const upload = step('Upload the unsigned package');
  assert.match(upload, /name: desktop-beta-\$\{\{ matrix.platform \}\}/);
  assert.match(upload, /if-no-files-found: error/);
  assert.match(upload, /retention-days: 7/);
  assert.match(publish, /verify-publication\.mjs/);
  assert.match(publish, /verify-provenance\.mjs/);
  assert.match(publish, /actions\/attest-build-provenance@/);
});

test('each platform publishes on its own proof and none holds the others back', () => {
  assert.match(
    publish,
    /needs: \[build, sign-macos, macos-smoke, approval-summary, release-status, qualify\]/
  );
  assert.equal(admits(publish), true);
  assert.equal(admits(summary), true);
  assert.doesNotMatch(summary, /environment:|: write|secrets\./);
  // The approver sees the summary for exactly the runs that can publish.
  assert.equal(
    condition(publish).replace(
      "needs.approval-summary.result == 'success' && ",
      ''
    ),
    condition(summary)
  );
  // One failed leg fails the whole matrix job; the others still publish.
  for (const platform of ['windows', 'linux'])
    assert.equal(
      admits(publish, ({ needs }) => {
        needs.build.result = 'failure';
        needs.build.outputs = { [`${platform}_sha256`]: 'b' };
        needs['sign-macos'] = { result: 'skipped', outputs: {} };
        needs['macos-smoke'] = { result: 'skipped', outputs: {} };
      }),
      true
    );
  assert.equal(
    admits(publish, ({ needs }) => (needs.build.outputs = {})),
    true
  );
  for (const change of [
    ({ needs }) => {
      needs.build.outputs = { macos_bundle_sha256: 'a' };
      needs['macos-smoke'] = { result: 'failure', outputs: {} };
    },
    ({ needs }) => (needs.qualify.result = 'failure'),
    ({ needs }) => (needs['approval-summary'].result = 'failure'),
    ({ needs }) => (needs['release-status'].result = 'failure'),
    ({ needs }) => (needs['release-status'].outputs.superseded = 'true'),
    ({ github }) => (github.event_name = 'push'),
    ({ inputs }) => (inputs.dry_run = true),
    ...[[], ['unrelated'], ['ready-for-ci']].map((labels) => ({ github }) => {
      github.event_name = 'pull_request';
      github.event = {
        pull_request: { labels: labels.map((name) => ({ name })) },
      };
    }),
  ])
    assert.equal(admits(publish, change), false);
  // Each package downloads only when its own tests reported a digest.
  for (const [label, output] of [
    ['tested Windows', 'build.outputs.windows_sha256'],
    ['tested Linux', 'build.outputs.linux_sha256'],
    ['staged macOS', 'macos-smoke.outputs.sha256'],
  ])
    assert.ok(
      step(`Download the ${label} package`, publish).includes(
        `if: needs.${output} != ''\n`
      )
    );
  const names = [
    'Select successful verified platforms',
    'Verify publication prerequisites',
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

test('the account that started the run decides its platforms', () => {
  assert.deepEqual(parsePlatforms('macos,windows'), ['macos', 'windows']);
  for (const value of ['macos,macos', 'macos,other'])
    assert.throws(() => parsePlatforms(value));
  assert.match(
    workflow,
    /run: node scripts\/desktop-deployment\/platforms\.mjs\n/
  );
  assert.deepEqual(platformsStartedBy('vhpx'), ['windows', 'macos', 'linux']);
  for (const actor of ['github-actions[bot]', 'VHPX', 'vhpx2', 'someone'])
    assert.deepEqual(platformsStartedBy(actor), ['macos']);
  for (const actor of [undefined, ''])
    assert.throws(() => platformsStartedBy(actor), /unknown/);
  // Only github.actor keeps the first starter on a rerun; no input or setting.
  const qualify = workflow
    .split('\n  qualify:\n')[1]
    .split('\n  windows-dry-run:\n')[0];
  assert.match(
    qualify,
    /STARTED_BY: \$\{\{ github\.actor \}\}\n {8}run: node scripts\/desktop-deployment\/platforms\.mjs\n/
  );
  assert.doesNotMatch(
    workflow,
    /\{\{[^}]*triggering_actor|vars\.DESKTOP_BETA_PLATFORMS/
  );
  assert.doesNotMatch(workflow, /^  push:/m);
  assert.equal(workflow.includes('refs/heads/production'), false);
});

test('direct profile admission precedes signing with no vault fallback', () => {
  const status = workflow
    .split('\n  release-status:\n')[1]
    .split('\n  build:\n')[0];
  assert.match(status, /environment: desktop-beta/);
  assert.doesNotMatch(status, /secrets\./);
  assert.ok(sign.indexOf('PROFILE_READY:') < sign.indexOf('package-ci.mjs'));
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
  {
    const expression = sign.match(/PROFILE_READY: \$\{\{ (.+) \}\}/)[1];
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
  const signer = step('Sign and notarize macOS beta', sign);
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
  for (const [job, checks] of [
    [build, 1],
    [sign, 1],
    [publish, 2],
  ]) {
    assert.match(job, /ref: \$\{\{ github.sha \}\}/);
    assert.equal(
      job.match(/uses: \.\/.github\/actions\/recheck-beta-release/g)?.length,
      checks
    );
  }
  for (const job of [sign, publish])
    assert.match(job, /environment: desktop-beta/);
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
