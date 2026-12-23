import { defineConfig } from 'void/config';
import {
  deploymentProfile,
  e2eLoopbackBuild,
} from './cloudflare/deployment-profile.mjs';

const profile = deploymentProfile(process.env.VITE_LETTIN_NATIVE_PROFILE);
// Stops a production build that asks for the loopback E2E hosts.
e2eLoopbackBuild(process.env);

// Production uploads stay route-free until a release owner attaches the host.
// Native Start eliminates OpenNext's NEXT_INC_CACHE_R2_BUCKET completely; only
// runtime artwork storage (LETTIN_MEDIA) and D1 (LETTIN_DB) remain.
export default defineConfig({
  target: 'cloudflare',
  remote: false,
  cloudflare: {
    name: profile.name,
    main: './cloudflare/worker.ts',
    compatibility_date: '2026-10-12',
    compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
    workers_dev: false,
    preview_urls: false,
    d1_databases: [
      {
        binding: 'LETTIN_DB',
        database_name: 'tuturuuu-lettin',
        database_id: 'f03b16a0-6699-4f32-85a8-9a42e0d86c17',
      },
    ],
    r2_buckets: [
      {
        binding: 'LETTIN_MEDIA',
        bucket_name: 'tuturuuu-lettin-media',
      },
    ],
    vars: profile.vars,
    assets: {
      binding: 'ASSETS',
      directory: './dist/client',
      not_found_handling: 'none',
      run_worker_first: true,
    },
    observability: { enabled: true, head_sampling_rate: 0.05 },
  },
});
