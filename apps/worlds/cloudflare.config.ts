import { bindings, defineConfig, exports } from 'cf/config';

export default defineConfig({
  accountId: 'e8912e2867beecc673d171907bf09649',
  worker: {
    name: 'tuturuuu-worlds',
    entrypoint: 'src/worker.ts',
    compatibilityDate: '2026-11-27',
    compatibilityFlags: ['nodejs_compat'],
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
      headSamplingRate: 0.05,
      logs: { enabled: true, headSamplingRate: 0.05, invocationLogs: false },
    },
    env: {
      WORLDS_VIEWER_ORIGIN: bindings.text('https://tuturuuu.com'),
      WORLDS_CONSOLIDATION_ENABLED: bindings.text('false'),
      WORLDS_LABS_CRON_ENABLED: bindings.text('false'),
      TUTURUUU_APP_COORDINATION_SECRET: bindings.secret(),
      WORLDS_ROOM_ADMISSION_SECRET: bindings.secret(),
      WORLDS_LABS_ADMISSION_SECRET: bindings.secret(),
      WORLDS_LABS_STOP_SECRET: bindings.secret(),
      WORLDS_ROOMS: bindings.durableObject({
        worker: 'tuturuuu-worlds',
        exportName: 'WorldRoom',
      }),
      WORLDS_LABS_ROOMS: bindings.durableObject({
        worker: 'tuturuuu-worlds',
        exportName: 'LabsRoom',
      }),
    },
    exports: {
      WorldRoom: exports.durableObject({ storage: 'sqlite' }),
      LabsRoom: exports.durableObject({ storage: 'sqlite' }),
    },
  },
});
