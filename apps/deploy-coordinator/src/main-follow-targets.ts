import type { PriorityRank, PriorityTier } from './main-follow-types';

export type MainFollowTarget = {
  readonly app: string;
  readonly priority: PriorityTier;
  readonly priorityRank: PriorityRank;
  readonly appDir: string;
  readonly extraAppDirs?: readonly string[];
  readonly coordinatorProject: string;
  readonly workflow: string;
  readonly autoDispatch: boolean;
  readonly holdReason?: string;
  readonly buildInputs: (sha: string) => Record<string, string | boolean>;
};

// Canonical release tag format: refs/tags/release/<scope>/<sha12>.
export const RELEASE_TAG_PATTERN =
  /^refs\/tags\/release\/([a-z0-9][a-z0-9-]{0,63})\/([a-f0-9]{12})$/u;

const SHA = /^[a-f0-9]{40}$/u;

const RANK: Record<PriorityTier, PriorityRank> = { P0: 0, P1: 1, P2: 2 };

const servingTarget = (
  app: string,
  priority: PriorityTier
): MainFollowTarget => ({
  app,
  priority,
  priorityRank: RANK[priority],
  appDir: `apps/${app}`,
  coordinatorProject: app,
  workflow: 'serving-workers-production.yaml',
  autoDispatch: true,
  buildInputs: (sha) => ({
    release: true,
    source_sha: sha,
    app,
    rehearse: false,
    supersede: '',
  }),
});

const wave1Target = (
  app: string,
  priority: PriorityTier
): MainFollowTarget => ({
  app,
  priority,
  priorityRank: RANK[priority],
  appDir: `apps/${app}`,
  coordinatorProject: app,
  workflow: 'wave1-native-production.yaml',
  autoDispatch: true,
  buildInputs: (sha) => ({
    release: true,
    source_sha: sha,
    app,
  }),
});

const satelliteTarget = (app: string): MainFollowTarget => ({
  app,
  priority: 'P1',
  priorityRank: 1,
  appDir: `apps/${app}`,
  coordinatorProject: app,
  workflow: 'satellite-workers-production.yaml',
  autoDispatch: true,
  buildInputs: (sha) => ({
    release: true,
    source_sha: sha,
    app,
  }),
});

// Control Workers publish from a release dispatch of their own workflow,
// which admits the exact source through control-worker-release.mjs.
const controlTarget = (app: string): MainFollowTarget => ({
  app,
  priority: 'P2',
  priorityRank: 2,
  appDir: `apps/${app}`,
  coordinatorProject: app,
  workflow: `${app}-cloudflare.yaml`,
  autoDispatch: true,
  buildInputs: (sha) => ({
    release: true,
    source_sha: sha,
  }),
});

