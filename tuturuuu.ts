import { getMobileBuildDecision } from './scripts/ci/mobile-build-selection.ts';
import { isVerifiedProductionTestPath } from './scripts/ci/production-test-only-paths.ts';
import { mastermindProductionTarget } from './scripts/ci/mastermind-production-target.ts';
import { tasksProductionInputs } from './scripts/ci/tasks-production-inputs.ts';
import { buildWorkspaceDependencyClosure } from './scripts/ci/workspace-dependency-closure.ts';
import { ci } from './tuturuuu.ci.ts';
export { ci } from './tuturuuu.ci.ts';

export type WorkflowDecision = {
  matchedPaths: string[];
  reason: string;
  shouldRun: boolean;
};

export type WorkspaceManifest = {
  readonly dependencies: readonly string[];
  readonly name: string;
  readonly path: string;
};

export type WorkflowDecisionInput = {
  changedFiles?: string[] | null;
  ciConfig?: Record<string, boolean | undefined>;
  eventName?: string;
  // Workspaces whose bun.lock resolution changed; null or absent keeps
  // bun.lock global (unknown base, parse failure or shared resolution).
  lockfileWorkspaces?: readonly string[] | null;
  workflowName: string;
  workspaceManifests?: readonly WorkspaceManifest[];
  // scripts/ci/affected-apps.extra-edges.json: changed path prefix -> the
  // workspace dirs that import it without declaring a dependency.
  extraEdges?: ExtraWorkspaceEdges | null;
};

export type ExtraWorkspaceEdges = Readonly<Record<string, readonly string[]>>;

export type VercelWorkflowTarget = {
  app: string;
  appPath: string;
  packageName: string;
} & (
  | {
      buildInfoApp: string;
      framework: 'next';
    }
  | {
      buildInfoApp?: string;
      framework: 'tanstack-start';
    }
);

