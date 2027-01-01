import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildCatalogDispatch,
  CATALOG_BY_APP,
} from './main-follow-catalog.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const WORKFLOWS_DIR = path.join(ROOT, '.github', 'workflows');
const DRIVER_FILE = 'main-follow-driver.yaml';

function readWorkflow(name) {
  return fs.readFileSync(path.join(WORKFLOWS_DIR, name), 'utf8');
}

function listWorkflowFiles() {
  return fs
    .readdirSync(WORKFLOWS_DIR)
    .filter((f) => /\.ya?ml$/u.test(f))
    .sort();
}

test('H3 + N5: ONLY main-follow-driver.yaml references environment release-tagger', () => {
  const referencing = [];
  for (const file of listWorkflowFiles()) {
    const content = readWorkflow(file);
    if (
      /(?:^|\s)environment\s*:\s*(?:release-tagger\b|\n\s+name\s*:\s*release-tagger\b)/mu.test(
        content
      )
    ) {
      referencing.push(file);
    }
  }
  assert.deepEqual(referencing, [DRIVER_FILE]);
});

test('N5: Job 2 checks out exact github.sha only, runs no install, passes claim data via env (no ${{ }} in run:), and scopes private key to one step', () => {
  const yaml = readWorkflow(DRIVER_FILE);

  // Must never check out workflow_run.head_sha or download triggering artifacts
  assert.doesNotMatch(yaml, /github\.event\.workflow_run\.head_sha/u);
  assert.doesNotMatch(yaml, /download-artifact/u);
  // Must check out exact github.sha with persist-credentials: false
  assert.match(yaml, /ref:\s*\$\{\{\s*github\.sha\s*\}\}/u);
  assert.match(yaml, /persist-credentials:\s*false/u);
  // Must NOT run bun/npm/pnpm install in driver workflow
  assert.doesNotMatch(yaml, /\b(?:bun|npm|pnpm|yarn)\s+install\b/u);

  // No ${{ ... }} interpolation inside any `run:` block!
  const runBlockMatches = yaml.matchAll(
    /^\s+run:\s*(?:\|\s*\n([\s\S]*?)(?=\n\s{0,8}[a-z-]+:|\n*$)|([^\n]+))/gmu
  );
  for (const match of runBlockMatches) {
    const body = match[1] ?? match[2] ?? '';
    assert.doesNotMatch(
      body,
      /\$\{\{/u,
      `Found forbidden \${{ }} interpolation inside run block: ${body.trim()}`
    );
  }

  // RELEASE_TAGGER_DEPLOY_KEY must appear ONLY ONCE (inside the single tag-and-dispatch-writes step, never at workflow/job level)
  const keyRefs = yaml.match(/RELEASE_TAGGER_DEPLOY_KEY/gu) ?? [];
  assert.equal(
    keyRefs.length,
    2,
    'Expected exactly one env mapping (name + secret ref) on the isolated tag-and-dispatch-writes step'
  );
  // Zero legacy GitHub App secrets remain anywhere in the driver workflow.
  assert.doesNotMatch(yaml, /RELEASE_TAGGER_APP_ID/u);
  assert.doesNotMatch(yaml, /RELEASE_TAGGER_INSTALLATION_ID/u);
  assert.doesNotMatch(yaml, /RELEASE_TAGGER_PRIVATE_KEY/u);
  assert.match(yaml, /id:\s*tag-and-dispatch-writes/u);
  assert.match(yaml, /id:\s*claim-and-plan/u);
  assert.match(yaml, /id:\s*confirm-or-fail/u);

  // Job 2 permissions: contents:read, actions:write, id-token:write (NO contents:write, NO workflows:write)
  const tagStart = yaml.indexOf('  tag-and-dispatch:');
  assert.ok(tagStart >= 0);
  const tagSection = yaml.slice(tagStart);
  assert.match(tagSection, /contents:\s*read/u);
  assert.match(tagSection, /actions:\s*write/u);
  assert.match(tagSection, /id-token:\s*write/u);
  assert.doesNotMatch(tagSection, /contents:\s*write/u);
  assert.doesNotMatch(tagSection, /workflows:\s*write/u);
  assert.match(tagSection, /fetch-depth:\s*0/u);
  assert.match(tagSection, /filter:\s*blob:none/u);
});

test('Catalog inputs match declared workflow_dispatch.inputs on every publisher workflow', () => {
  const sampleSha = 'a'.repeat(40);
  const inputsByWorkflow = new Map();
  for (const [app, entry] of Object.entries(CATALOG_BY_APP)) {
    if (!inputsByWorkflow.has(entry.workflow)) {
      const wf = readWorkflow(entry.workflow);
      const wdMatch =
        /workflow_dispatch:\s*\n\s+inputs:\s*\n([\s\S]*?)(?=\n\s{0,2}[a-z_-]+:|\n*$)/u.exec(
          wf
        );
      assert.ok(
        wdMatch,
        `Missing workflow_dispatch.inputs in ${entry.workflow}`
      );
      const declared = new Set(
        [...wdMatch[1].matchAll(/^ {6}([a-zA-Z0-9_-]+):/gmu)].map((m) => m[1])
      );
      inputsByWorkflow.set(entry.workflow, declared);
    }
    const built = buildCatalogDispatch({
      app,
      sha: sampleSha,
      dispatchId: `${app}:${sampleSha}:1:112233445566`,
      observedCurrentSha: 'b'.repeat(40),
      stopRevision: 0,
    });
    const declared = inputsByWorkflow.get(entry.workflow);
    for (const key of Object.keys(built.inputs)) {
      assert.ok(
        declared.has(key),
        `Catalog input "${key}" for ${app} is not declared in ${entry.workflow} workflow_dispatch.inputs`
      );
    }
  }
});

test('N3 + N4 + N7: hourly or manual wake only, schedule fast-exit before checkout, concurrency group, and fork-proof if:', () => {
  const yaml = readWorkflow(DRIVER_FILE);

  // N3: Only the timer and manual dispatch can start the driver
  assert.match(
    yaml,
    /schedule:\s*\n\s*-\s*cron:\s*['"]0,20,40 \* \* \* \*['"]/u
  );
  assert.doesNotMatch(yaml, /^\s*deployment_status:/mu);
  // Fast-exit Job 0 (`check-due`) exists and runs BEFORE checkout on schedule
  assert.match(yaml, /^\s{2}check-due:/mu);
  const checkDueStart = yaml.indexOf('  check-due:');
  const planStart = yaml.indexOf('  plan-and-enqueue:');
  assert.ok(checkDueStart >= 0 && planStart > checkDueStart);
  const checkDueSection = yaml.slice(checkDueStart, planStart);
  assert.doesNotMatch(checkDueSection, /actions\/checkout/u);
  assert.doesNotMatch(checkDueSection, /actions\/setup-node/u);
  assert.match(checkDueSection, /\/v1\/main-follow\/state/u);

  // Queue manual runs behind active work.
  assert.match(yaml, /queue:\s*max/u);
  assert.match(yaml, /group:\s*main-follow-driver\b/u);
  assert.match(yaml, /cancel-in-progress:\s*false/u);

  assert.doesNotMatch(yaml, /^  workflow_run:/mu);
  assert.match(checkDueSection, /env.GITHUB_REPOSITORY, 'tutur3u\/platform'/u);
  assert.match(checkDueSection, /env.GITHUB_REF, 'refs\/heads\/main'/u);
  assert.match(checkDueSection, /lastEnqueuedSha !== env.GITHUB_SHA/u);
  assert.match(yaml, /MAIN_FOLLOW_APP:.*inputs.app/u);
  assert.match(yaml, /MAIN_FOLLOW_SELECTED:.*outputs.selected/u);
  assert.match(yaml, /MAIN_FOLLOW_BASE:.*outputs.base/u);
});

test('N3 ownership docs and guard record the scoped main-follow-driver.yaml wake exception', () => {
  const doc = fs.readFileSync(
    path.join(
      ROOT,
      'docs-internal/build/devops/cloudflare-backend-ownership.mdx'
    ),
    'utf8'
  );
  assert.match(doc, /main-follow-driver\.yaml/u);
  assert.match(doc, /\/v1\/main-follow\/state/u);
  const guard = fs.readFileSync(
    path.join(ROOT, 'scripts/ci/cloudflare-backend-ownership.js'),
    'utf8'
  );
  assert.match(guard, /GITHUB_WORKFLOW_WAKE_EXCEPTIONS/u);
  assert.match(guard, /main-follow-driver\.yaml/u);
});

test('Held #1 + MED-4 + LOW-8 + Config: inert var gate on every job, trusted main gate, newest_green_sha wired, runbook exists, and parity fixture matches live', () => {
  const yaml = readWorkflow(DRIVER_FILE);

  // Every job checks vars.MAIN_FOLLOW_DRIVER == 'enabled' in its job-level if: (0 runners when disabled)
  const checkDueIf = yaml.slice(
    yaml.indexOf('  check-due:'),
    yaml.indexOf('    runs-on:', yaml.indexOf('  check-due:'))
  );
  const planIf = yaml.slice(
    yaml.indexOf('  plan-and-enqueue:'),
    yaml.indexOf('    runs-on:', yaml.indexOf('  plan-and-enqueue:'))
  );
  const tagIf = yaml.slice(
    yaml.indexOf('  tag-and-dispatch:'),
    yaml.indexOf('    runs-on:', yaml.indexOf('  tag-and-dispatch:'))
  );
  assert.match(checkDueIf, /vars\.MAIN_FOLLOW_DRIVER\s*==\s*'enabled'/u);
  assert.match(planIf, /vars\.MAIN_FOLLOW_DRIVER\s*==\s*'enabled'/u);
  assert.match(tagIf, /vars\.MAIN_FOLLOW_DRIVER\s*==\s*'enabled'/u);
  // A failed app turns the run red in a job that holds nothing.
  const named = yaml.slice(yaml.indexOf('  name-failed-app:'));
  assert.match(named, /vars\.MAIN_FOLLOW_DRIVER\s*==\s*'enabled'/u);
  assert.match(named, /needs\.tag-and-dispatch\.result == 'success'/u);
  assert.match(named, /outputs\.failed_app != ''/u);
  assert.match(named, /permissions: \{\}/u);
  assert.match(named, /^ {10}exit 1$/mu);
  assert.match(
    yaml,
    /^ {6}failure: \$\{\{ steps\.publisher\.outputs\.failure \}\}$/mu
  );
  assert.match(
    named,
    /FAILURE: \$\{\{ needs\.tag-and-dispatch\.outputs\.failure \}\}/u
  );
  assert.equal(
    yaml.split('MAIN_FOLLOW_LIMIT: ${{ vars.MAIN_FOLLOW_LIMIT }}').length,
    3
  );
  // Both steps that choose or write read the apps that are left out.
  assert.equal(
    yaml.split('MAIN_FOLLOW_LEFT_OUT: ${{ vars.MAIN_FOLLOW_LEFT_OUT }}').length,
    3
  );
  assert.match(yaml, /GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/u);

  // Both entry points require main.
  const onSection = yaml.slice(0, yaml.indexOf('\njobs:'));
  assert.match(onSection, /^  workflow_dispatch:/mu);

  // MED-4: Job 1 outputs newest_green_sha and passes it via env into Job 2
  assert.match(yaml, /newest_green_sha:\s*\$\{\{/u);
  assert.match(yaml, /MAIN_FOLLOW_NEWEST_GREEN_SHA:/u);

  // LOW-8: operator runbook exists and is in apps/docs/docs.json
  const runbookPath = path.join(
    ROOT,
    'apps/docs/build/devops/main-follow-rollout.mdx'
  );
  assert.ok(
    fs.existsSync(runbookPath),
    'Missing apps/docs main-follow runbook'
  );
  const docsJson = fs.readFileSync(
    path.join(ROOT, 'apps/docs/docs.json'),
    'utf8'
  );
  assert.match(docsJson, /build\/devops\/main-follow-rollout/u);

  // Config item 7: previousIdentity has 3 live secrets + 7 vars with the
  // kill switch off; target turns it on; fields: ["vars"]
  const fixture = JSON.parse(
    fs.readFileSync(
      path.join(
        ROOT,
        'scripts/ci/fixtures/cf-worker-parity/deploy-coordinator.json'
      ),
      'utf8'
    )
  );
  assert.equal(fixture.previousIdentity.secrets.length, 3);
  assert.equal(fixture.identity.secrets.length, 3);
  assert.deepEqual(fixture.previousIdentity.secrets, fixture.identity.secrets);
  assert.equal(Object.keys(fixture.previousIdentity.vars).length, 7);
  assert.equal(
    fixture.previousIdentity.vars.DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED,
    'false'
  );
  assert.equal(Object.keys(fixture.identity.vars).length, 7);
  assert.equal(
    fixture.identity.vars.DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED,
    'true'
  );
  assert.deepEqual(fixture.transition.fields, ['vars']);
});
