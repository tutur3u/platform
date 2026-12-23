// A plain object, because apps/desktop is no workspace and cannot load
// `cf/config`. Its defineConfig returns the object unchanged.
export default {
  accountId: 'e8912e2867beecc673d171907bf09649',
  worker: {
    name: 'tuturuuu-desktop-return',
    compatibilityDate: '2026-09-28',
    entrypoint: 'worker.mjs',
    // Only the one address below; no public test address.
    workersDev: false,
    previewUrls: false,
    domains: ['desktop.tuturuuu.com'],
    // Stays off: a log line would hold the address, and with it a sign-in code.
    observability: { enabled: false },
  },
};
