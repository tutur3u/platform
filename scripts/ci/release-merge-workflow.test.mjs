import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { readWorkflow } = require('./workflow-yaml-test-helper');
const { jobs } = readWorkflow('release-please-auto-merge.yaml', { raw: true });
const step = (job, name) => {
  const result = job.steps.find((entry) => entry.name === name);
  assert.ok(result, name);
  return result;
};

test('candidate validation has read-only contents access and no promotion credentials', () => {
  assert.deepEqual(jobs.validate.permissions, { contents: 'read' });
  assert.equal(jobs.validate.environment, undefined);
  assert.doesNotMatch(
    JSON.stringify(jobs.validate),
    /\bsecrets\b|github\.token|GH_TOKEN|PUSH_TOKEN|RELEASE_PLEASE_TOKEN/u
  );
  const checkout = step(jobs.validate, 'Checkout the planned main revision');
  assert.equal(checkout.with['persist-credentials'], false);
  assert.equal(checkout.with.ref, '${{ needs.plan.outputs.main_sha }}');
  assert.equal(step(jobs.validate, 'Setup Bun').with['cache-enabled'], false);
  assert.equal(step(jobs.validate, 'Setup Flutter').with.cache, false);
  assert.equal(step(jobs.validate, 'Setup Flutter').with['pub-cache'], false);
  assert.deepEqual(jobs.plan.permissions, { contents: 'read' });
  assert.doesNotMatch(JSON.stringify(jobs.plan), /\bsecrets\b|github\.token/u);
});

test('candidate preparation publishes one artifact for both fresh consumer jobs', () => {
  assert.equal(
    jobs.plan.outputs.artifact_id,
    '${{ steps.bundle.outputs.artifact-id }}'
  );
  for (const job of [jobs.validate, jobs.merge]) {
    const download = step(job, 'Download the release merge candidate');
    assert.equal(
      download.with['artifact-ids'],
      '${{ needs.plan.outputs.artifact_id }}'
    );
    assert.equal(download.with.path, '${{ runner.temp }}');
    assert.equal(download.with['digest-mismatch'], 'error');
  }
  const checkout = step(jobs.merge, 'Checkout the planned main revision');
  assert.equal(checkout.with['persist-credentials'], false);
  assert.equal(checkout.with.ref, '${{ needs.plan.outputs.main_sha }}');
  assert.doesNotMatch(
    JSON.stringify(jobs.merge),
    /bun (?:install|validate)|checkout --detach|git merge --no-ff/u
  );
});

test('the main push requires successful validation of the same candidate and parents', () => {
  const gate = jobs.merge;
  const push = step(gate, 'Push verified release merge to main');
  const checkout = step(jobs.validate, 'Check out the immutable candidate');
  assert.deepEqual(gate.needs, ['plan', 'validate']);
  assert.match(gate.if, /needs\.validate\.result == 'success'/u);
  assert.match(
    push.if,
    /needs\.plan\.outputs\.should_merge == 'true' && needs\.validate\.result == 'success'/u
  );
  assert.equal(
    checkout.run,
    'node scripts/ci/release-merge-candidate.mjs validate-checkout'
  );
  assert.equal(
    checkout.env.CANDIDATE_SHA,
    '${{ needs.plan.outputs.candidate_sha }}'
  );
  assert.deepEqual(jobs.validate.outputs, {
    sha: '${{ steps.candidate.outputs.sha }}',
    tree: '${{ steps.candidate.outputs.tree }}',
    main: '${{ steps.candidate.outputs.main }}',
    release: '${{ steps.candidate.outputs.release }}',
  });
  assert.deepEqual(push.env, {
    PUSH_TOKEN: '${{ secrets.RELEASE_PLEASE_TOKEN }}',
    MERGED_BRANCH: '${{ needs.plan.outputs.branch }}',
    MAIN_SHA: '${{ needs.plan.outputs.main_sha }}',
    RELEASE_SHA: '${{ needs.plan.outputs.release_sha }}',
    CANDIDATE_SHA: '${{ needs.plan.outputs.candidate_sha }}',
    CANDIDATE_TREE: '${{ needs.plan.outputs.tree }}',
    VALIDATED_SHA: '${{ needs.validate.outputs.sha }}',
    VALIDATED_TREE: '${{ needs.validate.outputs.tree }}',
    VALIDATED_MAIN: '${{ needs.validate.outputs.main }}',
    VALIDATED_RELEASE: '${{ needs.validate.outputs.release }}',
  });
  assert.equal(
    push.run,
    'node scripts/ci/release-merge-candidate.mjs push-main'
  );
});

test('installation and validation run after checkout of the immutable candidate', () => {
  const steps = jobs.validate.steps;
  const index = (name) => steps.indexOf(step(jobs.validate, name));
  assert.ok(
    index('Check out the immutable candidate') <
      index('Install candidate dependencies')
  );
  assert.ok(
    index('Install candidate dependencies') <
      index('Build candidate workspace setup')
  );
  assert.ok(
    index('Build candidate workspace setup') < index('Validate the candidate')
  );
  assert.equal(
    step(jobs.validate, 'Setup Flutter').if,
    "steps.mobile.outputs.changed == 'true'"
  );
});

function simulateValidation(
  head,
  { rewrite = false, mobile = false, untracked = false } = {}
) {
  const script = step(jobs.validate, 'Validate the candidate').run;
  const harness = `
    git() {
      case "$1" in
        rev-parse) echo "$FIXTURE_HEAD" ;;
        diff) [[ "$FIXTURE_REWRITE" == false ]] ;;
        status) if [[ "$FIXTURE_UNTRACKED" == true ]]; then echo '?? injected.ts'; fi ;;
        *) exit 91 ;;
      esac
    }
    node() { echo "$*"; }
    bun() { echo "$*"; }
  `;
  return spawnSync('bash', ['-c', harness + script], {
    encoding: 'utf8',
    env: {
      PATH: '/usr/bin:/bin',
      FIXTURE_HEAD: head,
      FIXTURE_REWRITE: String(rewrite),
      FIXTURE_UNTRACKED: String(untracked),
      MOBILE_CHANGED: String(mobile),
      CANDIDATE_SHA: 'a'.repeat(40),
    },
  });
}

test('candidate validation checks mobile on the pinned commit when needed', () => {
  const result = simulateValidation('a'.repeat(40), { mobile: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), [
    'release:sync-platform-version',
    'scripts/ci/release-docs-inventory.js --integration',
    'ff',
    'validate',
    'check:mobile',
  ]);
});

test('candidate validation refuses a different checkout or a normalizer rewrite', () => {
  const mismatch = simulateValidation('b'.repeat(40));
  assert.equal(mismatch.status, 1, mismatch.stderr);
  assert.equal(mismatch.stdout, '');
  const rewrite = simulateValidation('a'.repeat(40), { rewrite: true });
  assert.equal(rewrite.status, 1, rewrite.stderr);
  assert.doesNotMatch(rewrite.stdout, /^validate$/mu);
});

test('candidate validation rejects untracked files from normalization', () => {
  const result = simulateValidation('a'.repeat(40), { untracked: true });
  assert.equal(result.status, 1, result.stderr);
  assert.doesNotMatch(result.stdout, /^validate$/mu);
});
