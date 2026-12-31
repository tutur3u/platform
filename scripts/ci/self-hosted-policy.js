const { isDesktopDiagnostic } = require('./pr-label-gate');
const hostedLabel =
  /^(?:ubuntu|macos|windows)-(?:latest|\d+(?:\.\d+)?)(?:-arm)?$|^xcode-27$/u;

const repository = "github.repository == 'tutur3u/platform'";
const mainRef = "github.ref == 'refs/heads/main'";

// Releases whose Mac is chosen by hand, from a fixed list of hosted ones.
const chosenMac = new Set([
  'lumen-release.yaml',
  'desktop-nightly-release.yaml',
]);

// All workflows run on GitHub-hosted cloud runners; zero self-hosted exceptions.
const protectedProductionJobs = new Map();

// Jobs that generate or create a production secret value. Each run gets a fresh
// GitHub-hosted machine, so no host keeps the value or the credentials. The
// route alone does not protect them: the trigger, ref, environment (which holds
// the required reviewer) and token permissions are part of the same contract.
const hostedSecretRunner = 'ubuntu-24.04';
const hostedSecretJobs = new Map([
  ['shared-secret-write.yaml:write', 'shared-secret-${{ inputs.environment }}'],
  ['supabase-family-key.yaml:manage', 'supabase-family-key'],
  ['supabase-service-key.yaml:manage', 'supabase-family-key'],
]);

function hostedSecretJobErrors(file, workflow) {
  const errors = [];
  for (const [key, environment] of hostedSecretJobs) {
    const [owner, id] = key.split(':');
    if (owner !== file) continue;
    const job = workflow.jobs?.[id];
    const expect = (holds, rule) => {
      if (!holds) errors.push(`${key}: ${rule}`);
    };
    expect(
      job?.['runs-on'] === hostedSecretRunner,
      `runs-on must be ${hostedSecretRunner}`
    );
    expect(
      Object.keys(workflow.on ?? {}).join() === 'workflow_dispatch',
      'workflow_dispatch must be the only trigger'
    );
    expect(
      job?.if === `${repository} && ${mainRef}`,
      'if must admit only this repository on main'
    );
    expect(
      job?.environment === environment,
      `environment must be ${environment}`
    );
    expect(
      JSON.stringify(workflow.permissions) === '{"contents":"read"}' &&
        job?.permissions === undefined,
      'permissions must be contents: read only'
    );
    expect(
      Object.keys(workflow.jobs ?? {}).join() === id,
      'the workflow must have no other job'
    );
  }
  return errors;
}

function isProtectedProductionJob(file, id, workflow, job) {
  const expectedCondition = protectedProductionJobs.get(`${file}:${id}`);
  if (
    !expectedCondition ||
    !Object.hasOwn(workflow.on ?? {}, 'workflow_dispatch')
  ) {
    return false;
  }
  if (Object.keys(workflow.on).some((event) => event !== 'workflow_dispatch'))
    return false;

  if (typeof job.if !== 'string') return false;
  const condition = job.if.trim();
  if (
    condition !== expectedCondition &&
    condition !== `\${{ ${expectedCondition} }}`
  )
    return false;

  const route = job['runs-on'];
  return (
    Array.isArray(route) &&
    route.length === 2 &&
    route[0] === 'self-hosted' &&
    route[1] === 'tuturuuu-protected'
  );
}

function runnerLabels(file, workflow, job, desktopPlatforms) {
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
    ['mobile-deploy-stores.yaml', 'mobile-rn-internal-delivery.yaml'].includes(
      file
    ) &&
    route ===
      "${{ inputs.mode == 'rn_internal_ios' && 'xcode-27' || 'ubuntu-latest' }}"
  ) {
    return ['xcode-27', 'ubuntu-latest'];
  }
  if (
    route ===
    "${{ github.event_name == 'workflow_dispatch' && inputs.target == 'ios' && 'macos-15' || 'ubuntu-latest' }}"
  ) {
    return ['macos-15', 'ubuntu-latest'];
  }
  if (
    file === 'mobile-internal.yaml' &&
    Object.keys(workflow.on ?? {}).join() === 'workflow_dispatch' &&
    route === "${{ inputs.platform == 'ios' && 'xcode-27' || 'ubuntu-latest' }}"
  ) {
    return ['xcode-27', 'ubuntu-latest'];
  }
  // One of two hosted Macs, chosen when the release is started by hand.
  if (chosenMac.has(file) && route === '${{ inputs.runner }}') {
    const input = workflow.on?.workflow_dispatch?.inputs?.runner;
    const triggers = Object.keys(workflow.on ?? {})
      .sort()
      .join();
    const exact =
      (triggers === 'workflow_dispatch' ||
        (file === 'desktop-nightly-release.yaml' &&
          triggers === 'schedule,workflow_dispatch' &&
          job.if?.startsWith(
            "inputs.canary != true && github.repository == 'tutur3u/platform' && github.event_name == 'workflow_dispatch' &&"
          ) &&
          !job.if.includes('||'))) &&
      input?.type === 'choice' &&
      JSON.stringify(input.options) === '["macos-latest","macos-15"]';
    return exact ? input.options : [];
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
    errors.push(...hostedSecretJobErrors(file, workflow));
    for (const [id, job] of Object.entries(workflow.jobs || {})) {
      if (!Object.hasOwn(job, 'runs-on')) continue;
      if (isProtectedProductionJob(file, id, workflow, job)) continue;
      if (
        file === 'desktop-intel-beta.yaml' &&
        (id === 'build' || id === 'verify') &&
        job['runs-on'] === 'macos-26-intel' &&
        require('node:crypto')
          .createHash('sha256')
          .update(JSON.stringify(workflow))
          .digest('hex') ===
          '6c07f3ad61f2c67e7fbd0684bdc99bbd088541aa469fce437d850d8ca500792a'
      )
        continue;
      if (
        file === 'desktop-intel-diagnostic.yaml' &&
        id === 'intel' &&
        isDesktopDiagnostic(file, workflow) &&
        !Object.hasOwn(job, 'environment') &&
        job['runs-on'] === 'macos-26-intel'
      )
        continue;
      const labels = runnerLabels(file, workflow, job, DESKTOP_PLATFORMS);
      if (!labels.length || labels.some((label) => !hostedLabel.test(label))) {
        errors.push(
          `${file}:${id}: runs-on must select a GitHub-hosted runner`
        );
      }
    }
  }
  return errors;
}

module.exports = {
  hostedSecretJobs,
  lintSelfHostedWorkflows,
  protectedProductionJobs,
};

async function main() {
  const { readAllWorkflows } = require('./workflow-yaml-test-helper');
  const errors = await lintSelfHostedWorkflows(
    readAllWorkflows(undefined, { raw: true })
  );
  for (const error of errors) console.error(error);
  process.exitCode = errors.length ? 1 : 0;
}

if (require.main === module) main();
