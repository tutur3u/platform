// supabase-production.yaml follows main: the automatic production migration
// target is the staging-verified main commit while it is current on main.
const { readStagingProof } = require('./fixtures/staging-proof-source.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  readWorkflowJobBlock,
  repoRoot,
} = require('./workflow-config-test-helpers.js');

test('Supabase production migration follows a staging-verified main commit', () => {
  const workflow = fs.readFileSync(
    path.join(repoRoot, '.github', 'workflows', 'supabase-production.yaml'),
    'utf8'
  );
  const evaluateJob = readWorkflowJobBlock(
    'supabase-production.yaml',
    'evaluate-prerequisites'
  );
  const deployJob = readWorkflowJobBlock('supabase-production.yaml', 'deploy');
  const { source: proof } = readStagingProof(workflow);

  assert.match(
    workflow,
    /workflows:\n {6}- "Supabase Staging Migration"\n {6}- "Cloudflare Web Production Marker"\n {4}types:\n {6}- completed\n {4}branches:\n {6}- main\n {2}workflow_dispatch:/
  );
  assert.doesNotMatch(workflow, /"Production Deployment Planner"/);
  assert.doesNotMatch(workflow, /^ {2}check-ci:/m);
  assert.match(evaluateJob, /Compute pending migration changes/);
  assert.match(evaluateJob, /Check migration configuration/);
  assert.match(evaluateJob, /--ref-name production/);
  assert.match(evaluateJob, /no database changes are pending/);

  // Main source: the staging-verified commit, while it is current on main.
  assert.match(evaluateJob, /TRIGGER_WORKFLOW" = "Supabase Staging Migration"/);
  assert.match(
    evaluateJob,
    /staging migration trigger ran on '\$TRIGGER_BRANCH' instead of main/
  );
  assert.match(evaluateJob, /git\/ref\/heads\/main/);
  assert.doesNotMatch(evaluateJob, /git\/ref\/heads\/production/);
  // A staging-verified ancestor of the tip stays eligible while the migrations
  // tree is unchanged at the tip, so a busy main cannot starve production.
  // production-migration-target.test.js runs these branches; this pins the
  // ancestry direction (the tip must be ahead of the staged commit).
  assert.match(
    evaluateJob,
    /COMPARE_STATUS=\$\(gh api "repos\/\$REPOSITORY\/compare\/\$TRIGGER_SHA\.\.\.\$MAIN_TIP" --jq \.status\)/
  );
  assert.match(
    evaluateJob,
    /contents\/apps\/database\/supabase\?ref=\$1"[\s\S]*select\(\.type == "dir" and \.name == "migrations"\)/
  );
  assert.doesNotMatch(evaluateJob, /no longer the main tip/);
  assert.match(
    evaluateJob,
    /elif \[ "\$EVENT_NAME" = "workflow_run" \]; then[\s\S]*production-migration-sql-guard\.mjs[\s\S]*ELIGIBLE=main/
  );
  assert.match(
    evaluateJob,
    /Verify production marker producer\n\s+if: steps\.evaluate\.outputs\.should_deploy == 'true' && steps\.evaluate\.outputs\.main_source != 'true'/
  );

  // Manual production-branch dispatches keep the planner and Cloudflare
  // marker prerequisites; the deploy job's main-source guard refuses them.
  assert.match(
    evaluateJob,
    /manual dispatches must run from the production branch/
  );
  assert.match(
    evaluateJob,
    /vercel-production\.yaml\/runs\?branch=production&head_sha=\$TARGET_SHA&per_page=1/
  );
  assert.match(evaluateJob, /PLANNER_SHA" != "\$TARGET_SHA"/);
  assert.match(
    evaluateJob,
    /deployments\?environment=cloudflare-production-web&per_page=100/
  );
  assert.match(evaluateJob, /\(\$payload\.markerKind == "deployment"\)/);
  assert.match(evaluateJob, /DEPLOYMENT_MARKER_HAS_SUCCESS" != "true"/);
  assert.match(evaluateJob, /ELIGIBLE=planner/);
  for (const pattern of [
    /deployments\?environment=\$\{environment\}&sha=\$\{source\}/,
    /d\.sha === source\s*&&\s*d\.ref === source/,
    /p\.sha === source\s*&&\s*p\.markerKind/,
    /run\.status === 'completed'/,
    /run\.conclusion === 'success'/,
    /run\.run_attempt === Number\(p\.runAttempt\)/,
    /step\.status === 'completed'/,
    /step\.conclusion === 'success'/,
    /Cloudflare Web production deployment marker and staging migration are bound to \$\{target\}/,
    /staging migration is bound to its tree-equal parent \$\{source\}/,
  ])
    assert.match(proof, pattern);
  assert.doesNotMatch(proof, /run\.conclusion === 'skipped'/);

  assert.match(evaluateJob, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(
    deployJob,
    /needs: \[evaluate-prerequisites\][\s\S]*if: github\.repository == 'tutur3u\/platform' && \(\(github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/production' && inputs\.list_only != true\) \|\| \(github\.event_name == 'workflow_run' && github\.ref == 'refs\/heads\/main'\)\) && needs\.evaluate-prerequisites\.outputs\.trusted_trigger == 'true' && needs\.evaluate-prerequisites\.outputs\.should_deploy == 'true'\r?\n/
  );
  assert.match(
    deployJob,
    /ref: \$\{\{ needs\.evaluate-prerequisites\.outputs\.target_sha \}\}/
  );
  assert.match(deployJob, /supabase db push --remote --include-all --yes/);
  // The reviewer can approve long after evaluation, so the deploy job re-proves
  // main before the coordinator lease and again just before the lease check
  // that precedes the push.
  const current = 'bash scripts/ci/production-migration-target-current.sh';
  const begin = deployJob.indexOf('phase: begin');
  const lease = deployJob.indexOf(
    '- name: Check the deployment coordinator lease'
  );
  const push = deployJob.indexOf('supabase db push --remote');
  const first = deployJob.indexOf(current);
  const second = deployJob.indexOf(current, first + current.length);
  assert.ok(first > 0 && first < begin, 'main re-proved before the lease');
  assert.ok(
    second > begin && second < lease && lease < push,
    'main re-proved after the grant and before the push lease check'
  );
  assert.equal(deployJob.indexOf(current, second + current.length), -1);
  // The run's main tip may have advanced past the target, never the reverse.
  assert.match(
    deployJob,
    /test "\$TARGET" = "\$GITHUB_SHA" \|\|\n\s+test "\$\(gh api "repos\/\$GITHUB_REPOSITORY\/compare\/\$TARGET\.\.\.\$GITHUB_SHA" --jq \.status\)" = ahead/
  );
  // A stale approval refuses once another run has moved the marker.
  const fence = deployJob.indexOf(
    '- name: Require the production migration base to be unchanged'
  );
  assert.ok(
    begin < fence && fence < lease && lease < push,
    'marker re-read under the granted lease, before the push lease check'
  );
  assert.match(
    deployJob.slice(fence, push),
    /resolve-changed-files\.ts --head-sha "\$TARGET_SHA" \\\n\s+--ref-name production --require-deployment-range[\s\S]*if \[ "\$CURRENT_BASE" != "\$BASE_SHA" \]; then[\s\S]*exit 1/
  );
  assert.match(deployJob, /Record successful production migration marker/);
  assert.match(deployJob, /scripts\/ci\/record-deployment-marker\.ts/);
});
