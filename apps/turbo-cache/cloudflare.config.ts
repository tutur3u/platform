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
    domains: ['turbo-cache.tuturuuu.com'],
    limits: { cpuMs: 1000, subrequests: 208 },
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
      // Owner cap: at most US$25 per month for this cache (WhatsApp
      // wa:3A1218F3F081CF7B1601 and wa:3AC784956ED8D90DD3DE, 16 Dec 2026).
      // At R2 list prices with no free tier these stops bound artifact
      // operations to about US$5.20 per month: 600,000 A ($2.70),
      // 31 x 200,000 B ($2.23) and at most 2 GiB written per day under the
      // 7-day lifecycle ($0.24 storage).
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
