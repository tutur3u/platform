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
    limits: { cpuMs: 50, subrequests: 208 },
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
      // 600 requests per token per 10 s: ingress smoothing only. The
      // DO transactions bound admissions; denied ingress still costs DO reads.
      REQUEST_LIMITER: bindings.rateLimit({
        namespace: '4207',
        simple: { limit: 600, period: 10 },
      }),
      // The monthly operation allowance and daily byte limits apply to R2.
      // Access and the host firewall must be active before attaching the domain.
      TURBO_CACHE_MODE: bindings.text(mode),
      TURBO_CACHE_REQUIRE_SIGNATURE: bindings.text('true'),
      TURBO_CACHE_TTL_DAYS: bindings.text('7'),
      TURBO_CACHE_MAX_ARTIFACT_BYTES: bindings.text('104857600'),
      TURBO_CACHE_DAILY_CLASS_A: bindings.text('20000'),
      TURBO_CACHE_DAILY_CLASS_B: bindings.text('200000'),
      TURBO_CACHE_DAILY_WRITE_BYTES: bindings.text('2147483648'),
      TURBO_CACHE_MONTHLY_CLASS_A_FENCE: bindings.text('600000'),
      TURBO_CACHE_TOKENS: bindings.secret(),
      TURBO_CACHE_ADMIN_TOKEN_SHA256: bindings.secret(),
    },
  },
});
