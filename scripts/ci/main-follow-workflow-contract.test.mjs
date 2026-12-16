import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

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

  // RELEASE_TAGGER_PRIVATE_KEY must appear ONLY ONCE (inside the single mint-and-write step, never at workflow/job level)
  const keyRefs = yaml.match(/RELEASE_TAGGER_PRIVATE_KEY/gu) ?? [];
  assert.equal(
    keyRefs.length,
    2,
    'Expected exactly one env mapping (name + secret ref) on the isolated mint-and-write step'
  );
  assert.match(yaml, /id:\s*mint-and-write/u);
  assert.match(yaml, /id:\s*claim-and-plan/u);
  assert.match(yaml, /id:\s*confirm-or-fail/u);
});

test('N3 + N4 + N7: primary event-driven wake, no deployment_status, 15m schedule fast-exit before checkout, concurrency group, and fork-proof if:', () => {
  const yaml = readWorkflow(DRIVER_FILE);

  // N3: 15-minute schedule wake + NO deployment_status
  assert.match(
    yaml,
    /schedule:\s*\n\s*-\s*cron:\s*['"]\*\/15 \* \* \* \*['"]/u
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

  // N4: single-concurrency group (1 running + latest pending wins)
  assert.match(yaml, /group:\s*main-follow-driver\b/u);
  assert.match(yaml, /cancel-in-progress:\s*false/u);

  // N7: fork-proof job if: checking head_repository.full_name == github.repository
  assert.match(yaml, /head_repository\.full_name\s*==\s*github\.repository/u);
  assert.match(yaml, /workflow_run\.event\s*==\s*'push'/u);
  assert.match(yaml, /workflow_run\.head_branch\s*==\s*'main'/u);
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
