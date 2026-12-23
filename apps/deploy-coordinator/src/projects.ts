// The catalog bounds which Durable Objects can exist: every addressable object
// is one catalog project environment. Adding a project is a reviewed change.

export const ENVIRONMENTS = ['preview', 'staging', 'production'] as const;
export type EnvironmentName = (typeof ENVIRONMENTS)[number];

export type Provider = 'cloudflare' | 'modal' | 'store' | 'supabase' | 'vercel';

// A workflow allowed to report for an environment. A job inside a reusable
// workflow reports that reusable file as its `job_workflow_ref` and the
// workflow the run started from as its `workflow_ref`; a shared reusable
// publisher is therefore bound to a project through its calling workflow.
export type WorkflowRule =
  | string
  | {
      reusable: string;
      caller: string;
      deploymentEnvironment?: string;
      allowMainDispatch?: boolean;
    };

export type ProjectEntry = {
  id: string;
  provider: Provider;
  mainDispatchOnly?: boolean;
  mainWorkflowRun?: boolean;
  externalRepository?: { name: string; id: string };
  // Workflows whose jobs publish each environment. An empty list means CI
  // cannot report for that environment.
  workflows: Readonly<Record<EnvironmentName, readonly WorkflowRule[]>>;
};

// Apps registered as Vercel projects. No Vercel workflow reports: production
// lists only the Cloudflare publishers named in `extra`, and no workflow
// reports previews because Cloudflare Worker previews run on pull request
// events, which the coordinator rejects.
const vercel = (
  app: string,
  extra: { staging?: WorkflowRule[]; production?: WorkflowRule[] } = {}
): ProjectEntry => ({
  id: app,
  provider: 'vercel',
  workflows: {
    production: extra.production ?? [],
    staging: extra.staging ?? [],
    preview: [],
  },
});

// Native production upload through the shared wave-1 publisher, from an
// exact main or release-tag release dispatch of the publisher itself in the
// app's wave1-<app>-production environment.
const wave1MainDispatch = (app: string): WorkflowRule => ({
  reusable: 'wave1-native-production.yaml',
  caller: 'wave1-native-production.yaml',
  deploymentEnvironment: `wave1-${app}-production`,
  allowMainDispatch: true,
});

// Native staging through the shared wave-1 publisher, called on main from the
// app's own `<app>-cloudflare.yaml`, and native production as above.
// Staging reports come from main pushes, so these projects cannot be
// mainDispatchOnly; production lists only the main or release-tag release
// dispatch.
const wave1 = (app: string) =>
  vercel(app, {
    staging: [
      {
        reusable: 'wave1-native-publish.yaml',
        caller: `${app}-cloudflare.yaml`,
      },
    ],
    production: [wave1MainDispatch(app)],
  });

// Serving Workers republished from their sealed production build by the
// shared publisher, called only by serving-workers-production.yaml.
const SERVING_RULE: WorkflowRule = {
  reusable: 'serving-worker-publish.yaml',
  caller: 'serving-workers-production.yaml',
};
const SERVING_PRODUCTION: WorkflowRule[] = [
  SERVING_RULE,
  {
    ...SERVING_RULE,
    deploymentEnvironment: 'cloudflare-release-production',
    allowMainDispatch: true,
  },
];

export function isSatelliteProduction(
  project: string,
  environment: EnvironmentName
) {
  return (
    environment === 'production' &&
    [
      'chat',
      'cms',
      'cms-renderer',
      'docs-app',
      'external',
      'forms',
      'inventory',
      'marketing',
      'pay',
      'rewise',
      'sheets',
      'shortener',
      'slides',
      'storefront',
      'workspace',
    ].includes(project)
  );
}

const satelliteRule = (app: string): WorkflowRule => ({
  reusable: 'satellite-workers-production.yaml',
  caller: 'satellite-workers-production.yaml',
  deploymentEnvironment: `satellite-${app}-production`,
  allowMainDispatch: true,
});

// Apps whose production moved from Vercel to a native Cloudflare release
// (apps/docs/build/devops/native-start-migration.mdx). Only the releases
// passed here report; the others publish by hand and list no workflow.
const cutover = (
  app: string,
  production: WorkflowRule[] = []
): ProjectEntry => ({
  id: app,
  provider: 'cloudflare',
  workflows: { production, staging: [], preview: [] },
});

// apps/web route families published as their own Workers by the Web OpenNext
// workflow, one project each so its parallel matrix never shares a lane.
// Mirrors apps/web/cloudflare/opennext/families.json (pinned by the test).
export const WEB_FAMILIES = [
  'public-docs',
  'api-identity',
  'dashboard-core',
  'finance-billing',
  'api-workspace',
  'api-platform',
  'api-auth',
  'ai-api',
  'ai-chat',
  'public-auth',
] as const;

