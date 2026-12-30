const assert = require('node:assert/strict');
const test = require('node:test');
const { getWorkflowDecision } = require('../../tuturuuu.ts');
const { readWorkflow } = require('./workflow-yaml-test-helper');
const platforms = ['android', 'ios'];
const decision = (platform, files, eventName = 'pull_request', ciConfig) =>
  getWorkflowDecision({
    changedFiles: files,
    eventName,
    workflowName: `mobile-build-${platform}.yaml`,
    ciConfig,
  }).shouldRun;

test('portable RN changes retain Android, native inputs select both phones', () => {
  for (const file of ['src/ui/app.tsx', 'test/config.test.ts', 'README.md']) {
    const files = ['apps/mobile-react-native/' + file];
    assert.equal(decision('android', files), true);
    assert.equal(decision('ios', files), false);
  }
  for (const file of [
    'app.config.ts',
    'package.json',
    'plugins/prebuild.js',
    'assets/icon.png',
  ]) {
    for (const platform of ['android', 'ios']) {
      assert.equal(
        decision(platform, ['apps/mobile-react-native/' + file]),
        true
      );
    }
  }
});

test('unknown, dependency, workflow and shared build inputs fail open', () => {
  for (const files of [
    null,
    [],
    ['apps/mobile/pubspec.lock'],
    ['apps/mobile/pubspec.yaml'],
    ['apps/mobile/l10n.yaml'],
    ['apps/mobile/new-platform/config'],
    ['scripts/ci/mobile-build-selection.ts'],
    ['.github/actions/setup-flutter-with-cache/action.yml'],
    ['.github/workflows/mobile-build-ios.yaml'],
  ]) {
    for (const platform of platforms)
      assert.equal(decision(platform, files), true);
  }
});

test('main, production, manual and rerun-compatible event selection retain full builds', () => {
  for (const event of [
    'push',
    'workflow_dispatch',
    'workflow_call',
    undefined,
  ]) {
    for (const platform of platforms) {
      assert.equal(
        decision(
          platform,
          ['apps/mobile-react-native/src/ui/app.tsx'],
          event || 'unknown'
        ),
        true
      );
    }
  }
});

test('explicit switchboard disable remains authoritative', () => {
  assert.equal(
    decision('ios', ['apps/mobile-react-native/ios/Podfile'], 'pull_request', {
      'mobile-build-ios.yaml': false,
    }),
    false
  );
});

test('mobile PR checks remain; expensive desktop and Apple builds use nightly/release/manual', () => {
  for (const platform of platforms) {
    const workflow = readWorkflow(`mobile-build-${platform}.yaml`);
    assert.ok(Object.hasOwn(workflow.on, 'pull_request'));
    if (['ios', 'macos', 'windows'].includes(platform)) {
      assert.equal(workflow.on.push, undefined);
      assert.equal(workflow.on.schedule.length, 1);
      assert.deepEqual(workflow.on.release.types, ['published']);
      assert.ok(Object.hasOwn(workflow.on, 'workflow_dispatch'));
    } else {
      assert.deepEqual(workflow.on.push.branches, ['main']);
    }
    assert.ok(workflow.on.pull_request.types.includes('ready_for_review'));
    assert.ok(workflow.on.pull_request.types.includes('converted_to_draft'));
    assert.equal(
      workflow.jobs[`build-${platform}`].if,
      "needs.check-ci.outputs.should_run == 'true'"
    );
  }
  const checkout = readWorkflow('ci-check.yml').jobs.check.steps.find((s) =>
    s.uses?.startsWith('actions/checkout@')
  );
  assert.ok(
    checkout.with['sparse-checkout'].includes(
      'scripts/ci/mobile-build-selection.ts'
    )
  );
});

test('the switchboard stops all Flutter builds and store jobs even on dispatch', () => {
  const names = [
    'mobile-golden-refresh.yaml',
    'mobile-e2e-framework-report-only.yaml',
    'mobile-store-release-trigger.yaml',
    'mobile-deploy-stores.yaml',
    'mobile-testflight-review-queue.yaml',
    'desktop-beta.yaml',
    'desktop-store-draft.yaml',
    ...['linux', 'macos', 'windows'].map(
      (platform) => `mobile-build-${platform}.yaml`
    ),
  ];
  for (const workflowName of names) {
    for (const eventName of [
      'push',
      'pull_request',
      'release',
      'schedule',
      'workflow_dispatch',
    ]) {
      for (const changedFiles of [
        [
          'apps/mobile/lib/features/settings/view/workspace_role_permission_catalog.dart',
          'apps/meet-realtime/src/worker.ts',
          'packages/realtime/src/index.ts',
        ],
        ['bun.lock'],
        [
          'tuturuuu.ci.ts',
          '.github/workflows/mobile-golden-refresh.yaml',
          'scripts/check-changed/plan.js',
        ],
      ]) {
        assert.equal(
          getWorkflowDecision({ workflowName, eventName, changedFiles })
            .shouldRun,
          false,
          workflowName
        );
      }
    }
  }
});
