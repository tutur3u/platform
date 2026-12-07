const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { repoRoot } = require('./workflow-config-test-helpers.js');
const ciConfig = fs.readFileSync(path.join(repoRoot, 'tuturuuu.ci.ts'), 'utf8');

test('mobile store deployment workflow is production-only beta delivery with verified store availability', () => {
  const workflowName = 'mobile-deploy-stores.yaml';
  const workflowPath = path.join(
    repoRoot,
    '.github',
    'workflows',
    workflowName
  );
  const workflow = fs.readFileSync(workflowPath, 'utf8');
  assert.match(
    ciConfig,
    /["']mobile-deploy-stores\.yaml["']:\s*true/,
    'mobile store deployment workflow must be registered in the CI config'
  );

  const parsed = JSON.parse(
    execFileSync(
      'ruby',
      [
        '-e',
        "require 'yaml'; require 'json'; puts JSON.generate(YAML.load_file(ARGV.fetch(0)))",
        workflowPath,
      ],
      {
        cwd: repoRoot,
        stdio: 'pipe',
        encoding: 'utf8',
      }
    )
  );

  // Ruby's YAML 1.1 parser represents the unquoted `on` key as true.
  assert.deepEqual(Object.keys(parsed.true), ['push', 'workflow_dispatch']);
  assert.deepEqual(parsed.true.push.branches, ['production']);
  // OIDC is granted only to the jobs that exchange it for store credentials.
  assert.deepEqual(parsed.permissions, {
    actions: 'read',
    contents: 'read',
    deployments: 'read',
  });
  for (const id of [
    'mobile-credentials-preflight',
    'publish-android-internal',
    'publish-ios-testflight',
    'retry-ios-testflight-review',
  ]) {
    assert.deepEqual(parsed.jobs[id].permissions, {
      actions: 'read',
      contents: 'read',
      deployments: 'read',
      'id-token': 'write',
    });
  }
  const preflight = parsed.jobs['mobile-credentials-preflight'];
  assert.equal(preflight.environment, 'mobile-store-beta');
  assert.equal(preflight.outputs.has_ci_token, undefined);
  assert.equal(
    preflight.outputs.build_name,
    '${{ steps.version_name.outputs.build_name }}'
  );
  assert.equal(preflight.defaults.run['working-directory'], 'apps/mobile');
  assert.equal(
    preflight.steps[1].run,
    'test "$GITHUB_REF" = refs/heads/production'
  );
  const step = (job, name) => {
    const matches = job.steps.filter((entry) => entry.name === name);
    assert.equal(matches.length, 1, `Expected exactly one ${name} step`);
    return matches[0];
  };
  assert.equal(
    step(preflight, 'Cleanup release metadata credentials').if,
    'always()'
  );
  assert.match(
    step(preflight, 'Fetch iOS release metadata credentials').run,
    /mobile-deployment\/bundle\?environment=production&platform=ios/
  );
  // The ledger owns the version; the preflight only validates its shape.
  assert.match(
    step(preflight, 'Calculate next mobile app version').run,
    /LEDGER_VERSION" =~/
  );
  assert.match(
    step(preflight, 'Bundle mobile beta release history').run,
    /release-history\.mjs/
  );
  assert.equal(
    step(preflight, 'Share beta release history with both stores').with.name,
    'mobile-beta-release-history'
  );
  for (const [platform, jobId] of [
    ['android', 'publish-android-internal'],
    ['ios', 'publish-ios-testflight'],
  ]) {
    const job = parsed.jobs[jobId];
    assert.deepEqual(job.needs, [
      'check-ci',
      'mobile-store-publish-gate',
      'mobile-credentials-preflight',
    ]);
    const mode =
      platform === 'ios'
        ? "(inputs.mode == 'release' || inputs.mode == 'release_ios_internal')"
        : "inputs.mode == 'release'";
    assert.equal(
      job.if,
      `github.ref == 'refs/heads/production' && (github.event_name == 'push' || (github.event_name == 'workflow_dispatch' && ${mode})) && needs.check-ci.outputs.should_run == 'true' && needs.mobile-store-publish-gate.outputs.publish == 'true' && needs.mobile-credentials-preflight.result == 'success'`
    );
    assert.equal(job.environment, 'mobile-store-beta');
    assert.equal(job.defaults.run['working-directory'], 'apps/mobile');
    assert.equal(
      step(job, 'Use prepared beta release history').with.name,
      'mobile-beta-release-history'
    );
    assert.equal(
      job.permissions['id-token'],
      'write',
      'Publish jobs must request OIDC permissions'
    );
    const fetchStep = step(
      job,
      `Fetch ${platform === 'ios' ? 'iOS' : 'Android'} deployment bundle from Tuturuuu`
    );
    assert.ok(
      fetchStep.run.includes(
        `https://infrastructure.tuturuuu.com/api/v1/mobile-deployment/bundle?environment=production&platform=${platform}`
      )
    );
    assert.ok(fetchStep.run.includes('audience=tuturuuu-mobile-deployment'));
    assert.ok(fetchStep.run.includes('X-GitHub-OIDC-Token'));
    assert.ok(fetchStep.run.includes('hydrate-bundle.mjs'));
    // The bundle body holds credentials; failures are summarized by the
    // bounded helper rather than curl -f, which hides the response.
    assert.ok(fetchStep.run.includes('bundle-response.mjs'));
    assert.doesNotMatch(
      fetchStep.run,
      /curl -fsSL[^\n]*\n[^\n]*MOBILE_DEPLOYMENT_CI_TOKEN/
    );
    assert.equal(
      step(
        job,
        `Cleanup ${platform === 'ios' ? 'iOS' : 'Android'} release files`
      ).if,
      'always()'
    );
  }
  const android = parsed.jobs['publish-android-internal'];
  const ios = parsed.jobs['publish-ios-testflight'];
  assert.equal(ios.outputs, undefined);
  const iosPods = step(ios, 'Install iOS pods with refreshed specs');
  const iosBuild = step(ios, 'Build iOS IPA');
  assert.equal(iosPods.if, iosBuild.if);
  assert.equal(iosPods['working-directory'], 'apps/mobile/ios');
  assert.equal(iosPods.run, 'pod install --repo-update');
  assert.ok(
    ios.steps.indexOf(iosPods) >
      ios.steps.indexOf(step(ios, 'Install dependencies'))
  );
  assert.ok(ios.steps.indexOf(iosPods) < ios.steps.indexOf(iosBuild));

  const publish = step(
    android,
    'Publish Android App Bundle to Google Play internal'
  );
  assert.equal(publish.uses, undefined);
  assert.match(
    publish.run,
    /play-beta\.mjs --upload "\$\{\{ needs\.mobile-credentials-preflight\.outputs\.build_number \}\}" build\/app\/outputs\/bundle\/productionRelease\/app-production-release\.aab "\$MOBILE_PLAY_NOTES"/
  );
  assert.match(
    step(android, 'Verify committed Google Play internal release').run,
    /verify-store\.mjs android/
  );
  assert.match(
    step(ios, 'Upload iOS IPA to TestFlight').run,
    /xcrun altool --upload-app/
  );
  assert.match(
    step(ios, 'Verify TestFlight and distribute to beta groups').run,
    /verify-store\.mjs ios/
  );
  const betaStep = step(ios, 'Verify TestFlight and distribute to beta groups');
  assert.equal(
    betaStep.env.MOBILE_BUILD_NAME,
    '${{ needs.mobile-credentials-preflight.outputs.build_name }}'
  );
  assert.equal(
    step(preflight, 'Bundle mobile beta release history').env
      .MOBILE_BUILD_NUMBER,
    '${{ steps.credentials.outputs.build_number }}'
  );
  assert.equal(
    betaStep.env.TESTFLIGHT_BETA_ENABLED,
    "${{ vars.TESTFLIGHT_BETA_ENABLED || 'true' }}"
  );
  assert.equal(
    betaStep.env.TESTFLIGHT_BETA_GROUPS,
    "${{ vars.TESTFLIGHT_BETA_GROUPS || '' }}"
  );
  assert.equal(
    betaStep.env.TESTFLIGHT_INTERNAL_GROUP_ID,
    '${{ steps.internal-group.outputs.id }}'
  );
  assert.match(
    step(
      parsed.jobs['mobile-store-publish-gate'],
      'Require approved internal release SHA and group'
    ).run,
    /APPROVED_SHA.*GITHUB_SHA/
  );
  assert.match(
    step(ios, 'Verify exported iOS signature and build identity').run,
    /DTXcodeBuildDistribution.*TFInternalTestingOnly/
  );
  assert.equal(betaStep.env.GITHUB_TOKEN, '${{ github.token }}');
  assert.equal(betaStep.env.TESTFLIGHT_BETA_WHATS_NEW, undefined);
  const retry = parsed.jobs['retry-ios-testflight-review'];
  assert.equal(
    step(retry, 'Retry newest eligible build').env.TESTFLIGHT_BETA_WHATS_NEW,
    undefined
  );
  assert.equal(retry.environment, 'mobile-store-beta');
  assert.equal(
    retry.if,
    "github.event_name == 'workflow_dispatch' && inputs.mode == 'retry_ios_review' && github.ref == 'refs/heads/production' && needs.check-ci.outputs.should_run == 'true'"
  );
  assert.match(
    step(retry, 'Retry newest eligible build').run,
    /verify-store\.mjs ios-pending/
  );
  assert.match(
    step(retry, 'Fetch iOS deployment credentials').run,
    /audience=tuturuuu-mobile-deployment/
  );
  assert.equal(step(retry, 'Cleanup iOS release files').if, 'always()');
  assert.equal(
    step(ios, 'Upload iOS IPA artifact').with.path,
    '${{ steps.ios-ipa.outputs.path }}'
  );

  assert.match(workflow, /^on:\n {2}push:\n/m);
  assert.match(workflow, /^ {2}workflow_dispatch:/m);
  assert.match(workflow, /branches:\n\s+- production/);
  assert.match(workflow, /environment: mobile-store-beta/);
  assert.match(workflow, /id-token:\s*write/);
  assert.match(workflow, /mobile-credentials-preflight:/);
  assert.match(workflow, /name: Check mobile deployment credentials/);
  assert.doesNotMatch(workflow, /has_ci_token/);
  assert.match(
    workflow,
    /::error title=Mobile store deployment blocked::MOBILE_DEPLOYMENT_CI_TOKEN is not configured/
  );
  assert.match(workflow, /MOBILE_DEPLOYMENT_CI_TOKEN/);
  assert.match(workflow, /audience=tuturuuu-mobile-deployment/);
  assert.match(
    workflow,
    /https:\/\/infrastructure\.tuturuuu\.com\/api\/v1\/mobile-deployment\/bundle\?environment=production&platform=android/
  );
  assert.match(
    workflow,
    /https:\/\/infrastructure\.tuturuuu\.com\/api\/v1\/mobile-deployment\/bundle\?environment=production&platform=ios/
  );
  assert.match(workflow, /X-GitHub-OIDC-Token/);
  assert.match(workflow, /hydrate-bundle\.mjs/);
  assert.match(workflow, /bun build:android/);
  assert.match(workflow, /Build and verify signed Android App Bundle/);
  assert.match(workflow, /--dart-define-from-file=\.env\.github/);
  assert.match(workflow, /play-beta\.mjs --upload/);
  assert.doesNotMatch(workflow, /r0adkll\/upload-google-play/);
  assert.match(workflow, /xcrun altool --upload-app/);
  assert.match(workflow, /--type ios/);
  assert.doesNotMatch(workflow, /^\s*pull_request:/m);
  assert.match(workflow, /test "\$GITHUB_REF" = refs\/heads\/production/);
  assert.match(workflow, /verify-store\.mjs android/);
  assert.match(workflow, /verify-store\.mjs ios/);
  assert.match(workflow, /verify-profile\.swift/);
  assert.match(workflow, /--build-number=/);
  assert.match(
    workflow,
    /--build-name=\$\{\{ needs\.mobile-credentials-preflight\.outputs\.build_name \}\}/
  );
  assert.match(workflow, /CFBundleShortVersionString/);
  assert.doesNotMatch(workflow, /tracks?:\s*production/i);
  assert.doesNotMatch(workflow, /MOBILE_ENV_PRODUCTION_B64/);
  assert.doesNotMatch(workflow, /MOBILE_ANDROID_GOOGLE_SERVICES_JSON_B64/);
  assert.doesNotMatch(workflow, /MOBILE_IOS_GOOGLE_SERVICE_INFO_PLIST_B64/);
  assert.doesNotMatch(workflow, /ANDROID_UPLOAD_KEYSTORE_B64/);
  assert.doesNotMatch(workflow, /secrets\.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON/);
  assert.doesNotMatch(
    workflow,
    /secrets\.APPLE_DISTRIBUTION_CERTIFICATE_P12_B64/
  );
  assert.doesNotMatch(workflow, /secrets\.APP_STORE_CONNECT_PRIVATE_KEY/);
  assert.doesNotMatch(workflow, /apple-actions\/upload-testflight-build/);

  for (const match of workflow.matchAll(/uses:\s*([^\s]+)/g)) {
    const action = match[1];
    if (!action || action.startsWith('./')) {
      continue;
    }

    const [, ref] = action.split('@');
    assert.match(
      ref || '',
      /^[0-9a-f]{40}$/,
      `${action} must be pinned to a full commit SHA`
    );
  }

  assert.match(
    workflow,
    /path: apps\/mobile\/build\/app\/outputs\/bundle\/productionRelease\/app-production-release\.aab/
  );
  assert.match(workflow, /path: \$\{\{ steps\.ios-ipa\.outputs\.path \}\}/);
  assert.doesNotMatch(workflow, /path: .*mobile-deployment/i);
});

test('TestFlight scheduler dispatches only promoted production retry code', () => {
  const workflowName = 'mobile-testflight-review-queue.yaml';
  const workflowPath = path.join(
    repoRoot,
    '.github',
    'workflows',
    workflowName
  );
  const workflow = fs.readFileSync(workflowPath, 'utf8');
  assert.match(
    ciConfig,
    /["']mobile-testflight-review-queue\.yaml["']:\s*true/
  );
  const parsed = JSON.parse(
    execFileSync(
      'ruby',
      [
        '-e',
        "require 'yaml'; require 'json'; puts JSON.generate(YAML.load_file(ARGV.fetch(0)))",
        workflowPath,
      ],
      { cwd: repoRoot, stdio: 'pipe', encoding: 'utf8' }
    )
  );
  assert.deepEqual(Object.keys(parsed.true), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(parsed.permissions, {
    contents: 'read',
    deployments: 'read',
  });
  assert.deepEqual(parsed.jobs.dispatch.permissions, {
    actions: 'write',
    contents: 'read',
    deployments: 'read',
  });
  assert.equal(parsed.jobs.dispatch.needs[0], 'check-ci');
  const steps = parsed.jobs.dispatch.steps;
  const promoted = steps.find(
    (step) => step.name === 'Require promoted retry code'
  );
  assert.match(promoted.run, /git fetch origin production/);
  assert.match(
    promoted.run,
    /git cat-file -e FETCH_HEAD:\.github\/workflows\/mobile-testflight-review-queue\.yaml/
  );
  const dispatch = steps.find(
    (step) => step.name === 'Dispatch production review retry'
  );
  assert.equal(dispatch.if, "steps.promoted.outputs.enabled == 'true'");
  assert.match(
    dispatch.run,
    /mobile-deploy-stores\.yaml\/dispatches -f ref=production -f 'inputs\[mode\]=retry_ios_review'/
  );
  assert.doesNotMatch(workflow, /MOBILE_DEPLOYMENT_CI_TOKEN/);
  assert.doesNotMatch(workflow, /audience=tuturuuu-mobile-deployment/);
  assert.doesNotMatch(workflow, /xcrun altool --upload-app/);
  assert.doesNotMatch(workflow, /betaAppReviewSubmissions.*DELETE/);
  for (const match of workflow.matchAll(/uses:\s*([^\s]+)/g)) {
    const action = match[1];
    if (!action || action.startsWith('./')) continue;
    assert.match(action.split('@')[1] || '', /^[0-9a-f]{40}$/);
  }
});

test('mobile store event guards separate new releases from review retries', () => {
  const workflowPath = path.join(
    repoRoot,
    '.github/workflows/mobile-deploy-stores.yaml'
  );
  const parsed = JSON.parse(
    execFileSync(
      'ruby',
      [
        '-e',
        "require 'yaml'; require 'json'; puts JSON.generate(YAML.load_file(ARGV.fetch(0)))",
        workflowPath,
      ],
      { encoding: 'utf8' }
    )
  );
  const input = parsed.true.workflow_dispatch.inputs.mode;
  assert.equal(input.default, 'release');
  assert.equal(input.type, 'choice');
  assert.equal(input.required, true);
  assert.deepEqual(input.options, [
    'release',
    'retry_ios_review',
    'release_ios_internal',
    'macos_listing',
  ]);
  const force = parsed.true.workflow_dispatch.inputs.force;
  assert.equal(force.required, false);
  assert.equal(force.default, false);
  assert.equal(force.type, 'boolean');
  const gate = parsed.jobs['mobile-store-publish-gate'];
  assert.equal(gate.environment, undefined);
  assert.equal(gate.permissions['id-token'], undefined);
  assert.doesNotMatch(
    gate.steps.map((step) => step.run ?? '').join('\n'),
    /build-name\.mjs|MOBILE_DEPLOYMENT_CI_TOKEN/
  );
  const record = parsed.jobs['record-mobile-store-tree'];
  assert.match(record.if, /needs\.publish-ios-testflight\.result == 'success'/);
  assert.match(
    record.if,
    /needs\.publish-android-internal\.result == 'success'/
  );
  assert.equal(
    record.steps.find((step) => step.name === 'Upload the mobile tree hash')
      .with.name,
    'mobile-store-uploaded-tree'
  );
  const evaluate = (job, context) => {
    const expression = parsed.jobs[job].if
      .replaceAll('needs.check-ci', "needs['check-ci']")
      .replaceAll(
        'needs.mobile-store-publish-gate',
        "needs['mobile-store-publish-gate']"
      )
      .replaceAll(
        'needs.mobile-credentials-preflight',
        "needs['mobile-credentials-preflight']"
      )
      .replaceAll(
        'needs.allocate-app-version',
        "needs['allocate-app-version']"
      );
    return Function(
      'github',
      'needs',
      'inputs',
      `return (${expression});`
    )(context.github, context.needs, context.inputs);
  };
  const queue = fs.readFileSync(
    path.join(
      repoRoot,
      '.github/workflows/mobile-testflight-review-queue.yaml'
    ),
    'utf8'
  );
  const queuedMode = /inputs\[mode\]=([^']+)/u.exec(queue)?.[1];
  const queuedContext = {
    github: { event_name: 'workflow_dispatch', ref: 'refs/heads/production' },
    inputs: { mode: queuedMode },
    needs: {
      'check-ci': { outputs: { should_run: 'true' } },
      'mobile-store-publish-gate': { outputs: { publish: 'false' } },
      'mobile-credentials-preflight': { result: 'success' },
      'allocate-app-version': { outputs: { superseded: 'false' } },
    },
  };
  assert.equal(evaluate('retry-ios-testflight-review', queuedContext), true);
  for (const job of [
    'mobile-credentials-preflight',
    'publish-android-internal',
    'publish-ios-testflight',
  ]) {
    assert.equal(
      evaluate(job, queuedContext),
      false,
      `${job}: queue must never publish a new release`
    );
  }
  for (const event of [
    'push',
    'workflow_dispatch',
    'pull_request',
    'schedule',
  ]) {
    for (const ref of [
      'refs/heads/production',
      'refs/heads/main',
      'refs/tags/v1',
    ]) {
      for (const mode of [
        'release',
        'retry_ios_review',
        'release_ios_internal',
        'macos_listing',
        '',
      ]) {
        for (const enabled of ['true', 'false']) {
          for (const preflight of [
            'success',
            'failure',
            'skipped',
            'cancelled',
          ]) {
            const context = {
              github: { event_name: event, ref },
              inputs: { mode },
              needs: {
                'check-ci': { outputs: { should_run: enabled } },
                'mobile-store-publish-gate': {
                  outputs: { publish: 'true' },
                },
                'mobile-credentials-preflight': { result: preflight },
                'allocate-app-version': { outputs: { superseded: 'false' } },
              },
            };
            const admitted =
              ref === 'refs/heads/production' && enabled === 'true';
            const release =
              admitted &&
              (event === 'push' ||
                (event === 'workflow_dispatch' && mode === 'release'));
            const internal =
              admitted &&
              event === 'workflow_dispatch' &&
              mode === 'release_ios_internal';
            const label = JSON.stringify(context);
            assert.equal(
              evaluate('mobile-credentials-preflight', context),
              release || internal,
              label
            );
            for (const job of [
              'publish-android-internal',
              'publish-ios-testflight',
            ])
              assert.equal(
                evaluate(job, context),
                (release || (internal && job === 'publish-ios-testflight')) &&
                  preflight === 'success',
                `${job}: ${label}`
              );
            assert.equal(
              evaluate('prepare-macos-store-listing', context),
              admitted &&
                event === 'workflow_dispatch' &&
                mode === 'macos_listing',
              label
            );
            assert.equal(
              evaluate('retry-ios-testflight-review', context),
              admitted &&
                event === 'workflow_dispatch' &&
                mode === 'retry_ios_review',
              label
            );
            const unchanged = {
              ...context,
              needs: {
                ...context.needs,
                'mobile-store-publish-gate': {
                  outputs: { publish: 'false' },
                },
              },
            };
            assert.equal(
              evaluate('mobile-credentials-preflight', {
                ...context,
                needs: {
                  ...context.needs,
                  'allocate-app-version': { outputs: { superseded: 'true' } },
                },
              }),
              false,
              `a superseded commit never publishes: ${label}`
            );
            assert.equal(
              evaluate('allocate-app-version', context),
              release || internal,
              `allocation: ${label}`
            );
            assert.equal(
              evaluate('mobile-credentials-preflight', unchanged),
              false,
              `unchanged preflight: ${label}`
            );
            assert.equal(
              evaluate('mobile-store-publish-gate', unchanged),
              release || internal,
              `dry run: ${label}`
            );
            for (const job of [
              'publish-android-internal',
              'publish-ios-testflight',
            ]) {
              assert.equal(
                evaluate(job, unchanged),
                false,
                `unchanged ${job}: ${label}`
              );
            }
          }
        }
      }
    }
  }
});

test('both store paths use the shared mobile note policy and bounded Play metadata', () => {
  const workflow = fs.readFileSync(
    path.join(repoRoot, '.github/workflows/mobile-deploy-stores.yaml'),
    'utf8'
  );
  assert.match(workflow, /normalize-release-description\.js --mobile/);
  assert.match(
    workflow,
    /play-beta\.mjs --upload [^\n]* "\$MOBILE_PLAY_NOTES"/
  );
  assert.match(workflow, /-le 500/);
  const history = fs.readFileSync(
    path.join(repoRoot, 'scripts/mobile-deployment/release-history.mjs'),
    'utf8'
  );
  assert.match(history, /['"]--no-merges['"]/);
  assert.match(history, /normalizer\s*\.normalizeMobileReleaseNotes/);
  const notes = fs.readFileSync(
    path.join(repoRoot, 'scripts/mobile-deployment/build-test-notes.mjs'),
    'utf8'
  );
  assert.match(notes, /normalizer\s*\.normalizeMobileReleaseNotes/);
  assert.match(notes, /notes\.length \+ bullet\.length > 4000/);
});

test('TestFlight signing runs through the mode-aware signing and build scripts', () => {
  const workflow = fs.readFileSync(
    path.join(repoRoot, '.github', 'workflows', 'mobile-deploy-stores.yaml'),
    'utf8'
  );
  assert.match(
    workflow,
    /IOS_SIGNING_MODE: \$\{\{ vars\.IOS_SIGNING_MODE == 'cloud' && 'cloud' \|\| 'manual' \}\}/
  );
  assert.match(
    workflow,
    /run: bash \.\.\/\.\.\/scripts\/mobile-deployment\/ios-signing\.sh "\$IOS_SIGNING_MODE"/
  );
  assert.match(
    workflow,
    /run: bash \.\.\/\.\.\/scripts\/mobile-deployment\/ios-build-ipa\.sh "\$IOS_SIGNING_MODE" "\$BUILD_NAME" "\$BUILD_NUMBER"/
  );
  assert.doesNotMatch(
    workflow,
    /test "\$\(\/usr\/libexec\/PlistBuddy -c 'Print Entitlements:com\.apple\.developer\.usernotifications\.time-sensitive' "\$profile_plist"/,
    'a profile without the optional entitlement must not fail the iOS signing import'
  );
  assert.match(
    workflow,
    /if \[ "\$\{MOBILE_TIME_SENSITIVE_ENTITLEMENT:-\}" = true \]; then/,
    'the exported app must match the signing decision'
  );
  assert.match(workflow, /Unexpected Time Sensitive entitlement/);
});

test('credentialed bundle fetches never follow a redirect', () => {
  const files = [
    '.github/workflows/mobile-deploy-stores.yaml',
    'scripts/mobile-deployment/fetch-apple-bundle.sh',
  ];
  // Each curl call that sends the CI token or the OIDC attestation header.
  const calls = files.flatMap((file) =>
    fs
      .readFileSync(path.join(repoRoot, file), 'utf8')
      .split(/(?=\bcurl\b)/)
      .filter((part) => /^curl\b/.test(part))
      .map((part) =>
        part.slice(0, part.search(/\n\s*\n|\)"\n/) + 1 || undefined)
      )
      .filter((call) =>
        /MOBILE_DEPLOYMENT_CI_TOKEN|X-GitHub-OIDC-Token/.test(call)
      )
  );
  assert.equal(calls.length, 5);
  for (const call of calls) {
    assert.doesNotMatch(call, /(?:^|\s)-[A-Za-z]*L|--location/);
  }
});