// Cloudflare Workers publish production from their own workflow at the
// production ref. Their previews run on pull request events, which the
// coordinator rejects, and they have no staging publish.
const worker = (id: string, workflow: WorkflowRule): ProjectEntry => ({
  id,
  provider: 'cloudflare',
  workflows: { production: [workflow], staging: [], preview: [] },
});

// A production publisher whose GitHub environment allows only main also
// reports from a main dispatch of the same workflow in that environment.
const mainDispatchWorker = (
  id: string,
  workflow: string,
  deploymentEnvironment: string
): ProjectEntry => {
  const project = worker(id, workflow);
  return {
    ...project,
    workflows: {
      ...project.workflows,
      production: [
        workflow,
        {
          reusable: workflow,
          caller: workflow,
          deploymentEnvironment,
          allowMainDispatch: true,
        },
      ],
    },
  };
};

// Control Workers publish only from an exact main or release-tag release
// dispatch of their own workflow, in their own production environment.
const controlWorker = (id: string): ProjectEntry => ({
  id,
  provider: 'cloudflare',
  mainDispatchOnly: true,
  workflows: {
    production: [
      {
        reusable: `${id}-cloudflare.yaml`,
        caller: `${id}-cloudflare.yaml`,
        deploymentEnvironment: `${id}-production`,
        allowMainDispatch: true,
      },
    ],
    staging: [],
    preview: [],
  },
});

// Staging is listed only where a workflow publishes it and the token's `sha`
// is the published commit. `wave1-web-staging.yaml` publishes a dispatched
// `source_sha` that may differ from the token's commit, so `platform` staging
// is not reportable until that workflow can state its source commit.
// Mobile store publishes, one project per store: the jobs run in parallel in
// one run, so a shared project would serialize them on one lane.
// Store releases publish only from a workflow_dispatch on main, inside the
// mobile-store-beta environment.
const store = (id: string): ProjectEntry => ({
  id,
  provider: 'store',
  mainDispatchOnly: true,
  workflows: {
    production: [
      {
        reusable: 'mobile-deploy-stores.yaml',
        caller: 'mobile-deploy-stores.yaml',
        deploymentEnvironment: 'mobile-store-beta',
        allowMainDispatch: true,
      },
    ],
    staging: [],
    preview: [],
  },
});

