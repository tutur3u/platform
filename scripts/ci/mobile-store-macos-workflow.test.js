const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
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

test('macOS signing stays manual unless cloud mode is chosen and isolates credentials', () => {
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
  assert.match(mac.if, /github\.ref == 'refs\/heads\/production'/u);

  const macText = workflow.slice(
    workflow.indexOf('  publish-macos-app-store:'),
    workflow.indexOf('  prepare-macos-store-listing:')
  );
  assert.match(macText, /env\.MAC_SIGNING_MODE == 'cloud'/u);
  assert.match(macText, /mac-app-store-cloud-build\.sh/u);
  assert.match(macText, /fetch-apple-bundle\.sh macos$/mu);
  const macPods = mac.steps.find(
    (step) => step.name === 'Install macOS pods with refreshed specs'
  );
  assert.ok(macPods);
  assert.equal(macPods['working-directory'], 'apps/mobile/macos');
  assert.equal(macPods.run, 'pod install --repo-update');
  assert.equal(
    mac.steps.find((step) => step.name === 'Cleanup macOS release files').if,
    'always()'
  );
});

test('prepare-macos-store-listing runs production-only, defaults to dry run, and passes demo account by secret name', () => {
  const workflow = fs.readFileSync(workflowPath, 'utf8');
  const parsed = parseWorkflow();
  const inputs = parsed.true.workflow_dispatch.inputs;
  assert.equal(inputs.apply_listing.type, 'boolean');
  assert.equal(inputs.apply_listing.default, false);

  const listing = parsed.jobs['prepare-macos-store-listing'];
  assert.equal(listing.environment, 'mobile-store-beta');
  assert.deepEqual(listing.permissions, {
    actions: 'read',
    contents: 'read',
    deployments: 'read',
    'id-token': 'write',
  });
  assert.equal(
    listing.if,
    "github.event_name == 'workflow_dispatch' && inputs.mode == 'macos_listing' && github.ref == 'refs/heads/production' && needs.check-ci.outputs.should_run == 'true'"
  );

  const listingText = workflow.slice(
    workflow.indexOf('  prepare-macos-store-listing:'),
    workflow.indexOf('  release-head-when-stale:')
  );
  assert.match(listingText, /fetch-apple-bundle\.sh macos-listing$/mu);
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
