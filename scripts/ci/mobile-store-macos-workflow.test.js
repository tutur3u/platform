const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { repoRoot } = require('./workflow-config-test-helpers.js');

const workflowPath = path.join(
  repoRoot,
  '.github',
  'workflows',
  'mobile-deploy-stores.yaml'
);

function parseWorkflow() {
  return JSON.parse(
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
}

test('macOS signing stays manual unless cloud mode is chosen and keeps credentials out of GITHUB_ENV and build', () => {
  const workflow = fs.readFileSync(workflowPath, 'utf8');
  const parsed = parseWorkflow();
  assert.match(
    workflow,
    /MAC_SIGNING_MODE: \$\{\{ vars\.MAC_SIGNING_MODE == 'cloud' && 'cloud' \|\| 'manual' \}\}/u
  );

  const mac = parsed.jobs['publish-macos-app-store'];
  assert.equal(mac.environment, 'mobile-store-beta');
  assert.deepEqual(mac.permissions, {
    actions: 'read',
    contents: 'read',
    deployments: 'read',
    'id-token': 'write',
  });
  assert.match(mac.if, /vars\.MAC_APP_STORE_ENABLED == 'true'/u);
  assert.match(
    mac.if,
    /github\.ref == 'refs\/heads\/main' && github\.event_name == 'workflow_dispatch'/u
  );

  const preflight = mac.steps.find(
    (step) => step.name === 'Preflight Mac App Store signing and existing build'
  );
  const build = mac.steps.find(
    (step) =>
      step.name === 'Build sandboxed macOS app without Apple credentials'
  );
  const upload = mac.steps.find(
    (step) => step.name === 'Sign and upload macOS package to App Store Connect'
  );
  const verify = mac.steps.find(
    (step) => step.name === 'Verify App Store Connect accepted the macOS build'
  );
  assert.ok(preflight && build && upload && verify);
  assert.match(preflight.run, /with-apple-bundle\.mjs macos-preflight/u);
  assert.match(preflight.run, /mac-app-store-preflight\.sh/u);
  assert.match(build.run, /mac-app-store-build\.sh/u);
  assert.equal(build.env, undefined);
  assert.doesNotMatch(build.run, /with-apple-bundle|fetch-apple-bundle/u);
  assert.match(upload.run, /with-apple-bundle\.mjs macos-upload/u);
  assert.match(upload.run, /mac-app-store-upload\.sh/u);
  assert.match(verify.run, /with-apple-bundle\.mjs macos-verify/u);
  assert.match(verify.run, /apple-guard\.mjs --wait MAC_OS/u);
  assert.equal(
    mac.steps.find((step) => step.name === 'Cleanup macOS release files').if,
    'always()'
  );
  const buildScript = fs.readFileSync(
    path.join(repoRoot, 'scripts/desktop-deployment/mac-app-store-build.sh'),
    'utf8'
  );
  assert.match(buildScript, /pod install --repo-update/u);
  assert.match(buildScript, /mac-app-store-cloud-build\.sh archive/u);
  assert.match(buildScript, /--dart-define-from-file=\.env\.github/u);
  const cloudScript = fs.readFileSync(
    path.join(
      repoRoot,
      'scripts/desktop-deployment/mac-app-store-cloud-build.sh'
    ),
    'utf8'
  );
  assert.match(cloudScript, /--dart-define-from-file=\.env\.github/u);
});

test('prepare-macos-store-listing runs main-dispatch-only with least privilege, dry-run default, and secret-name demo account', () => {
  const workflow = fs.readFileSync(workflowPath, 'utf8');
  const parsed = parseWorkflow();
  const inputs = parsed.true.workflow_dispatch.inputs;
  assert.equal(inputs.apply_listing.type, 'boolean');
  assert.equal(inputs.apply_listing.default, false);

  const listing = parsed.jobs['prepare-macos-store-listing'];
  assert.equal(listing.environment, 'mobile-store-beta');
  assert.deepEqual(listing.permissions, {
    contents: 'read',
    'id-token': 'write',
  });
  assert.equal(
    listing.if,
    "github.event_name == 'workflow_dispatch' && inputs.mode == 'macos_listing' && github.ref == 'refs/heads/main' && needs.check-ci.outputs.should_run == 'true'"
  );

  const expression = listing.if.replaceAll(
    'needs.check-ci',
    "needs['check-ci']"
  );
  const evaluate = Function(
    'github',
    'needs',
    'inputs',
    `return (${expression});`
  );
  for (const event of ['push', 'workflow_dispatch', 'pull_request']) {
    for (const ref of ['refs/heads/production', 'refs/heads/main']) {
      for (const mode of ['release', 'macos_listing', 'retry_ios_review']) {
        for (const enabled of ['true', 'false']) {
          assert.equal(
            evaluate(
              { event_name: event, ref },
              { 'check-ci': { outputs: { should_run: enabled } } },
              { mode }
            ),
            event === 'workflow_dispatch' &&
              ref === 'refs/heads/main' &&
              mode === 'macos_listing' &&
              enabled === 'true'
          );
        }
      }
    }
  }

  const listingText = workflow.slice(
    workflow.indexOf('  prepare-macos-store-listing:'),
    workflow.indexOf('  record-mobile-store-tree:')
  );
  assert.match(listingText, /with-apple-bundle\.mjs macos-listing/u);
  assert.match(
    listingText,
    /APP_REVIEW_DEMO_ACCOUNT_NAME: \$\{\{ secrets\.APP_REVIEW_DEMO_ACCOUNT_NAME \}\}/u
  );
  assert.match(
    listingText,
    /APP_REVIEW_DEMO_ACCOUNT_PASSWORD: \$\{\{ secrets\.APP_REVIEW_DEMO_ACCOUNT_PASSWORD \}\}/u
  );
  assert.equal(
    listing.steps.find((step) => step.name === 'Cleanup listing credentials')
      .if,
    'always()'
  );
});

const uploadScriptPath = path.join(
  repoRoot,
  'scripts/desktop-deployment/mac-app-store-upload.sh'
);

// The upload script stops a superseded commit and an already-delivered build
// before it hands the package to Apple. Each re-check must stay between the
// package step and the upload, in this order, under errexit.
function assertUploadRechecks(source) {
  const lines = source.split('\n');
  const at = (pattern) => lines.findIndex((line) => pattern.test(line));
  const packaged = at(/^esac$/u);
  const superseded = at(
    /^node scripts\/app-version\/allocate\.mjs --assert-current$/u
  );
  const delivered = at(
    /^GITHUB_OUTPUT="\$recheck_output" node scripts\/app-version\/apple-guard\.mjs MAC_OS "\$build_name" "\$build_number"$/u
  );
  const skipUpload = at(/^if ! grep -qx 'present=true' "\$recheck_output"/u);
  const upload = at(/^\s+xcrun altool --upload-app\b/u);
  for (const [name, index] of Object.entries({
    packaged,
    superseded,
    delivered,
    skipUpload,
    upload,
  })) {
    assert.ok(index >= 0, `the upload script keeps its ${name} step`);
  }
  assert.ok(
    packaged < superseded && superseded < delivered,
    'the superseded check runs first, then the already-delivered check'
  );
  assert.ok(
    delivered < skipUpload && skipUpload < upload,
    'the upload runs only after both checks and only when not delivered'
  );
  assert.match(source, /^set -euo pipefail$/mu);
}

test('the macOS upload re-checks supersession and delivery before uploading', () => {
  assertUploadRechecks(fs.readFileSync(uploadScriptPath, 'utf8'));
});

test('the macOS upload guard fails when a re-check is removed or reordered', () => {
  const source = fs.readFileSync(uploadScriptPath, 'utf8');
  const lines = source.split('\n');
  const dropped = [
    [
      'the superseded check',
      /^node scripts\/app-version\/allocate\.mjs --assert-current$/u,
    ],
    [
      'the already-delivered check',
      /^GITHUB_OUTPUT="\$recheck_output" node scripts\/app-version\/apple-guard\.mjs/u,
    ],
    ['the upload skip guard', /^if ! grep -qx 'present=true'/u],
    ['errexit', /^set -euo pipefail$/u],
  ];
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-upload-guard-'));
  try {
    const mutate = (name, edit) => {
      const file = path.join(scratch, `${name}.sh`);
      fs.writeFileSync(file, edit([...lines]).join('\n'));
      return fs.readFileSync(file, 'utf8');
    };
    for (const [label, pattern] of dropped) {
      const mutated = mutate(label.replaceAll(' ', '-'), (copy) =>
        copy.filter((line) => !pattern.test(line))
      );
      assert.notEqual(mutated, source, `${label} was found to remove`);
      assert.throws(() => assertUploadRechecks(mutated), label);
    }
    const swapped = mutate('swapped', (copy) => {
      const first = copy.findIndex((line) => /--assert-current$/u.test(line));
      const second = copy.findIndex((line) =>
        /apple-guard\.mjs MAC_OS/u.test(line)
      );
      [copy[first], copy[second]] = [copy[second], copy[first]];
      return copy;
    });
    assert.throws(() => assertUploadRechecks(swapped), 'swapped checks');
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