export const PROJECTS: readonly ProjectEntry[] = [
  cutover('ai', SERVING_PRODUCTION),
  wave1('apps'),
  wave1('calendar'),
  cutover('chat', [satelliteRule('chat')]),
  cutover('cms', [satelliteRule('cms')]),
  cutover('cms-renderer', [satelliteRule('cms-renderer')]),
  cutover('contacts', SERVING_PRODUCTION),
  cutover('docs-app', [satelliteRule('docs-app')]),
  cutover('external', [satelliteRule('external')]),
  {
    ...cutover('drive', [wave1MainDispatch('drive')]),
    mainDispatchOnly: true,
  },
  {
    ...vercel('finance', { production: [wave1MainDispatch('finance')] }),
    mainDispatchOnly: true,
  },
  cutover('forms', [satelliteRule('forms')]),
  cutover('git', SERVING_PRODUCTION),
  cutover('admin', SERVING_PRODUCTION),
  cutover('inventory', [satelliteRule('inventory')]),
  vercel('learn', { production: SERVING_PRODUCTION }),
  wave1('mail'),
  cutover('marketing', [satelliteRule('marketing')]),
  vercel('meet', { production: ['meet-cloudflare.yaml'] }),
  vercel('mind'),
  vercel('nova', { production: SERVING_PRODUCTION }),
  cutover('pay', [satelliteRule('pay')]),
  vercel('platform'),
  cutover('rewise', [satelliteRule('rewise')]),
  cutover('sheets', [satelliteRule('sheets')]),
  cutover('shortener', [satelliteRule('shortener')]),
  cutover('slides', [satelliteRule('slides')]),
  cutover('storefront', [satelliteRule('storefront')]),
  vercel('tasks', {
    production: [
      'tasks-cloudflare.yaml',
      {
        reusable: 'tasks-cloudflare.yaml',
        caller: 'tasks-cloudflare.yaml',
        deploymentEnvironment: 'tasks-production',
        allowMainDispatch: true,
      },
    ],
  }),
  cutover('teach', SERVING_PRODUCTION),
  cutover('tools', SERVING_PRODUCTION),
  cutover('track', SERVING_PRODUCTION),
  cutover('roadmap', SERVING_PRODUCTION),
  cutover('lms', SERVING_PRODUCTION),
  cutover('wiki', SERVING_PRODUCTION),
  cutover('research', SERVING_PRODUCTION),
  cutover('workspace', [satelliteRule('workspace')]),
  mainDispatchWorker(
    'mastermind',
    'mastermind-cloudflare.yaml',
    'mastermind-production'
  ),
  mainDispatchWorker('colab', 'colab-cloudflare.yaml', 'colab-production'),
  controlWorker('coordination'),
  controlWorker('cron-control'),
  controlWorker('devbox-control'),
  // lettin-cloudflare.yaml qualifies Start artifacts and publishes nothing,
  // so the coordinator admits no Lettin release until a publisher lands.
  cutover('lettin'),
  worker('meet-worker', 'meet-cloudflare.yaml'),
  worker('meet-realtime', {
    reusable: 'meet-cloudflare.yaml',
    caller: 'meet-realtime-cloudflare.yaml',
    deploymentEnvironment: 'meet-cloudflare-production',
    allowMainDispatch: true,
  }),
  // parley-cloudflare.yaml qualifies Start artifacts and publishes nothing,
  // so the coordinator admits no Parley release until a publisher lands.
  cutover('parley'),
  // Worlds publishes only from an exact-main release dispatch of
  // worlds-cloudflare.yaml in the worlds-production environment.
  {
    id: 'worlds',
    provider: 'cloudflare',
    mainDispatchOnly: true,
    workflows: {
      production: [
        {
          reusable: 'worlds-cloudflare.yaml',
          caller: 'worlds-cloudflare.yaml',
          deploymentEnvironment: 'worlds-production',
          allowMainDispatch: true,
        },
      ],
      staging: [],
      preview: [],
    },
  },
  // The tuturuuu.com gateway Worker, published by the Web OpenNext workflow.
  mainDispatchWorker('gateway', 'web-opennext.yaml', 'colab-production'),
  ...WEB_FAMILIES.map((family) =>
    mainDispatchWorker(`web-${family}`, 'web-opennext.yaml', 'colab-production')
  ),
  {
    id: 'discord-modal',
    provider: 'modal',
    mainWorkflowRun: true,
    workflows: {
      production: [
        {
          reusable: 'discord-modal-deploy.yml',
          caller: 'discord-modal-deploy.yml',
          deploymentEnvironment: 'discord-production',
          allowMainDispatch: true,
        },
      ],
      staging: [],
      preview: [],
    },
  },
  {
    id: 'database',
    provider: 'supabase',
    // Production migrations follow main: the staging-verified main tip, from
    // the Supabase Staging Migration workflow_run, in the reviewed environment.
    // Manual dispatches never write.
    mainWorkflowRun: true,
    workflows: {
      production: [
        {
          reusable: 'supabase-production.yaml',
          caller: 'supabase-production.yaml',
          deploymentEnvironment: 'supabase-production-migrations',
        },
      ],
      staging: [],
      preview: [],
    },
  },
  {
    id: 'upskii',
    provider: 'cloudflare',
    externalRepository: { name: 'upskii/platform', id: '1231045458' },
    workflows: {
      production: ['cloudflare-deploy.yml'],
      staging: [],
      preview: [],
    },
  },
  store('mobile-android'),
  store('mobile-ios'),
  store('mobile-macos'),
  {
    id: 'desktop-beta',
    provider: 'store',
    mainDispatchOnly: true,
    workflows: {
      production: [
        {
          reusable: 'desktop-beta.yaml',
          caller: 'desktop-beta.yaml',
          deploymentEnvironment: 'desktop-beta',
          allowMainDispatch: true,
        },
      ],
      staging: [],
      preview: [],
    },
  },
];

// The only workflow whose OIDC token may register a main push with the
// coordinator's CI registry (src/ci-http.ts); not a catalog project, so it
// addresses no deployment environment.
export const CI_REGISTRATION_WORKFLOW = 'ci-register.yaml';

const byId = new Map(PROJECTS.map((project) => [project.id, project]));

export function findProject(id: string): ProjectEntry | undefined {
  return byId.get(id);
}

export function isEnvironment(value: string): value is EnvironmentName {
  return (ENVIRONMENTS as readonly string[]).includes(value);
}

// Protected ref every token for the environment must carry. Previews are
// dispatched from main with a preview_ref input.
export function requiredRef(environment: EnvironmentName) {
  return environment === 'production'
    ? 'refs/heads/production'
    : 'refs/heads/main';
}

export const workflowFiles = (rule: WorkflowRule) =>
  typeof rule === 'string' ? [rule] : [rule.reusable, rule.caller];

export function allowedWorkflows(
  project: ProjectEntry,
  environment: EnvironmentName
) {
  return project.workflows[environment];
}

export function objectName(project: string, environment: EnvironmentName) {
  return `${project}:${environment}`;
}
