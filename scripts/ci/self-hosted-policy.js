const hostedLabel =
  /^(?:ubuntu|macos|windows)-(?:latest|\d+(?:\.\d+)?)(?:-arm)?$|^xcode-27$/u;

const repository = "github.repository == 'tutur3u/platform'";
const dispatch = "github.event_name == 'workflow_dispatch'";
const mainRef = "github.ref == 'refs/heads/main'";
const productionRef = "github.ref == 'refs/heads/production'";
const protectedSecretWriteRoute =
  '${{ fromJSON(inputs.environment == \'production\' && \'["self-hosted","tuturuuu-protected"]\' || \'["ubuntu-latest"]\') }}';

// Match the whole reviewed condition so extra boolean clauses require review.
const protectedProductionJobs = new Map([
  [
    'release-bot-signoff.yaml:signoff',
    `${repository} && ${mainRef} && github.run_attempt == '1'`,
  ],
  [
    'shared-secret-copy.yaml:copy-repo-secret',
    `${repository} && ${dispatch} && ${mainRef} && inputs.secret != 'MEET_REALTIME_TOKEN_SECRET'`,
  ],
  [
    'shared-secret-copy.yaml:copy-meet',
    `${repository} && ${dispatch} && ${mainRef} && inputs.secret == 'MEET_REALTIME_TOKEN_SECRET'`,
  ],
  ['shared-secret-write.yaml:write', `${repository} && ${mainRef}`],
  ['supabase-family-key.yaml:manage', `${repository} && ${mainRef}`],
  ['supabase-service-key.yaml:manage', `${repository} && ${mainRef}`],
  [
    'supabase-production-migration-only.yaml:migrate',
    `${repository} && ${dispatch} && ${mainRef}`,
  ],
  [
    'supabase-production.yaml:deploy',
    `${repository} && ((${dispatch} && ${productionRef} && inputs.list_only != true) || (github.event_name == 'workflow_run' && ${mainRef})) && needs.evaluate-prerequisites.outputs.trusted_trigger == 'true' && needs.evaluate-prerequisites.outputs.should_deploy == 'true'`,
  ],
  [
    'supabase-production.yaml:list-versions',
    `${repository} && ${dispatch} && ${mainRef} && inputs.list_only == true`,
  ],
  ['whiteboards-worker-secrets.yaml:write', `${repository} && ${mainRef}`],
  [
    'workspace-review-plan-grant-production.yaml:grant',
    `${repository} && ${dispatch} && github.ref_protected && ${mainRef}`,
  ],
  [
    'worlds-labs-readonly-inventory.yaml:readonly-inventory',
    `${repository} && ${dispatch} && (${mainRef} || ${productionRef})`,
  ],
]);

function isProtectedProductionJob(file, id, workflow, job) {
  const expectedCondition = protectedProductionJobs.get(`${file}:${id}`);
  if (
    !expectedCondition ||
    !Object.hasOwn(workflow.on ?? {}, 'workflow_dispatch')
  ) {
    return false;
  }
  // Only the hosted prerequisite evaluator uses the workflow_run trigger.
  const events = Object.keys(workflow.on);
  if (
    events.some(
      (event) =>
        event !== 'workflow_dispatch' &&
        !(file === 'supabase-production.yaml' && event === 'workflow_run')
    )
  )
    return false;

  if (typeof job.if !== 'string') return false;
  const condition = job.if.trim();
  if (
    condition !== expectedCondition &&
    condition !== `\${{ ${expectedCondition} }}`
  )
    return false;

  const route = job['runs-on'];
  if (file === 'shared-secret-write.yaml')
    return route === protectedSecretWriteRoute;
  return (
    Array.isArray(route) &&
    route.length === 2 &&
    route[0] === 'self-hosted' &&
    route[1] === 'tuturuuu-protected'
  );
}

function runnerLabels(file, job, desktopPlatforms) {
  const route = job['runs-on'];
  if (route === '${{ matrix.os }}') {
    const matrix = job.strategy?.matrix;
    if (!Array.isArray(matrix?.os) || !matrix.os.length) return [];
    return [
      ...matrix.os,
      ...(matrix.include || []).flatMap((row) =>
        Object.hasOwn(row, 'os') ? [row.os] : []
      ),
    ];
  }
  if (
    file === 'desktop-beta.yaml' &&
    route === '${{ matrix.runner }}' &&
    job.strategy?.matrix ===
      '${{ fromJSON(needs.release-status.outputs.matrix) }}'
  ) {
    return Object.values(desktopPlatforms).map(({ runner }) => runner);
  }
  if (
    route ===
    "${{ github.event_name == 'workflow_dispatch' && inputs.target == 'ios' && 'macos-15' || 'ubuntu-latest' }}"
  ) {
    return ['macos-15', 'ubuntu-latest'];
  }
  return [route];
}

async function lintSelfHostedWorkflows(workflows) {
  const { DESKTOP_PLATFORMS } =
    await import('../desktop-deployment/platforms.mjs');
  const errors = [];
  // Scan reusable callees and direct jobs so PR routes stay hosted across
  // callers. Protected dispatch jobs must match the reviewed exceptions.
  for (const [file, workflow] of Object.entries(workflows)) {
    for (const [id, job] of Object.entries(workflow.jobs || {})) {
      if (!Object.hasOwn(job, 'runs-on')) continue;
      if (isProtectedProductionJob(file, id, workflow, job)) continue;
      const labels = runnerLabels(file, job, DESKTOP_PLATFORMS);
      if (!labels.length || labels.some((label) => !hostedLabel.test(label))) {
        errors.push(
          `${file}:${id}: runs-on must select a GitHub-hosted runner`
        );
      }
    }
  }
  return errors;
}

module.exports = { lintSelfHostedWorkflows };

async function main() {
  const { readAllWorkflows } = require('./workflow-yaml-test-helper');
  const errors = await lintSelfHostedWorkflows(
    readAllWorkflows(undefined, { raw: true })
  );
  for (const error of errors) console.error(error);
  process.exitCode = errors.length ? 1 : 0;
}

if (require.main === module) main();
