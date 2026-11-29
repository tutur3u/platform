import { bindings, defineConfig, exports } from 'cf/config';

const worker = 'tuturuuu-docs-realtime';

export default defineConfig({
  worker: {
    name: worker,
    entrypoint: 'src/worker.ts',
    compatibilityDate: '2026-06-20',
    compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
    workersDev: false,
    previewUrls: false,
    env: {
      DOCS_REALTIME_ENABLED: bindings.text('false'),
      DOCS_REALTIME_ORIGIN: bindings.text(''),
      DOCS_REALTIME_DOCUMENT_IDS: bindings.text(''),
      DOCS_REALTIME_API_URL: bindings.text(''),
      DOCS_REALTIME_TICKET_SECRET: bindings.secret(),
      DOCS_REALTIME_SERVICE_SECRET: bindings.secret(),
      DOCS_REALTIME_STOP_SECRET: bindings.secret(),
      DOCS_ROOM: bindings.durableObject({ worker, exportName: 'DocsRoom' }),
    },
    exports: { DocsRoom: exports.durableObject({ storage: 'sqlite' }) },
  },
});