// Single canonical priority data table:
// P0: roadmap, web, and auth-critical (apps launcher/SSO hub)
// P1: satellites (serving, wave-1, tasks, satellite-workers)
// P2: the rest (mastermind, control Workers, deploy-coordinator)
export const MAIN_FOLLOW_TARGETS: readonly MainFollowTarget[] = [
  // P0
  servingTarget('roadmap', 'P0'),
  wave1Target('apps', 'P0'),
  {
    app: 'web',
    priority: 'P0',
    priorityRank: 0,
    appDir: 'apps/web',
    extraAppDirs: ['apps/gateway'],
    coordinatorProject: 'gateway',
    workflow: 'web-opennext.yaml',
    autoDispatch: false,
    holdReason:
      'held until web-opennext.yaml has S1 tag dispatch and live-SHA downgrade guard',
    buildInputs: (sha) => ({
      release: true,
      source_sha: sha,
      family: '',
      gateway: true,
    }),
  },

  // P1 — Serving Workers
  servingTarget('admin', 'P1'),
  servingTarget('contacts', 'P1'),
  servingTarget('track', 'P1'),
  servingTarget('learn', 'P1'),
  servingTarget('teach', 'P1'),
  servingTarget('nova', 'P1'),
  servingTarget('tools', 'P1'),
  servingTarget('lms', 'P1'),
  servingTarget('ai', 'P1'),
  servingTarget('git', 'P1'),
  servingTarget('wiki', 'P1'),

  // P1 — Wave-1 Native
  wave1Target('calendar', 'P1'),
  wave1Target('mail', 'P1'),
  wave1Target('finance', 'P1'),
  wave1Target('drive', 'P1'),

  // P1 — Tasks
  {
    app: 'tasks',
    priority: 'P1',
    priorityRank: 1,
    appDir: 'apps/tasks',
    coordinatorProject: 'tasks',
    workflow: 'tasks-cloudflare.yaml',
    autoDispatch: true,
    buildInputs: (sha) => ({
      release: true,
      source_sha: sha,
    }),
  },

  // P1 — Satellite Workers
  satelliteTarget('chat'),
  satelliteTarget('cms'),
  satelliteTarget('docs-app'),
  satelliteTarget('external'),
  satelliteTarget('forms'),
  satelliteTarget('inventory'),
  satelliteTarget('marketing'),
  satelliteTarget('pay'),
  satelliteTarget('rewise'),
  satelliteTarget('sheets'),
  satelliteTarget('shortener'),
  satelliteTarget('slides'),
  satelliteTarget('storefront'),
  satelliteTarget('workspace'),

  // P2 — The rest
  {
    app: 'mastermind',
    priority: 'P2',
    priorityRank: 2,
    appDir: 'apps/mastermind',
    coordinatorProject: 'mastermind',
    workflow: 'mastermind-cloudflare.yaml',
    autoDispatch: true,
    buildInputs: (sha) => ({
      release: true,
      source_sha: sha,
    }),
  },
  controlTarget('coordination'),
  controlTarget('cron-control'),
  controlTarget('devbox-control'),
  {
    app: 'deploy-coordinator',
    priority: 'P2',
    priorityRank: 2,
    appDir: 'apps/deploy-coordinator',
    coordinatorProject: 'deploy-coordinator',
    workflow: 'deploy-coordinator-cloudflare.yaml',
    autoDispatch: false,
    holdReason:
      'self-publication requires explicit previous_deployment_id and previous_version_id',
    buildInputs: (sha) => ({
      release: true,
      source_sha: sha,
    }),
  },
];

const byApp = new Map(MAIN_FOLLOW_TARGETS.map((entry) => [entry.app, entry]));

export const ALLOWED_DISPATCH_WORKFLOWS: ReadonlySet<string> = new Set(
  MAIN_FOLLOW_TARGETS.filter((entry) => entry.autoDispatch).map(
    (entry) => entry.workflow
  )
);

export const ALLOWED_TAG_SCOPES: ReadonlySet<string> = new Set(
  MAIN_FOLLOW_TARGETS.filter((entry) => entry.autoDispatch).map(
    (entry) => entry.app
  )
);

export function findMainFollowTarget(
  app: string
): MainFollowTarget | undefined {
  return byApp.get(app);
}

export function autoDispatchTargets(): readonly MainFollowTarget[] {
  return MAIN_FOLLOW_TARGETS.filter((entry) => entry.autoDispatch);
}

export function releaseTagName(app: string, sha: string): string {
  if (!byApp.has(app) || !SHA.test(sha))
    throw new Error('Invalid release tag target or SHA');
  return `release/${app}/${sha.slice(0, 12)}`;
}

export function releaseTagRef(app: string, sha: string): string {
  return `refs/tags/${releaseTagName(app, sha)}`;
}

export function isAllowedDispatchRef(ref: string): boolean {
  if (ref === 'refs/heads/main') return true;
  const match = RELEASE_TAG_PATTERN.exec(ref);
  if (!match) return false;
  const scope = match[1]!;
  return ALLOWED_TAG_SCOPES.has(scope);
}
