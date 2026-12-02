import { bindings, defineConfig, exports } from 'cf/config';

const worker = 'tuturuuu-web-live-local-qa';

export default defineConfig({
  worker: {
    name: worker,
    compatibilityDate: '2026-10-19',
    entrypoint: 'worker.ts',
    workersDev: false,
    previewUrls: false,
    env: {
      WEB_LIVE_QA_RELAY_KEY: bindings.secret(),
      STARTS: bindings.durableObject({
        worker,
        exportName: 'DashboardLiveQaStart',
      }),
    },
    exports: {
      DashboardLiveQaStart: exports.durableObject({ storage: 'sqlite' }),
    },
  },
});
