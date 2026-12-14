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
      // A workflow_run on main reports for this rule only, not a dispatch.
      workflowRun?: boolean;
    };

export type ProjectEntry = {
  id: string;
  provider: Provider;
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

// Native production upload through the shared wave-1 publisher: from the
// production planner for the apps it selects, and from a manual dispatch of
// the publisher itself, its recovery path.
// Finance and Drive are not planner-selected, so they report only from the
// manual dispatch.
const WAVE1_DISPATCH: WorkflowRule = {
  reusable: 'wave1-native-production.yaml',
  caller: 'wave1-native-production.yaml',
};
const wave1MainDispatch = (app: string): WorkflowRule => ({
  ...WAVE1_DISPATCH,
  deploymentEnvironment: `wave1-${app}-production`,
  allowMainDispatch: true,
});
const WAVE1_PRODUCTION: WorkflowRule[] = [
  {
    reusable: 'wave1-native-production.yaml',
    caller: 'vercel-production.yaml',
  },
  WAVE1_DISPATCH,
];

// Native staging through the shared wave-1 publisher, called on main from the
// app's own `<app>-cloudflare.yaml`, and native production as above.
const wave1 = (app: string) =>
  vercel(app, {
    staging: [
      {
        reusable: 'wave1-native-publish.yaml',
        caller: `${app}-cloudflare.yaml`,
      },
    ],
    production: [...WAVE1_PRODUCTION, wave1MainDispatch(app)],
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
    ['chat', 'cms', 'forms', 'pay', 'inventory'].includes(project)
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

const controlWorker = (id: string): ProjectEntry => {
  const workflow = `${id}-cloudflare.yaml`;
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
          deploymentEnvironment: `${id}-production`,
          allowMainDispatch: true,
        },
      ],
    },
  };
};

// Staging is listed only where a workflow publishes it and the token's `sha`
// is the published commit. `wave1-web-staging.yaml` publishes a dispatched
// `source_sha` that may differ from the token's commit, so `platform` staging
// is not reportable until that workflow can state its source commit.
// Mobile store publishes, one project per store: the jobs run in parallel in
// one run, so a shared project would serialize them on one lane.
const store = (
  id: string,
  workflow = 'mobile-deploy-stores.yaml'
): ProjectEntry => ({
  id,
  provider: 'store',
  workflows: {
    production: [workflow],
    staging: [],
    preview: [],
  },
});

export const PROJECTS: readonly ProjectEntry[] = [
  vercel('ai'),
  wave1('apps'),
  wave1('calendar'),
  cutover('chat', [satelliteRule('chat')]),
  cutover('cms', [satelliteRule('cms')]),
  vercel('contacts'),
  cutover('drive', [WAVE1_DISPATCH, wave1MainDispatch('drive')]),
  vercel('finance', {
    production: [WAVE1_DISPATCH, wave1MainDispatch('finance')],
  }),
  cutover('forms', [satelliteRule('forms')]),
  vercel('git'),
  vercel('infrastructure'),
  cutover('inventory', [satelliteRule('inventory')]),
  vercel('learn', { production: SERVING_PRODUCTION }),
  wave1('mail'),
  vercel('meet', { production: ['meet-cloudflare.yaml'] }),
  vercel('mind'),
  vercel('nova', { production: SERVING_PRODUCTION }),
  cutover('pay', [satelliteRule('pay')]),
  vercel('platform'),
  vercel('rewise'),
  vercel('shortener'),
  vercel('storefront'),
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
  cutover('track'),
  cutover('roadmap', SERVING_PRODUCTION),
  cutover('lms', SERVING_PRODUCTION),
  worker('mastermind', 'mastermind-cloudflare.yaml'),
  worker('colab', 'colab-cloudflare.yaml'),
  controlWorker('coordination'),
  controlWorker('cron-control'),
  controlWorker('devbox-control'),
  worker('lettin', 'lettin-cloudflare.yaml'),
  // meet-cloudflare.yaml publishes from the production branch and from a main
  // dispatch in either protected Meet environment.
  {
    ...worker('meet-worker', 'meet-cloudflare.yaml'),
    workflows: {
      production: [
        'meet-cloudflare.yaml',
        ...['meet-cloudflare-production', 'meet-production'].map(
          (deploymentEnvironment): WorkflowRule => ({
            reusable: 'meet-cloudflare.yaml',
            caller: 'meet-cloudflare.yaml',
            deploymentEnvironment,
            allowMainDispatch: true,
          })
        ),
      ],
      staging: [],
      preview: [],
    },
  },
  worker('meet-realtime', {
    reusable: 'meet-cloudflare.yaml',
    caller: 'meet-realtime-cloudflare.yaml',
    deploymentEnvironment: 'meet-cloudflare-production',
    allowMainDispatch: true,
  }),
  worker('parley', 'parley-cloudflare.yaml'),
  // Vinext Web families published together by one hosted publisher from a main
  // dispatch or from the workflow_run after the sealed production build, in
  // its protected publish environment.
  {
    id: 'web-vinext',
    provider: 'cloudflare',
    workflows: {
      production: [
        {
          reusable: 'web-vinext-families-publish.yaml',
          caller: 'web-vinext-families-publish.yaml',
          deploymentEnvironment: 'web-vinext-production-publish',
          allowMainDispatch: true,
        },
        {
          reusable: 'web-vinext-families-publish.yaml',
          caller: 'web-vinext-families-publish.yaml',
          deploymentEnvironment: 'web-vinext-production-publish',
          workflowRun: true,
        },
      ],
      staging: [],
      preview: [],
    },
  },
  cutover('worlds', [
    {
      reusable: 'worlds-cloudflare.yaml',
      caller: 'worlds-cloudflare.yaml',
    },
    {
      reusable: 'worlds-cloudflare.yaml',
      caller: 'vercel-production.yaml',
    },
  ]),
  // The tuturuuu.com gateway Worker, published by the Web OpenNext workflow.
  worker('gateway', 'web-opennext.yaml'),
  ...WEB_FAMILIES.map((family) => worker(`web-${family}`, 'web-opennext.yaml')),
  // Production schema migrations: supabase-production.yaml's dispatch on the
  // production branch, its workflow_run on main after a verified planner or
  // staging migration, and the one-shot migration-only dispatch from main,
  // each bound to the protected migration environment.
  {
    id: 'database',
    provider: 'supabase',
    workflows: {
      production: [
        'supabase-production.yaml',
        {
          reusable: 'supabase-production.yaml',
          caller: 'supabase-production.yaml',
          deploymentEnvironment: 'supabase-production-migrations',
          workflowRun: true,
        },
        {
          reusable: 'supabase-production-migration-only.yaml',
          caller: 'supabase-production-migration-only.yaml',
          deploymentEnvironment: 'supabase-production-migrations',
          allowMainDispatch: true,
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
  // The desktop beta release, published from the production branch.
  store('desktop-beta', 'desktop-beta.yaml'),
  // The Discord bot's Modal app: deployed after Discord Python CI succeeds on
  // main, or by a main dispatch, from its protected environment.
  {
    id: 'discord',
    provider: 'modal',
    workflows: {
      production: [
        {
          reusable: 'discord-modal-deploy.yml',
          caller: 'discord-modal-deploy.yml',
          deploymentEnvironment: 'discord-production',
          allowMainDispatch: true,
        },
        {
          reusable: 'discord-modal-deploy.yml',
          caller: 'discord-modal-deploy.yml',
          deploymentEnvironment: 'discord-production',
          workflowRun: true,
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