export const vercelWorkflowTargets = [
  {
    app: 'ai',
    appPath: 'apps/ai',
    buildInfoApp: 'ai',
    framework: 'tanstack-start',
    packageName: '@tuturuuu/ai-studio',
  },
  {
    app: 'apps',
    appPath: 'apps/apps',
    buildInfoApp: 'apps',
    framework: 'tanstack-start',
    packageName: '@tuturuuu/apps',
  },
  {
    app: 'calendar',
    appPath: 'apps/calendar',
    buildInfoApp: 'calendar',
    framework: 'next',
    packageName: '@tuturuuu/calendar',
  },
  {
    app: 'chat',
    appPath: 'apps/chat',
    buildInfoApp: 'chat',
    framework: 'next',
    packageName: '@tuturuuu/chat',
  },
  {
    app: 'cms',
    appPath: 'apps/cms',
    buildInfoApp: 'cms',
    framework: 'next',
    packageName: '@tuturuuu/cms',
  },
  {
    app: 'drive',
    appPath: 'apps/drive',
    buildInfoApp: 'drive',
    framework: 'tanstack-start',
    packageName: '@tuturuuu/drive',
  },
  {
    app: 'finance',
    appPath: 'apps/finance',
    buildInfoApp: 'finance',
    framework: 'next',
    packageName: '@tuturuuu/finance',
  },
  {
    app: 'inventory',
    appPath: 'apps/inventory',
    buildInfoApp: 'inventory',
    framework: 'next',
    packageName: '@tuturuuu/inventory',
  },
  {
    app: 'infrastructure',
    appPath: 'apps/admin',
    buildInfoApp: 'infrastructure',
    framework: 'next',
    packageName: '@tuturuuu/admin',
  },
  {
    app: 'storefront',
    appPath: 'apps/storefront',
    buildInfoApp: 'storefront',
    framework: 'tanstack-start',
    packageName: '@tuturuuu/storefront',
  },
  {
    app: 'meet',
    appPath: 'apps/meet',
    buildInfoApp: 'meet',
    framework: 'next',
    packageName: '@tuturuuu/meet',
  },
  {
    app: 'mail',
    appPath: 'apps/mail',
    buildInfoApp: 'mail',
    framework: 'next',
    packageName: '@tuturuuu/mail',
  },
  {
    app: 'tanstack-web',
    appPath: 'apps/tanstack-web',
    framework: 'tanstack-start',
    packageName: '@tuturuuu/tanstack-web',
  },
  {
    app: 'mind',
    appPath: 'apps/mind',
    buildInfoApp: 'mind',
    framework: 'next',
    packageName: '@tuturuuu/mind',
  },
  {
    app: 'nova',
    appPath: 'apps/nova',
    buildInfoApp: 'nova',
    framework: 'next',
    packageName: '@tuturuuu/nova',
  },
  {
    app: 'platform',
    appPath: 'apps/web',
    buildInfoApp: 'web',
    framework: 'next',
    packageName: '@tuturuuu/web',
  },
  {
    app: 'tools',
    appPath: 'apps/tools',
    buildInfoApp: 'tools',
    framework: 'tanstack-start',
    packageName: '@tuturuuu/tools',
  },
  {
    app: 'rewise',
    appPath: 'apps/rewise',
    buildInfoApp: 'rewise',
    framework: 'tanstack-start',
    packageName: '@tuturuuu/rewise',
  },
  {
    app: 'shortener',
    appPath: 'apps/shortener',
    framework: 'tanstack-start',
    packageName: '@tuturuuu/shortener',
  },
  {
    app: 'tasks',
    appPath: 'apps/tasks',
    buildInfoApp: 'tasks',
    framework: 'next',
    packageName: '@tuturuuu/tasks',
  },
  {
    app: 'teach',
    appPath: 'apps/teach',
    buildInfoApp: 'teach',
    framework: 'next',
    packageName: '@tuturuuu/teach',
  },
  {
    app: 'track',
    appPath: 'apps/track',
    buildInfoApp: 'track',
    framework: 'next',
    packageName: '@tuturuuu/track',
  },
  {
    app: 'learn',
    appPath: 'apps/learn',
    buildInfoApp: 'learn',
    framework: 'next',
    packageName: '@tuturuuu/learn',
  },
  {
    app: 'pay',
    appPath: 'apps/pay',
    buildInfoApp: 'pay',
    framework: 'next',
    packageName: '@tuturuuu/pay',
  },
  {
    app: 'contacts',
    appPath: 'apps/contacts',
    buildInfoApp: 'contacts',
    framework: 'next',
    packageName: '@tuturuuu/contacts',
  },
  {
    app: 'forms',
    appPath: 'apps/forms',
    buildInfoApp: 'forms',
    framework: 'next',
    packageName: '@tuturuuu/forms',
  },
  {
    app: 'git',
    appPath: 'apps/git',
    buildInfoApp: 'git',
    framework: 'tanstack-start',
    packageName: '@tuturuuu/git',
  },
] satisfies VercelWorkflowTarget[];

const appsNativeProductionInputs = [
  'scripts/ci/apps-native-artifact.py',
  'scripts/ci/apps-native-browser-fence.runtime.mjs',
  'scripts/ci/apps-native-browser.runtime.mjs',
  'scripts/ci/apps-native-production-mount.mjs',
  'scripts/ci/apps-native-runtime-launcher.mjs',
  'scripts/ci/apps-native-runtime-plan.mjs',
  'scripts/ci/apps-native-runtime-pointer.mjs',
  'scripts/ci/apps-native-runtime.mjs',
];

