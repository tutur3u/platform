import { bindings, defineConfig, triggers } from 'cf/config';
import publicWikiRatePolicy from './src/public-wiki-rate-config.json' with { type: 'json' };

export default defineConfig({
  accountId: 'e8912e2867beecc673d171907bf09649',
  worker: {
    name: 'tuturuuu-gateway',
    entrypoint: 'src/worker.ts',
    compatibilityDate: '2026-09-28',
    compatibilityFlags: ['global_fetch_strictly_public'],
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
      headSamplingRate: 0.01,
      redactQueryString: true,
      logs: { enabled: true, headSamplingRate: 0.01, invocationLogs: false },
      traces: { enabled: false },
    },
    limits: { cpuMs: 50 },
    triggers: [
      triggers.fetch({ pattern: 'tuturuuu.com/*', zone: 'tuturuuu.com' }),
    ],
    env: {
      PUBLIC_WIKI_RATE_LIMIT: bindings.rateLimit({
        namespace: publicWikiRatePolicy.namespace_id,
        simple: {
          limit: publicWikiRatePolicy.simple.limit,
          period: publicWikiRatePolicy.simple.period as 10 | 60,
        },
      }),
      GATEWAY_MODE: bindings.text('active'),
      PUBLIC_HOST: bindings.text('tuturuuu.com'),
      GATEWAY_MARKETING_GROUPS: bindings.text(
        'legal,company,products,solutions,blog,home'
      ),
      GATEWAY_MARKETING_LEGACY_ROBOTS: bindings.text('1'),
      GATEWAY_RESPECT_ORIGIN_CACHE_CONTROL: bindings.text('false'),
      GATEWAY_MOUNTED_PATHS: bindings.text(''),
    },
  },
});
