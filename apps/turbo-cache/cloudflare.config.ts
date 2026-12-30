import { bindings, defineConfig, exports } from 'cf/config';

// Only the opt-in qualification build selects a different text binding.
const mode = process.env.TURBO_CACHE_BUILD_MODE ?? 'off';
if (mode !== 'off' && mode !== 'read-write') {
  throw new Error('Invalid TURBO_CACHE_BUILD_MODE');
}

export default defineConfig({
  accountId: 'e8912e2867beecc673d171907bf09649',
  worker: {
    name: 'tuturuuu-turbo-cache',
    compatibilityDate: '2026-09-28',
    entrypoint: 'src/worker.ts',
    workersDev: false,
    domains: ['cache.tuturuuu.com'],
    limits: { cpuMs: 50, subrequests: 8 },
    observability: { enabled: true, headSamplingRate: 0.01 },
    exports: {
      TurboCacheBudget: exports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      ARTIFACTS: bindings.r2({ name: 'tuturuuu-turbo-cache' }),
      BUDGET: bindings.durableObject({
        worker: 'tuturuuu-turbo-cache',
        exportName: 'TurboCacheBudget',
      }),
      // Ten verified requests per workflow run in ten seconds. The Durable
      // Object bounds admissions. Refused callers never reach it.
      REQUEST_LIMITER: bindings.rateLimit({
        namespace: '4207',
        simple: { limit: 10, period: 10 },
      }),
      // Access must protect cache.tuturuuu.com before it is attached.
      TURBO_CACHE_MODE: bindings.text(mode),
      TURBO_CACHE_TTL_DAYS: bindings.text('2'),
      TURBO_CACHE_MAX_ARTIFACT_BYTES: bindings.text('104857600'),
      TURBO_CACHE_DAILY_CLASS_A: bindings.text('200'),
      TURBO_CACHE_DAILY_CLASS_B: bindings.text('2000'),
      TURBO_CACHE_DAILY_WRITE_BYTES: bindings.text('2147483648'),
      TURBO_CACHE_MONTHLY_CLASS_A_FENCE: bindings.text('6000'),
      TURBO_CACHE_WARN_CENTS: bindings.text('1000'),
      TURBO_CACHE_STOP_CENTS: bindings.text('1500'),
      TURBO_CACHE_ADMIN_TOKEN_SHA256: bindings.secret(),
      // TURBO_CACHE_MACHINES is an optional secret and is not declared here:
      // every declared secret must exist before a deployment succeeds. Without
      // it no machine reads. A deployment keeps a value that is already set.
    },
  },
});