export const cloudflareProductionTargets = [
  {
    app: 'git',
    appPath: 'apps/git',
    packageName: '@tuturuuu/git',
    productionWorkflow: 'git-cloudflare.yaml',
  },
  {
    app: 'whiteboards',
    appPath: 'apps/whiteboards',
    packageName: '@tuturuuu/whiteboards',
    productionWorkflow: 'whiteboards-cloudflare.yaml',
  },
  {
    app: 'external',
    appPath: 'apps/external',
    packageName: '@tuturuuu/external',
    productionWorkflow: 'external-cloudflare.yaml',
  },
  ...(['calendar', 'mail', 'apps', 'tasks'] as const).map((app) => ({
    app,
    appPath: `apps/${app}`,
    packageName: `@tuturuuu/${app}`,
    additionalPaths:
      app === 'tasks'
        ? tasksProductionInputs
        : [
            'scripts/ci/wave1-',
            '.github/workflows/wave1-',
            ...(app === 'apps' ? appsNativeProductionInputs : []),
          ],
    productionWorkflow: `${app}-cloudflare.yaml`,
  })),
  ...(['cron-control', 'deploy-coordinator'] as const).map((app) => ({
    app,
    appPath: `apps/${app}`,
    productionWorkflow: `${app}-cloudflare.yaml`,
  })),
  {
    app: 'colab',
    appPath: 'apps/colab',
    packageName: '@tuturuuu/colab',
    productionWorkflow: 'colab-cloudflare.yaml',
  },
  {
    app: 'coordination',
    appPath: 'apps/coordination',
    additionalPaths: ['packages/utils/src/coordination'],
    productionWorkflow: 'coordination-cloudflare.yaml',
  },
  {
    app: 'devbox-control',
    appPath: 'apps/devbox-control',
    additionalPaths: [
      'packages/sdk/src/cli/devbox-agent',
      'packages/sdk/src/platform-devbox',
      'packages/utils/src/devbox-control',
    ],
    productionWorkflow: 'devbox-control-cloudflare.yaml',
  },
  {
    app: 'lettin',
    appPath: 'apps/lettin',
    packageName: '@tuturuuu/lettin',
    productionWorkflow: 'lettin-cloudflare.yaml',
  },
  {
    app: 'meet',
    appPath: 'apps/meet',
    packageName: '@tuturuuu/meet',
    additionalPaths: ['apps/meet-realtime/', 'apps/web/src/lib/meet/'],
    productionWorkflow: 'meet-cloudflare.yaml',
  },
  {
    app: 'parley',
    appPath: 'apps/parley',
    packageName: '@tuturuuu/parley',
    productionWorkflow: 'parley-cloudflare.yaml',
  },
  {
    app: 'worlds',
    appPath: 'apps/worlds',
    packageName: '@tuturuuu/worlds-viewer',
    productionWorkflow: 'worlds-cloudflare.yaml',
    additionalPaths: [
      '.github/actions/deploy-coordinator/',
      'scripts/ci/cf-worker-parity.mjs',
      'scripts/ci/cf-worker-settings.mjs',
      'scripts/ci/deploy-coordinator-client.mjs',
      'scripts/ci/fixtures/cf-worker-parity/worlds.json',
      'scripts/ci/production-publication-policy.ts',
      'scripts/ci/run-with-backoff.sh',
    ],
  },
  mastermindProductionTarget,
] as const;

const globalCloudflareAffectingPaths = new Set([
  '.github/actions/run-with-turbo-remote-cache/action.yml',
  '.github/actions/setup-bun-with-retry/action.yml',
  'bun.lock',
  'package.json',
  'turbo.json',
]);

const databaseMigrationWorkflows = new Set([
  'supabase-production.yaml',
  'supabase-staging.yaml',
]);

const databaseMigrationAffectingPaths = new Set([
  '.github/actions/setup-supabase-cli-with-retry/action.yml',
  '.github/workflows/supabase-production.yaml',
  '.github/workflows/supabase-staging.yaml',
  'scripts/ci/check-workflow-config.ts',
  'scripts/ci/github-deployment-markers.ts',
  'scripts/ci/record-deployment-marker.ts',
  'scripts/ci/production-test-only-paths.ts',
  'scripts/ci/mastermind-production-target.ts',
  'scripts/ci/tasks-production-inputs.ts',
  'scripts/ci/workspace-dependency-closure.ts',
  'scripts/ci/resolve-changed-files-core.ts',
  'scripts/ci/resolve-changed-files.ts',
  'scripts/ci/workflow-config-core.ts',
  'tuturuuu.ci.ts',
  'tuturuuu.ts',
]);

const scopedVercelAffectingPaths = [
  {
    apps: new Set(['inventory', 'storefront']),
    prefix: 'packages/ui/src/components/ui/storefront/',
  },
] as const;

const cloudflareTargetsByWorkflow = new Map(
  cloudflareProductionTargets.map((target) => [
    target.productionWorkflow,
    target,
  ])
);

function getConfiguredDecision(
  workflowName: string,
  ciConfig: Record<string, boolean | undefined>
): boolean {
  return ciConfig[workflowName] ?? true;
}

function normalizeChangedPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

function isOwnWorkflowChange(filePath: string, workflowName: string): boolean {
  return filePath === `.github/workflows/${workflowName}`;
}

