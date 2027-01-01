import {
  bindings,
  defineConfig,
  defineContainer,
  exports,
  triggers,
} from 'cf/config';

const staging = process.env.PLAYGROUND_DEPLOY_ENV === 'staging';
const worker = staging
  ? 'tuturuuu-playground-execution-staging'
  : 'tuturuuu-playground-execution';
const image = process.env.PLAYGROUND_IMAGE;
const ingress = process.env.PLAYGROUND_INGRESS_HOST;
const sourceOrigin = process.env.PLAYGROUND_SOURCE_ORIGIN;
if (
  image &&
  !/^registry\.cloudflare\.com\/[a-f0-9]{32}\/tuturuuu-playground@sha256:[a-f0-9]{64}$/u.test(
    image
  )
) {
  throw new Error(
    'PLAYGROUND_IMAGE must identify a pinned Playground registry image'
  );
}
if (
  ingress &&
  !/^playground-execution(?:-staging)?\.tuturuuu\.com$/u.test(ingress)
) {
  throw new Error('Unexpected Playground ingress hostname');
}
if (
  sourceOrigin &&
  (!/^https:\/\//u.test(sourceOrigin) ||
    new URL(sourceOrigin).username ||
    new URL(sourceOrigin).password)
) {
  throw new Error('PLAYGROUND_SOURCE_ORIGIN must be an HTTPS origin');
}
if (
  ingress &&
  (!image || !sourceOrigin || ingress.includes('-staging') !== staging)
) {
  throw new Error(
    'Playground ingress requires its named environment, an image digest and a source origin'
  );
}

const images = image ? { images: { toolchain: { reference: image } } } : {};
// Durable Object containers take their instance type at start() and their
// count from the code: a fresh standard-1 guest per Run, one per admitted slot.
const slot = defineContainer({
  name: `${worker}-slot`,
  schedulingPolicy: 'durable-object',
  ssh: { enabled: false },
  observability: { enabled: false },
  ...images,
});
// One warm compile-only basic guest per room with recent checks; check
// admission caps the live rooms and therefore the cost.
const checker = defineContainer({
  name: `${worker}-checker`,
  schedulingPolicy: 'durable-object',
  ssh: { enabled: false },
  observability: { enabled: false },
  ...images,
});

// Staging only: a fixture-only guest for hosted qualification of the sandbox.
const qualifier = defineContainer({
  name: `${worker}-qualifier`,
  schedulingPolicy: 'durable-object',
  ssh: { enabled: false },
  observability: { enabled: false },
  ...images,
});

const playground = defineConfig({
  containers: staging ? [slot, checker, qualifier] : [slot, checker],
  worker: {
    name: worker,
    // Only the staging entry carries the fixture qualifier.
    entrypoint: staging ? 'src/staging-worker.ts' : 'src/worker.ts',
    compatibilityDate: '2026-11-22',
    compatibilityFlags: ['nodejs_compat'],
    // Staging is reached on workers.dev, so it needs no zone or route change;
    // every route still requires its bearer secret.
    workersDev: staging,
    previewUrls: false,
    // Keep application telemetry and diagnostics with request invocation logs off.
    observability: {
      enabled: true,
      logs: { enabled: true, invocationLogs: false },
    },
    ...(ingress ? { domains: [ingress] } : {}),
    env: {
      PLAYGROUND_COORDINATOR: bindings.durableObject({
        worker,
        exportName: 'PlaygroundCoordinator',
      }),
      PLAYGROUND_SLOT: bindings.durableObject({
        worker,
        exportName: 'PlaygroundSlot',
      }),
      PLAYGROUND_CHECKER: bindings.durableObject({
        worker,
        exportName: 'PlaygroundChecker',
      }),
      PLAYGROUND_INGRESS_SECRET: bindings.secret(),
      PLAYGROUND_OPERATOR_SECRET: bindings.secret(),
      ...(sourceOrigin
        ? { PLAYGROUND_SOURCE_ORIGIN: bindings.text(sourceOrigin) }
        : {}),
      PLAYGROUND_MAX_CONCURRENT: bindings.text(
        process.env.PLAYGROUND_MAX_CONCURRENT ?? '20'
      ),
      PLAYGROUND_MAX_CONCURRENT_PER_USER: bindings.text(
        process.env.PLAYGROUND_MAX_CONCURRENT_PER_USER ?? '1'
      ),
      PLAYGROUND_MAX_RUNS_PER_USER_10_MINUTES: bindings.text(
        process.env.PLAYGROUND_MAX_RUNS_PER_USER_10_MINUTES ?? '30'
      ),
      PLAYGROUND_MAX_STARTS_PER_UTC_DAY: bindings.text(
        process.env.PLAYGROUND_MAX_STARTS_PER_UTC_DAY ?? '5000'
      ),
      PLAYGROUND_MAX_CHECKS_PER_UTC_DAY: bindings.text(
        process.env.PLAYGROUND_MAX_CHECKS_PER_UTC_DAY ?? '20000'
      ),
      ...(staging
        ? {
            PLAYGROUND_QUALIFY: bindings.text('enabled'),
            PLAYGROUND_QUALIFIER: bindings.durableObject({
              worker,
              exportName: 'PlaygroundQualifier',
            }),
          }
        : {}),
    },
    exports: {
      PlaygroundCoordinator: exports.durableObject({ storage: 'sqlite' }),
      PlaygroundSlot: exports.durableObject({
        storage: 'sqlite',
        container: slot,
      }),
      PlaygroundChecker: exports.durableObject({
        storage: 'sqlite',
        container: checker,
      }),
      ...(staging
        ? {
            PlaygroundQualifier: exports.durableObject({
              storage: 'sqlite',
              container: qualifier,
            }),
          }
        : {}),
    },
  },
});

