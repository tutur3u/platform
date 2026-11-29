const fs = require('node:fs');
const path = require('node:path');

const workerTypes = {
  project: 'tsconfig.json',
  artifact: '.cloudflare/types/index.d.ts',
  command: 'bun',
  args: ['run', 'cf', 'workers', 'types'],
  env: { CF_SEND_TELEMETRY: 'false' },
};

const handlerTypes = {
  project: 'tsconfig.worker.json',
  artifact: '.typecheck/app/src/runtime/handler.d.ts',
  command: 'bun',
  args: ['run', 'type-check:boundary'],
};

// Only opt in to package-owned commands that run locally without a build or
// provider credentials. In particular, the boundary command emits only types.
const prerequisites = {
  'apps/abuse-guard': workerTypes,
  'apps/calendar': handlerTypes,
  'apps/mail': handlerTypes,
  'apps/mastermind-store': workerTypes,
  'apps/roadmap': {
    project: 'tsconfig.json',
    artifact: 'src/routeTree.gen.ts',
    command: 'node',
    args: ['scripts/generate-route-tree.cjs'],
  },
  'apps/sso-signer': workerTypes,
  'apps/workspace-secrets': workerTypes,
};

function typeCheckPrerequisite(workspace) {
  return prerequisites[workspace];
}

function prepareTypeCheck(prerequisite, workspace, projects, context) {
  if (
    !prerequisite ||
    !projects.includes(path.posix.join(workspace, prerequisite.project))
  ) {
    return;
  }
  const { artifact, command, args, env } = prerequisite;
  const cwd = path.join(context.root, workspace);
  const outputFile = path.join(cwd, artifact);
  // The generators know their full input graph. Invoke them even on warm
  // checkouts so deletions, dependency changes and branch switches are covered.
  const [binary, ...argv] = [...(context.ttr ?? []), command, ...args];
  const result = context.spawn(binary, argv, {
    cwd,
    encoding: 'utf8',
    env: env ? { ...(context.env ?? process.env), ...env } : context.env,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (
    result.status === 0 &&
    !result.error &&
    fs.statSync(outputFile, { throwIfNoEntry: false })?.isFile()
  ) {
    return;
  }
  const remedy = [command, ...args].join(' ');
  return {
    status: 'fail',
    detail: `could not prepare ${workspace}/${artifact}. Run \`${remedy}\` in ${workspace}.`,
    output: [result.error?.message, result.stdout, result.stderr]
      .filter(Boolean)
      .join('\n')
      .trim(),
  };
}

module.exports = { prepareTypeCheck, typeCheckPrerequisite };
