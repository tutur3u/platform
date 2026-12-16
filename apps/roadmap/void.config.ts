import { defineConfig } from 'void/config';

export default defineConfig({
  target: 'cloudflare',
  inference: {
    bindings: { db: false, kv: false, storage: false, ai: false, email: false },
    scanDirs: [],
    build: 'vp build && node scripts/package-assets.mjs',
  },
  cloudflare: {
    name: 'tuturuuu-roadmap',
    main: './src/worker.ts',
    // At or below the locked dev workerd's date (vp dev refuses a later one;
    // scripts/dev-runtime.test.mjs). No runtime flag defaults on between
    // 2026-10-12 and 2026-11-17.
    compatibility_date: '2026-10-12',
    // global_fetch_strictly_public sends same-zone subrequests through
    // Cloudflare's public front door so hourly stack probes reach Worker routes
    // rather than falling through to the zone origin.
    compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
    // Workers Routes match the full URL. A terminal wildcard also covers
    // queries on the bare mount, such as /roadmap?utm_source=newsletter.
    routes: [{ pattern: 'tuturuuu.com/roadmap*', zone_name: 'tuturuuu.com' }],
    workers_dev: false,
    preview_urls: false,
    // The staff Day plan page reads the Tasks Worker directly, not through
    // zone routing, with the viewer's own session; Tasks decides access.
    // Without the binding or the URL the page shows Tasks as unreachable
    // (src/day-plan-read.ts).
    services: [{ binding: 'ROADMAP_TASKS', service: 'tuturuuu-tasks' }],
    vars: {
      ROADMAP_REFRESH_ENABLED: 'true',
      ROADMAP_DAY_PLAN_URL:
        'https://tuturuuu.com/tasks/api/v1/roadmap/day-plan',
    },
    triggers: { crons: ['17 * * * *'] },
    // Workers Logs for the refresh events and uncaught errors. Invocation
    // logs are off because they carry request URLs and headers. Traces keep
    // their default, off: scripts/ci/void-cf-config-guard.mjs rejects the key.
    // This is a script setting, which a version upload does not apply.
    observability: {
      enabled: true,
      head_sampling_rate: 1,
      logs: { enabled: true, head_sampling_rate: 1, invocation_logs: false },
    },
    durable_objects: {
      bindings: [{ name: 'ROADMAP_ACTIVITY', class_name: 'RoadmapActivity' }],
    },
    migrations: [
      { tag: 'roadmap-activity-v1', new_sqlite_classes: ['RoadmapActivity'] },
    ],
    assets: {
      directory: './dist/client',
      binding: 'ASSETS',
      run_worker_first: true,
      not_found_handling: 'none',
    },
  },
});