// The judge for Learn's programming exercises: a second Worker built from the
// same launcher and image, selected with PLAYGROUND_SERVICE=judge. It fetches
// its work from Web, so production has no public address at all.
const judgeWorker = staging
  ? 'tuturuuu-learn-judge-staging'
  : 'tuturuuu-learn-judge';
const judgeSlot = defineContainer({
  name: `${judgeWorker}-slot`,
  schedulingPolicy: 'durable-object',
  ssh: { enabled: false },
  observability: { enabled: false },
  ...images,
});
const judge = defineConfig({
  containers: [judgeSlot],
  worker: {
    name: judgeWorker,
    // Only the staging entry carries the synthetic queue.
    entrypoint: staging ? 'src/judge/staging-worker.ts' : 'src/judge/worker.ts',
    compatibilityDate: '2026-11-22',
    compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
    workersDev: staging,
    previewUrls: false,
    observability: {
      enabled: true,
      logs: { enabled: true, invocationLogs: false },
    },
    // Applies the switch below after a deploy and revives a lost alarm loop.
    triggers: [triggers.scheduled({ schedule: '* * * * *' })],
    env: {
      JUDGE_COORDINATOR: bindings.durableObject({
        worker: judgeWorker,
        exportName: 'JudgeCoordinator',
      }),
      JUDGE_SLOT: bindings.durableObject({
        worker: judgeWorker,
        exportName: 'JudgeSlot',
      }),
      // Off unless the deploy says "true". Turning it off drains the runner.
      JUDGE_ENABLED: bindings.text(
        process.env.JUDGE_ENABLED === 'true' ? 'true' : 'false'
      ),
      JUDGE_MAX_CONCURRENT: bindings.text(
        process.env.JUDGE_MAX_CONCURRENT ?? '5'
      ),
      JUDGE_MAX_STARTS_PER_UTC_DAY: bindings.text(
        process.env.JUDGE_MAX_STARTS_PER_UTC_DAY ?? '1000'
      ),
      JUDGE_MAX_STARTS_PER_UTC_MONTH: bindings.text(
        process.env.JUDGE_MAX_STARTS_PER_UTC_MONTH ?? '7200'
      ),
      JUDGE_MONTH_STARTS_ON: bindings.text(
        process.env.JUDGE_MONTH_STARTS_ON ?? '2'
      ),
      ...(staging
        ? {
            JUDGE_STAGING_SECRET: bindings.secret(),
            JUDGE_STAGING_QUEUE: bindings.durableObject({
              worker: judgeWorker,
              exportName: 'StagingQueue',
            }),
          }
        : { JUDGE_RUNNER_TOKEN: bindings.secret() }),
    },
    exports: {
      JudgeCoordinator: exports.durableObject({ storage: 'sqlite' }),
      JudgeSlot: exports.durableObject({
        storage: 'sqlite',
        container: judgeSlot,
      }),
      ...(staging
        ? { StagingQueue: exports.durableObject({ storage: 'sqlite' }) }
        : {}),
    },
  },
});

export default process.env.PLAYGROUND_SERVICE === 'judge' ? judge : playground;