export function isDatabaseSchemaPath(filePath: string): boolean {
  return (
    filePath.startsWith('apps/database/supabase/migrations/') &&
    filePath.endsWith('.sql')
  );
}

export function isDatabaseToolingPath(filePath: string): boolean {
  return (
    filePath.startsWith('apps/database/') && !isDatabaseSchemaPath(filePath)
  );
}

function isDatabaseMigrationAffectingPath(filePath: string): boolean {
  return (
    isDatabaseSchemaPath(filePath) ||
    databaseMigrationAffectingPaths.has(filePath)
  );
}

function getWorkspaceDirFromPath(filePath: string): string | null {
  const match = /^(apps|packages)\/[^/]+(?:\/|$)/.exec(filePath);
  return match?.[0].replace(/\/$/, '') ?? null;
}

function getScopedVercelOwners(filePath: string): ReadonlySet<string> | null {
  return (
    scopedVercelAffectingPaths.find(({ prefix }) => filePath.startsWith(prefix))
      ?.apps ?? null
  );
}

function getChangedWorkspaceName(
  filePath: string,
  manifests: readonly WorkspaceManifest[]
): string | null {
  const workspaceDir = getWorkspaceDirFromPath(filePath);

  if (!workspaceDir) {
    return null;
  }

  return (
    manifests.find((manifest) => manifest.path === workspaceDir)?.name ?? null
  );
}

// Workspaces whose installed dependencies a target can observe: its own
// closure plus the closures of workspaces it reads through additionalPaths.
// Null keeps bun.lock global.
function getLockfileClosure(
  target: VercelWorkflowTarget | (typeof cloudflareProductionTargets)[number],
  manifests: readonly WorkspaceManifest[]
): Set<string> | null {
  const owners = [
    'packageName' in target
      ? target.packageName
      : getChangedWorkspaceName(target.appPath, manifests),
    ...('additionalPaths' in target
      ? target.additionalPaths.map((prefix) =>
          getChangedWorkspaceName(prefix, manifests)
        )
      : []),
  ];
  const closure = new Set<string>();
  for (const owner of owners) {
    if (!owner) return null;
    const dependencies = buildWorkspaceDependencyClosure(owner, manifests);
    if (!dependencies) return null;
    for (const name of dependencies) closure.add(name);
  }
  return closure;
}

// Workspace dirs that import a changed path by relative import without a
// declared dependency, from affected-apps.extra-edges.json.
function getExtraEdgeDependents(
  filePath: string,
  extraEdges: ExtraWorkspaceEdges | null | undefined
): string[] {
  if (!extraEdges) return [];
  return Object.entries(extraEdges).flatMap(([prefix, dependents]) =>
    filePath.startsWith(prefix) ||
    (prefix.endsWith('/') && filePath === prefix.slice(0, -1))
      ? dependents
      : []
  );
}

export function getWorkflowDecision({
  changedFiles,
  ciConfig = ci,
  eventName,
  extraEdges = null,
  lockfileWorkspaces = null,
  workflowName,
  workspaceManifests = [],
}: WorkflowDecisionInput): WorkflowDecision {
  const configured = getConfiguredDecision(workflowName, ciConfig);

  if (!configured) {
    return {
      matchedPaths: [],
      reason: `${workflowName} is disabled in tuturuuu.ts`,
      shouldRun: false,
    };
  }

  if (eventName === 'workflow_dispatch') {
    return {
      matchedPaths: [],
      reason: 'workflow_dispatch bypasses affected-path gating',
      shouldRun: true,
    };
  }

  const mobileDecision = getMobileBuildDecision({
    changedFiles,
    eventName,
    workflowName,
  });
  if (mobileDecision) return mobileDecision;

  if (databaseMigrationWorkflows.has(workflowName)) {
    const normalizedChangedFiles =
      changedFiles?.map(normalizeChangedPath).filter(Boolean) ?? null;

    if (!normalizedChangedFiles) {
      const shouldRun = workflowName !== 'supabase-production.yaml';
      return {
        matchedPaths: [],
        reason: shouldRun
          ? 'changed-file state is unavailable, so staging migration gating is open'
          : 'changed-file state is unavailable, so production migration is blocked',
        shouldRun,
      };
    }

    if (normalizedChangedFiles.length === 0) {
      return {
        matchedPaths: [],
        reason: `${workflowName} migration marker already covers the target SHA`,
        shouldRun: false,
      };
    }

    const matchedPaths = normalizedChangedFiles.filter(
      isDatabaseMigrationAffectingPath
    );

    return {
      matchedPaths,
      reason:
        matchedPaths.length > 0
          ? `${workflowName} is affected by ${matchedPaths.length} database path(s)`
          : `${workflowName} has no pending database path changes`,
      shouldRun: matchedPaths.length > 0,
    };
  }

  const target = cloudflareTargetsByWorkflow.get(workflowName);

  if (!target) {
    return {
      matchedPaths: [],
      reason: `${workflowName} uses static tuturuuu.ts gating`,
      shouldRun: configured,
    };
  }

  const normalizedChangedFiles =
    changedFiles?.map(normalizeChangedPath).filter(Boolean) ?? null;

  if (!normalizedChangedFiles || normalizedChangedFiles.length === 0) {
    return {
      matchedPaths: [],
      reason: 'changed-file state is unavailable, so deployment gating is open',
      shouldRun: true,
    };
  }
  const dependencyClosure =
    'packageName' in target
      ? buildWorkspaceDependencyClosure(target.packageName, workspaceManifests)
      : new Set<string>();

  if (!dependencyClosure) {
    return {
      matchedPaths: [],
      reason: `workspace manifest for ${'packageName' in target ? target.packageName : target.app} is unavailable`,
      shouldRun: true,
    };
  }

  const lockfileClosure = getLockfileClosure(target, workspaceManifests);

  const matchedPaths = normalizedChangedFiles.filter((filePath) => {
    if (isDatabaseToolingPath(filePath)) return false;

    if (filePath === 'bun.lock' && lockfileWorkspaces && lockfileClosure) {
      return lockfileWorkspaces.some((name) => lockfileClosure.has(name));
    }
    if (
      'productionWorkflow' in target &&
      workflowName === target.productionWorkflow &&
      isVerifiedProductionTestPath(filePath)
    ) {
      return false;
    }

    const scopedOwners = getScopedVercelOwners(filePath);

    if (scopedOwners) {
      return scopedOwners.has(target.app);
    }
    if (
      globalCloudflareAffectingPaths.has(filePath) ||
      (filePath ===
        'patches/@opennextjs%2Fcloudflare@https%3A%2F%2Fregistry.npmjs.org%2F@opennextjs%2Fcloudflare%2F-%2Fcloudflare-1.20.6.tgz.patch' &&
        target.app === 'meet') ||
      (filePath === 'patches/@opennextjs%2Fcloudflare@1.20.6.patch' &&
        target.app === 'meet')
    ) {
      return true;
    }
    if (isOwnWorkflowChange(filePath, workflowName)) {
      return true;
    }
    if (
      ('additionalPaths' in target &&
        target.additionalPaths.some((prefix) => filePath.startsWith(prefix))) ||
      (target.app === 'meet' &&
        filePath.startsWith('apps/web/src/app/api/v1/workspaces/') &&
        filePath.includes('/meetings/'))
    ) {
      return true;
    }

    if (
      filePath === target.appPath ||
      filePath.startsWith(`${target.appPath}/`)
    ) {
      return true;
    }

    const changedWorkspaceName = getChangedWorkspaceName(
      filePath,
      workspaceManifests
    );

    if (changedWorkspaceName && dependencyClosure.has(changedWorkspaceName)) {
      return true;
    }

    // A path imported without a declared dependency reaches the target
    // through the importing workspace and everything that consumes it.
    return getExtraEdgeDependents(filePath, extraEdges).some((dependent) => {
      if (dependent === target.appPath) return true;
      const name = workspaceManifests.find(
        (manifest) => manifest.path === dependent
      )?.name;
      return name ? dependencyClosure.has(name) : false;
    });
  });

  if (matchedPaths.length > 0) {
    return {
      matchedPaths,
      reason: `${workflowName} is affected by ${matchedPaths.length} changed path(s)`,
      shouldRun: true,
    };
  }

  return {
    matchedPaths: [],
    reason: `${workflowName} is unaffected by the changed paths`,
    shouldRun: false,
  };
}
